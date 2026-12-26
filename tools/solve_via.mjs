// The trigger finger's route from the frame to the trigger, found by a two-tree path search in joint space.
// node tools/solve_via.mjs pistol 1 40 writes the route into lib.json
// Every step along the route is checked with exact triangles against the whole gun and the neighbouring fingers.
import { loadRig, loadLib, saveLib } from '../engine/node.js';
import { HandMesh } from '../engine/handmesh.js';
import { RigidBody, collideRigid } from '../engine/verify.js';
import { collide } from '../engine/collide.js';
import { Q, rng, clamp } from '../engine/math.js';
import { propParts } from '../engine/props.js';
import { T } from '../engine/math.js';
import { Curve } from '../engine/tracks.js';
const kind = process.argv[2] || 'pistol',
  seed = +process.argv[3] || 1,
  budget = (+process.argv[4] || 50) * 1000,
  { rig, A } = loadRig(),
  lib = loadLib(),
  side = process.argv[5] || 'rl',
  sides = [...side].map(s => {
    const h = lib.hold[kind][s], X = { p: h.p, q: Q.euler(...h.e) };
    return {
      H: new HandMesh(rig, A, s),
      parts: [...propParts(kind, X),].map(p => [new RigidBody(p.mesh, rig.byName[p.mesh]), p.t])
    };
  }),
  base = lib.fingers[kind + '_fire'],
  // the second hand on the same pistol is in the way too
  guest = lib.hold[kind].support
    && (() => {
      const h = lib.hold[kind], L = new HandMesh(rig, A, 'l'), X = T.mul({ p: h.r.p, q: h.r.q || Q.euler(...h.r.e) }, h.support);
      L.set(lib.fingers[kind + '_support'], .004, X);
      L.bodies.forEach(b => b.refit(L.I));
      return L.bodies;
    })(),
  a = lib.fingers[kind + '_ready'].slice(0, 4),
  b = base.slice(0, 4),
  r = rng(seed),
  t0 = Date.now();
let calls = 0;
const lo = [-30, -20, -24, -12],
  hi = [62, 20, 96, 66],
  S = [1, 1.3, .6, .6],
  AIR = +process.argv[6] || .025,
  hit = (x, inf = AIR) => {
    calls++;
    for (const { H, parts } of sides) {
      H.set([...x, ...base.slice(4)], inf);
      H.bodies[1].refit(H.I);
      for (const [R, t] of parts) if (collideRigid(R, t, H.bodies[1], null, null, 1)) return 1;
      if (guest && H.s === 'r')
        for (const g of guest) if (collide(H.bodies[1], g, null, null, 1)) return 1;
    }
    return 0;
  };
const D = (p, q) => Math.hypot(...p.map((x, k) => (x - q[k]) * S[k])),
  L = (p, q, u) => p.map((x, k) => x + (q[k] - x) * u),
  free = (p, q, st = 1.6) => {
    const n = Math.ceil(D(p, q) / st);
    for (let i = 1; i <= n; i++) if (hit(L(p, q, i / n))) return false;
    return true;
  };
console.log('ends clear', !hit(a, .004), !hit(b, .004));
const TA = [{ x: a, p: -1 }], TB = [{ x: b, p: -1 }];

const nearest = (Tr, x) => {
  let m = 1e9, k = 0;
  for (let i = 0; i < Tr.length; i++) {
    const d = D(Tr[i].x, x);
    if (d < m) {
      m = d;
      k = i;
    }
  }
  return k;
};

const extend = (Tr, x, step) => {
  const k = nearest(Tr, x), d = D(Tr[k].x, x), y = d <= step ? x : L(Tr[k].x, x, step / d);
  if (!free(Tr[k].x, y, 1.2)) return null;
  Tr.push({ x: y, p: k });
  return d <= step ? 2 : 1;
};

let path = null, P = TA, O = TB;
while (!path && Date.now() - t0 < budget * .8) {
  const x = r() < .15
    ? L(O[Math.floor(r() * O.length)].x, O[Math.floor(r() * O.length)].x, r())
    : lo.map((l, k) => l + (hi[k] - l) * r());
  if (extend(P, x, 5)) {
    const y = P[P.length - 1].x;
    let e;
    while ((e = extend(O, y, 5)) === 1);
    if (e === 2) {
      const up = (Tr) => {
        const o = [];
        let k = Tr.length - 1;
        while (k >= 0) {
          o.push(Tr[k].x);
          k = Tr[k].p;
        }
        return o;
      };
      const pa = up(TA), pb = up(TB);
      path = [...pa.reverse(), ...pb.slice(1)];
    }
  }
  [P, O] = [O, P];
}
console.log(path ? 'route found' : 'NO ROUTE', 'nodes', TA.length, TB.length, 'tests', calls, Date.now() - t0, 'ms');
if (!path) {
  const box = T => [0, 1, 2, 3].map(
    k => [Math.min(...T.map(n => n.x[k])), Math.max(...T.map(n => n.x[k]))].map(Math.round).join('..')
  ).join('  ');
  console.log('reach from frame', box(TA), '| from trigger', box(TB));
  process.exit(1);
}
const len = P => {
    let s = 0;
    for (let i = 1; i < P.length; i++) s += D(P[i - 1], P[i]);
    return s;
  },
  at = (P, u) => {
    let s = u * len(P);
    for (let i = 1; i < P.length; i++) {
      const d = D(P[i - 1], P[i]);
      if (s <= d || i === P.length - 1) return [L(P[i - 1], P[i], d ? clamp(s / d, 0, 1) : 0), i];
      s -= d;
    }
  };
const l0 = len(path);
for (let i = 0; i < 700 && Date.now() - t0 < budget * .9; i++) {
  let u = r(), v = r();
  if (u > v) [u, v] = [v, u];
  const [p, i1] = at(path, u), [q, i2] = at(path, v);
  if (i1 === i2) continue;
  if (free(p, q, 1.2)) path = [...path.slice(0, i1), p, q, ...path.slice(i2)];
}
console.log('shortened', l0.toFixed(0), '->', len(path).toFixed(0), 'corners', path.length);
// resample, then prove the exact curve the engine will play
for (const n of [6, 8, 10, 13, 17, 24, 32]) {
  const W = [];
  for (let i = 1; i < n; i++) W.push(at(path, i / n)[0]);
  const keys = [
      { t: 0, y: a, ease: 'stop' },
      ...W.map((y, j) => ({ t: .5 - Math.asin(1 - 2 * (j + 1) / n) / Math.PI, y, ease: 'through' })),
      { t: 1, y: b }
    ],
    C = new Curve(keys, k => k.y, 4);
  let bad = 0;
  for (let i = 1; i < 400; i++) if (hit(C.at(i / 400), 0)) bad++;
  console.log(n, 'keys: samples with a crossing', bad, 'of 399');
  if (!bad) {
    const L = loadLib(), K = W.map(x => x.map(v => +v.toFixed(3)));
    L.via[`${kind}_ready>${kind}_fire`] = K;
    L.via[`${kind}_fire>${kind}_ready`] = K.slice().reverse();
    saveLib(L);
    console.log('saved');
    break;
  }
}
