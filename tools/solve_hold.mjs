// Finds how a hand holds something: a flashlight, a phone, a magazine, or a pistol that the other hand already holds.
// node tools/solve_hold.mjs <config> <seed> [search seconds] [polish seconds] configs: tools/holds.mjs
// Try several seeds side by side, look at them, then: node tools/keep_hold.mjs <config>
// Everything is measured in the space of the object. A fast search on distance fields comes first, then the exact
// triangle test decides.
import fs from 'fs';
import path from 'path';
import { loadRig, loadLib, ROOT } from '../engine/node.js';
import { HandMesh, propBody } from '../engine/handmesh.js';
import { collide, Body } from '../engine/collide.js';
import { Sdf } from '../engine/sdf.js';
import { v3, Q, T, rng, clamp } from '../engine/math.js';
import { FINGERS } from '../engine/rig.js';
import * as P from '../engine/performer.js';
const [, , name, sd0 = 1, secs = 50, pol = 25] = process.argv,
  OUT = process.env.OUT || path.join(ROOT, '.cache'),
  { rig, A } = loadRig(),
  lib = loadLib(),
  { CONFIGS } = await import('./holds.mjs'),
  C = CONFIGS(rig, lib)[name],
  s = C.side || 'l',
  sg = s === 'r' ? 1 : -1,
  H = new HandMesh(rig, A, s),
  r = rng(+sd0 * 131 + 7),
  G = () => {
    let u = 0;
    for (let i = 0; i < 6; i++) u += r();
    return (u - 3) / .7;
  };

// solids: gun parts and the other hand (one or more finger poses at once), each {body, touch, m}
const join = bodies => {
  let nv = 0, nf = 0;
  for (const b of bodies) {
    nv += b.P.length;
    nf += b.F.length;
  }
  const P0 = new Float32Array(nv), F0 = new Uint32Array(nf);
  let a = 0, b = 0;
  for (const x of bodies) {
    P0.set(x.P, a);
    for (let i = 0; i < x.F.length; i++) F0[b + i] = x.F[i] + a / 3;
    a += x.P.length;
    b += x.F.length;
  }
  return new Body('j', F0, P0);
};

const handBody = (side, hold, f) => {
  const h = new HandMesh(rig, A, side);
  h.set(Array.isArray(f) ? f : lib.fingers[f]);
  const X = T.inv({ p: hold.p, q: hold.q || Q.euler(...hold.e) }), V = new Float32Array(h.V.length);
  for (let i = 0; i < V.length; i += 3) V.set(T.pt(X, [h.V[i], h.V[i + 1], h.V[i + 2]]), i);
  return new Body('h', h.m.F, V);
};

// fat: the solid grown by so many cm along its surface, so the hold keeps that much air (a game that draws between two
// keys needs it)
const thick = (b, d) => {
  const id = new Map(),
    at = i => {
      const k = [0, 1, 2].map(c => Math.round(b.P[i * 3 + c] * 1e3)).join();
      let v = id.get(k);
      if (!v) id.set(k, v = [0, 0, 0]);
      return v;
    },
    P = i => [b.P[i * 3], b.P[i * 3 + 1], b.P[i * 3 + 2]];
  let vol = 0;
  for (let t = 0; t < b.F.length; t += 3) {
    const [p, q, r] = [P(b.F[t]), P(b.F[t + 1]), P(b.F[t + 2])], n = v3.cross(v3.sub(q, p), v3.sub(r, p));
    vol += v3.dot(p, v3.cross(q, r));
    for (let c = 0; c < 3; c++) {
      const v = at(b.F[t + c]);
      v[0] += n[0];
      v[1] += n[1];
      v[2] += n[2];
    }
  }
  const X = new Float32Array(b.P.length), g = vol < 0 ? -d : d;
  for (let i = 0; i < b.P.length / 3; i++) {
    const n = at(i), l = Math.hypot(...n) || 1;
    for (let c = 0; c < 3; c++) X[i * 3 + c] = b.P[i * 3 + c] + n[c] / l * g;
  }
  return new Body('fat', b.F, X);
};

fs.mkdirSync(OUT, { recursive: true });
const solids = C.solids.map(q => {
  const bodies = q.mesh
      ? [(b => q.fat ? thick(b, q.fat) : b)(q.body || propBody(rig, q.mesh, q.at))]
      : q.poses.map(f => (b => q.fat ? thick(b, q.fat) : b)(handBody(q.hand, q.hold, f))),
    body = bodies.length > 1 ? join(bodies) : bodies[0];
  let S;
  const file = path.join(OUT, `sdf_${q.key}.bin`);
  if (!fs.existsSync(file)) {
    const lo = [9e9, 9e9, 9e9], hi = [-9e9, -9e9, -9e9];
    for (let i = 0; i < body.P.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], body.P[i]);
      hi[i % 3] = Math.max(hi[i % 3], body.P[i]);
    }
    const box = q.box || [lo, hi],
      h = q.h || .18,
      t = Date.now(),
      X = bodies.map(
        b => Sdf.build(b, lo.map((v, i) => Math.max(v, box[0][i]) - 1.6), hi.map((v, i) => Math.min(v, box[1][i]) + 1.6), h, 1.8)
      );
    S = X[0];
    for (const y of X.slice(1))
      for (let i = 0; i < S.d.length; i++) S.d[i] = Math.min(S.d[i], y.d[i]);
    fs.writeFileSync(file + '.' + process.pid, S.pack());
    try { fs.renameSync(file + '.' + process.pid, file); } catch {}
    console.log('field', q.key, S.n.join('x'), Date.now() - t, 'ms');
  }
  const b = fs.readFileSync(file);
  S = Sdf.unpack(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  return { S, bodies, touch: q.touch ?? 1, m: q.m ?? .05 };
});
if (process.argv[2 + 1] === 'fields') process.exit(0);
const f0 = [...Array(21)].fill(0);
H.set(f0);
const nv = H.part.length, all = [], pads = FINGERS.map(() => [[], [], [], []]), palm = [];
for (let v = 0; v < nv; v++) {
  const n = [H.N[v * 3], H.N[v * 3 + 1], H.N[v * 3 + 2]], l = v3.len(n), x = H.V[v * 3];
  if (x < -7.5) continue;
  if (v % 3 === 0) all.push(v);
  const p = H.part[v], in1 = -n[1] * sg / l;
  if (!p) { if (in1 > .6 && x > -4.5) palm.push(v); } else if (p < 5 && in1 > .5) pads[p - 1][H.unit[v]].push(v);
  else if (p === 5 && in1 > .35) pads[4][H.unit[v]].push(v);
}
const back = [0, 1, 2, 3].map(d => {
  const L = [];
  for (let v = 0; v < nv; v++) {
    const n = [H.N[v * 3], H.N[v * 3 + 1], H.N[v * 3 + 2]];
    if (H.part[v] === d + 1 && H.unit[v] === 2 && n[1] * sg / v3.len(n) > .6) L.push(v);
  }
  return L;
});
const V = new Float32Array(nv * 3);

const place = x => {
  const X = { p: [x[0], x[1], x[2]], q: Q.euler(x[3], x[4], x[5]) };
  H.set(x.slice(6));
  for (let i = 0; i < V.length; i += 3) V.set(T.pt(X, [H.V[i], H.V[i + 1], H.V[i + 2]]), i);
  return X;
};

const touch = v => {
    let d = 9;
    for (const q of solids)
      if (q.touch) {
        const e = q.S.at(V[v * 3], V[v * 3 + 1], V[v * 3 + 2]) + (1 - q.touch);
        if (e < d) d = e;
      }
    return d;
  },
  cen = L => {
    let c = [0, 0, 0];
    for (const v of L) {
      c[0] += V[v * 3];
      c[1] += V[v * 3 + 1];
      c[2] += V[v * 3 + 2];
    }
    return v3.mul(c, 1 / L.length);
  };
const w = { palm: .7, d2: .45, d3: .7, t3: .9, t2: .3, ...(C.w || {}) }, fw = C.fw || [1, 1, 1, 1];

const cost = x => {
  const X = place(x);
  let c = 0, wm = 0;
  for (const v of all)
    for (const q of solids) {
      const d = q.m - q.S.at(V[v * 3], V[v * 3 + 1], V[v * 3 + 2]);
      if (d > 0) {
        c += d * d;
        if (d > wm) wm = d;
      }
    }
  c = c * 5 + wm * 10;
  const gap = (L, cap = 1.6) => {
    let q = 0;
    for (let i = 0; i < L.length; i += 2) q += clamp(touch(L[i]), 0, cap);
    return L.length ? q / Math.ceil(L.length / 2) : 0;
  };
  if (w.palm) c += gap(palm, 2.2) * w.palm;
  for (let d = 0; d < 4; d++) if (fw[d]) c += (gap(pads[d][2]) * w.d2 + gap(pads[d][3]) * w.d3) * fw[d];
  if (w.t3) c += gap(pads[4][3]) * w.t3 + gap(pads[4][2]) * w.t2;
  const f = x.slice(6);
  for (let d = 0; d < 4; d++)
    c += .012 * Math.abs(f[d * 4 + 1]) + .0002 * (f[d * 4 + 3] - .6 * f[d * 4 + 2]) ** 2 + .0006 * Math.max(0, -f[d * 4]) ** 2;
  for (let d = 0; d < 3; d++)
    c += (C.even ?? 1) * (.0008 * (f[d * 4] - f[d * 4 + 4]) ** 2 + .0006 * (f[d * 4 + 2] - f[d * 4 + 6]) ** 2);
  if (C.curl)
    for (let d = 0; d < 4; d++) {
      c += C.curl.k * (Math.max(0, C.curl.mid - f[d * 4 + 2]) / 10) ** 2
        + C.curl.k * (Math.max(0, C.curl.tip - f[d * 4 + 3]) / 10) ** 2;
    }
  if (C.fore)
    for (const [dir, k] of C.fore) {
      const a = P.wristAngles(rig, s, X.q, v3.norm(dir), C.hinge ? v3.norm(C.hinge) : [0, 0, 1]);
      if (C.hinge) c += k * (Math.max(0, Math.abs(a[2]) * 57.3 - 64) / 9) ** 2; // a forearm turns only so far
      c += k * ((Math.max(0, Math.abs(a[0]) * 57.3 - 22) / 10) ** 2 + (Math.max(0, Math.abs(a[1]) * 57.3 - 24) / 7) ** 2);
    }
  // the middle of the palm sits on a spot and faces along n
  if (C.palmAt) {
    const q = C.palmAt, c0 = cen(palm), n0 = Q.rot(X.q, [0, -sg, 0]);
    c += q.k * (v3.dist(c0, q.at) + 3 * (1 - v3.dot(n0, q.n)));
  }
  if (C.knuckle)
    for (let d = 0; d < 4; d++) c += C.knuckle.k * (Math.max(0, C.knuckle.at - f[d * 4]) / 10) ** 2;
  // the thumb lies across the backs of the first two fingers
  if (C.thumbOver) {
    const n = L => {
        let q = [0, 0, 0];
        for (const v of L) q = v3.add(q, [H.N[v * 3], H.N[v * 3 + 1], H.N[v * 3 + 2]]);
        return v3.norm(q);
      },
      bk = back.slice(0, 2).map(cen),
      t = cen(pads[4][3]),
      m = v3.mul(v3.add(bk[0], bk[1]), .5);
    c += C.thumbOver * (Math.max(0, v3.dist(t, m) - .15) + 1.2 * (1 + v3.dot(n(pads[4][3]), n(back[0]))));
  }
  // fingers side by side, no light between them
  if (C.close)
    for (let d = 0; d < 3; d++)
      for (const u of [2, 3]) c += C.close.k * Math.max(0, v3.dist(cen(pads[d][u]), cen(pads[d + 1][u])) - C.close.w) ** 2;
  for (const q of C.aim || []) {
    const L = pads[q.d][q.u || 3];
    c += q.k * v3.dist(cen(L), q.at);
  }
  if (C.like)
    for (let i = 0; i < 6; i++) c += C.like.k[i] * Math.abs(x[i] - C.like.x[i]);
  if (C.pose) c += C.pose.k * f.reduce((q, v, i) => q + (i < (C.pose.from || 0) ? .02 : 1) * (v - C.pose.f[i]) ** 2, 0);
  return c;
};

const S0 = [.6, .6, .7, 7, 7, 7, ...[0, 1, 2, 3].flatMap(() => [10, 3, 12, 9]), 9, 9, 7, 8, 9],
  span = C.span || [3, 2.5, 3, 40, 35, 40],
  lo = [...span.map((v, i) => C.x[i] - v), ...[0, 1, 2, 3].flatMap(() => [-20, -10, 0, 0]), -20, -16, -26, -12, -14],
  hi = [...span.map((v, i) => C.x[i] + v), ...[0, 1, 2, 3].flatMap(() => [76, 10, 105, 70]), 62, 58, 30, 55, 62];

const start = () => {
  const f = C.f || [20, 0, 40, 24, 24, 0, 44, 26, 26, 0, 44, 26, 24, 0, 42, 24, 6, 22, 0, 10, 14];
  return [...C.x.map((v, i) => v + G() * S0[i] * .7), ...f.map((v, i) => v + G() * S0[6 + i] * .35)].map(
    (v, i) => clamp(v, lo[i], hi[i])
  );
};

const mut = (x, g) => {
  const q = r(), d = Math.floor(r() * 5);
  return x.map(
    (v, i) => (q < .3 ? i < 6 : q < .78 ? i >= 6 && Math.min(4, (i - 6) >> 2) === d : r() < .3)
      ? clamp(v + G() * S0[i] * g, lo[i], hi[i])
      : v
  );
};

const run = (x, ms) => {
  let b = cost(x), g = 1;
  const t = Date.now();
  let n = 0;
  while (Date.now() - t < ms) {
    n++;
    const y = mut(x, g), c = cost(y);
    if (c < b) {
      x = y;
      b = c;
      g = Math.min(1, g * 1.25);
    } else g = Math.max(.03, g * .987);
  }
  return [x, b, n];
};

let pool = [];
const T1 = secs * 1000;
for (let i = 0; i < 6; i++) pool.push(run(start(), T1 * .08));
pool.sort((a, b) => a[1] - b[1]);
let [x, b] = run(pool[0][0], T1 * .32), z = run(pool[1][0], T1 * .2);
if (z[1] < b) [x, b] = z;
const m = H.m, I = m.PID, BV = new Body(s, m.F, V), c3 = new Float32Array(m.F.length);
for (let t = 0; t < m.F.length; t += 3)
  for (let q = 0; q < 3; q++) c3[t + q] = (m.P[m.F[t] * 3 + q] + m.P[m.F[t + 1] * 3 + q] + m.P[m.F[t + 2] * 3 + q]) / 3;

const skip = (a, b) => {
  a *= 3;
  b *= 3;
  if ((c3[a] - c3[b]) ** 2 + (c3[a + 1] - c3[b + 1]) ** 2 + (c3[a + 2] - c3[b + 2]) ** 2 < 1) return true;
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) if (I[m.F[a + i]] === I[m.F[b + j]]) return true;
  return false;
};

const parts = [...solids.flatMap(q => q.bodies.map(b => [b, null])), [BV, skip]],
  bad = (y, cap = 1e9) => {
    let n = 0;
    place(y);
    BV.refit(V);
    for (const [B, sk] of parts) {
      if (n >= cap) break;
      n += collide(BV, B, null, sk, cap === 1e9 ? undefined : cap - n);
    }
    return n;
  };
let nb = bad(x), J = b + nb * .03, g = .5, k2 = 0;
const t1 = Date.now();
while (Date.now() - t1 < pol * 1000) {
  k2++;
  const y = mut(x, g), c = cost(y);
  if (c > J) {
    g = Math.max(.02, g * .995);
    continue;
  }
  const cap = Math.ceil((J - c) / .03) + 1, n = bad(y, cap), j = c + n * .03 + (n && !nb ? 1e3 : 0);
  if (j < J) {
    x = y;
    b = c;
    nb = n;
    J = j;
    g = Math.min(1, g * 1.25);
  } else g = Math.max(.02, g * .99);
}
const X = place(x), nx = bad(x);
place(x);
BV.refit(V);
const each = [nx, ...parts.map(([B, sk]) => collide(BV, B, null, sk))],
  gp = [palm, ...[0, 1, 2, 3, 4].map(d => pads[d][3])].map(L => {
    let q = 0;
    for (const v of L) q += clamp(touch(v), 0, 3);
    return +(q / L.length).toFixed(2);
  });
console.log(
  name, 'seed', sd0, 'score', b.toFixed(2), 'exact', each.join(), 'gaps palm/fingers/thumb', gp.join(), '| hand',
  x.slice(0, 6).map(v => +v.toFixed(1)).join(), '| fingers', x.slice(6).map(Math.round).join()
);
fs.writeFileSync(
  path.join(OUT, `${name}_${sd0}.json`),
  JSON.stringify({
    name,
    b,
    bad: each.reduce((a, c) => a + c, 0),
    x: x.map(v => +v.toFixed(4)),
    hand: { p: X.p.map(v => +v.toFixed(4)), q: X.q.map(v => +v.toFixed(6)) }
  })
);
