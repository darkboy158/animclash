// Finds how the shooting hand holds a pistol: seats the palm, wraps three fingers, puts the first on the trigger, lays
// the thumb along the frame.
// node tools/solve_grip.mjs <seed> several seeds can run side by side; then: node tools/keep_hold.mjs pistol
// The search runs on a signed distance field; a result counts only if the exact triangle test finds no crossing.
import fs from 'fs';
import path from 'path';
import { loadRig, loadLib, ROOT } from '../engine/node.js';
import { HandMesh, propBody } from '../engine/handmesh.js';
import { collide } from '../engine/collide.js';
import { Sdf } from '../engine/sdf.js';
import { v3, Q, T, rng, clamp } from '../engine/math.js';
import { FINGERS } from '../engine/rig.js';
const kind = 'pistol',
  seed = +process.argv[2] || 1,
  OUT = process.env.OUT || path.join(ROOT, '.cache'),
  G = { mesh: ['pistol_frame', 'pistol_slide'], trig: [4.75, .1, 3.0], guide: [4.2, -2.1, 3.7] };
const { rig, A } = loadRig(),
  lib = loadLib(),
  H = new HandMesh(rig, A, 'r'),
  gun = propBody(rig, G.mesh),
  field = path.join(OUT, 'sdf_pistol.bin'),
  S = (() => {
    fs.mkdirSync(OUT, { recursive: true });
    if (!fs.existsSync(field)) {
      const s = Sdf.build(gun, [0, 1, 2].map(i => gun.B[i] - 1.6), [0, 1, 2].map(i => gun.B[3 + i] + 1.6), .14, 1.8);
      fs.writeFileSync(field + process.pid, s.pack());
      try { fs.renameSync(field + process.pid, field); } catch {}
    }
    const b = fs.readFileSync(field);
    return Sdf.unpack(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
  })(),
  r = rng(seed),
  t0 = Date.now(),
  M = .045,
  at = [0, 4, 8, 12, 16];

const gauss = () => {
  let u = 0;
  for (let i = 0; i < 6; i++) u += r();
  return (u - 3) / .7071;
};

// vertex groups
H.set([...Array(21)].fill(0));
const V = H.V,
  N = H.N,
  nv = H.part.length,
  vs = [[], [], [], [], [], []],
  pad = [null, ...FINGERS.map(() => [[], [], [], []])],
  palmPad = [];
const J0 = {};
for (const d of FINGERS) J0[d] = [1, 2, 3].map(k => H.joint(`${d}_0${k}`));
const tip0 = FINGERS.map((d, i) => {
  let b = 0, q = null;
  const j = J0[d][2], u = v3.norm(v3.sub(j, J0[d][1]));
  for (let v = 0; v < nv; v++)
    if (H.part[v] === i + 1) {
      const p = [V[v * 3], V[v * 3 + 1], V[v * 3 + 2]], x = v3.dot(v3.sub(p, j), u);
      if (x > b) {
        b = x;
        q = p;
      }
    }
  return q;
});
for (let v = 0; v < nv; v++) {
  const p = H.part[v], n = v3.norm([N[v * 3], N[v * 3 + 1], N[v * 3 + 2]]);
  vs[p].push(v);
  if (!p) {
    if (V[v * 3] > -4.2 && (n[1] < -.6 || (V[v * 3] > -2.4 && V[v * 3 + 2] > 1.6 && n[1] < -.1))) palmPad.push(v);
    continue;
  }
  const d = FINGERS[p - 1],
    u = H.unit[v],
    a = J0[d][u - 1],
    b = u < 3 ? J0[d][u] : tip0[p - 1],
    side = v3.norm(v3.cross(A.fingers.r[d].flex, v3.sub(b, a)));
  if (v3.dot(n, side) > .55) pad[p][u].push(v);
}
const pen = (list, m = M) => {
    let s = 0, w = 0;
    for (const v of list) {
      const d = m - S.at(H.V[v * 3], H.V[v * 3 + 1], H.V[v * 3 + 2]);
      if (d > 0) {
        s += d * d;
        w = Math.max(w, d);
      }
    }
    return s * 6 + w * 12;
  },
  gap = (list, cap = 1.4) => {
    let s = 0;
    for (const v of list) s += clamp(S.at(H.V[v * 3], H.V[v * 3 + 1], H.V[v * 3 + 2]), 0, cap);
    return list.length ? s / list.length : 0;
  };
const cen = H.sets.map(F => {
    const c = new Float32Array(F.length);
    for (let t = 0; t < F.length; t += 3)
      for (let k = 0; k < 3; k++) c[t + k] = (V[F[t] * 3 + k] + V[F[t + 1] * 3 + k] + V[F[t + 2] * 3 + k]) / 3;
    return c;
  }),
  same = H.sets.map(F => Uint32Array.from(F, v => H.m.PID[v])),
  // neighbours in the skin are no clash: closer than a centimetre at rest, or sharing a corner
  web = (p, q) => (a, b) => {
    a *= 3;
    b *= 3;
    if (Math.hypot(cen[p][a] - cen[q][b], cen[p][a + 1] - cen[q][b + 1], cen[p][a + 2] - cen[q][b + 2]) < 1) return true;
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) if (same[p][a + i] === same[q][b + j]) return true;
    return false;
  },
  webs = {};
for (let i = 0; i < 6; i++)
  for (let j = i + 1; j < 6; j++) webs[i + '_' + j] = web(i, j);

const between = (p, q, max) => {
  if (p > q) [p, q] = [q, p];
  return collide(H.bodies[p], H.bodies[q], null, webs[p + '_' + q], max);
};

// skin of a digit pushed into the palm
const intoPalm = d => {
  H.bodies[0].refit(H.V);
  H.bodies[d + 1].refit(H.V);
  return between(d + 1, 0, 200) * .06;
};

const min = (x0, lo, hi, cost, n, sg = .14) => {
  let b = x0.slice(), bs = cost(b), g = 1;
  for (let i = 0; i < n; i++) {
    const one = r() < .45 ? Math.floor(r() * b.length) : -1,
      x = b.map((v, k) => one >= 0 && k !== one ? v : clamp(v + gauss() * g * (hi[k] - lo[k]) * sg, lo[k], hi[k])),
      s = cost(x);
    if (s < bs) {
      bs = s;
      b = x;
      g = Math.min(1.2, g * 1.25);
    } else g = Math.max(.012, g * .988);
  }
  return [b, bs];
};

const multi = (starts, lo, hi, cost, n, sg) => {
  let B = null;
  const c = starts.map(x => min(x, lo, hi, cost, Math.round(n * .5), sg)).sort((a, b) => a[1] - b[1]);
  for (const [x] of c.slice(0, 2)) {
    const q = min(x, lo, hi, cost, n, .05);
    if (!B || q[1] < B[1]) B = q;
  }
  return B;
};

// 1 palm
const f = lib.fingers.open.slice();
f.splice(16, 5, 24, 24, 0, 0, 0);
let off;
const O = x => ({ p: [x[3], x[4], x[5]], q: Q.euler(x[0], x[1], x[2]) });
const [xo, so] = multi(
  [[0, 0, 0, -1.4, 3.2, -.4], [5, 0, 4, -2, 3, -.2], [8, -4, 4, -1.4, 3, 0]],
  [-15, -24, -14, -3.2, 1.2, -1.8],
  [15, 14, 14, 2, 4.5, .9],
  x => {
    H.set(f, 0, O(x));
    return pen(vs[0])
      + pen(vs[5]) * .4
      + gap(palmPad)
      + .008 * Math.abs(x[0] - 1)
      + .012 * Math.abs(x[1] + 1)
      + .012 * Math.abs(x[2])
      + .12 * Math.abs(x[5] + .1)
      + .10 * Math.abs(x[3] + .9);
  },
  2600
);
off = O(xo);
console.log('palm', so.toFixed(3), xo.map(x => +x.toFixed(2)), Date.now() - t0);

const set = (d, x) => {
  for (let i = 0; i < x.length; i++) f[at[d] + i] = x[i];
};

// 2 wrapping fingers
const sc = [0, 0, 0, 0, 0];

const wrap = (d, n) => {
  const other = [1, 2, 3].filter(q => Math.abs(q - d) === 1);
  const st = n > 800
      ? [[4, 0, 60, 40], [0, 0, 85, 50], [20, 0, 50, 30], [-8, 0, 95, 62], [35, 0, 70, 40]]
      : [f.slice(at[d], at[d] + 4)],
    [x, s] = multi(
      st,
      [-18, -9, 5, 5],
      [92, 9, 108, 74],
      x => {
        set(d, x);
        H.set(f, 0, off);
        let c = pen(vs[d + 1])
          + gap(pad[d + 1][1]) * .5
          + gap(pad[d + 1][2]) * 1.1
          + gap(pad[d + 1][3]) * 1.5
          + .00022 * (x[3] - .62 * x[2]) ** 2
          + .012 * Math.abs(x[1]);
        for (const o of other) {
          H.bodies[o + 1].refit(H.V);
          H.bodies[d + 1].refit(H.V);
          c += between(d + 1, o + 1, 20) * .5;
        }
        return c;
      },
      n
    );
  set(d, x);
  sc[d] = s;
};

for (const d of [1, 2, 3]) set(d, [8, 0, 70, 40]);
for (const n of [900, 700])
  for (const d of [1, 2, 3]) wrap(d, n);
console.log('wrap', sc.slice(1, 4).map(x => x.toFixed(2)), Date.now() - t0);

// the last tenth of a millimetre: the same cost plus the exact count of crossing triangles
const settle = (d, n, extra) => {
  const lo = f.slice(at[d], at[d] + 4).map(v => v - 14),
    hi = lo.map(v => v + 28),
    [x] = min(
      f.slice(at[d], at[d] + 4),
      lo,
      hi,
      x => {
        set(d, x);
        H.set(f, 0, off);
        H.bodies[d + 1].refit(H.V);
        let c = pen(vs[d + 1], .02)
          + gap(pad[d + 1][2])
          + gap(pad[d + 1][3]) * 1.4
          + .012 * Math.abs(x[1])
          + (extra ? extra() : 0);
        for (const o of [1, 2, 3].filter(q => Math.abs(q - d) === 1)) {
          H.bodies[o + 1].refit(H.V);
          c += between(d + 1, o + 1, 20) * .5;
        }
        return c + intoPalm(d) + collide(H.bodies[d + 1], gun, null, null, 60) * .12;
      },
      n,
      .12
    );
  set(d, x);
  H.set(f, 0, off);
  H.bodies[d + 1].refit(H.V);
  return collide(H.bodies[d + 1], gun);
};

console.log('exact', [1, 2, 3].map(d => settle(d, 420)).join(), Date.now() - t0);
// 3 trigger finger: enters the guard from the side, pad rests on the trigger face
const padC = d => {
    let p = [0, 0, 0];
    const L = pad[d + 1][3];
    for (const v of L) {
      p[0] += H.V[v * 3];
      p[1] += H.V[v * 3 + 1];
      p[2] += H.V[v * 3 + 2];
    }
    return v3.mul(p, 1 / L.length);
  },
  cross = (d, list) => {
    let c = 0;
    H.bodies[d + 1].refit(H.V);
    for (const o of list) {
      H.bodies[o].refit(H.V);
      c += between(d + 1, o, 20) * .5;
    }
    return c;
  };
set(0, [16, 0, 48, 28]);

const idx = (tx, n) => {
  const [x, s] = multi(
    n > 900
      ? [
        [-14, -6, 20, 43], [-8, -8, 14, 50], [-14, 4, 26, 38], [16, 0, 48, 28], [0, 3, 60, 30], [30, -2, 30, 15], [10, 5, 40, 45]
      ]
      : [f.slice(0, 4)],
    [-16, -17, 2, 0],
    [80, 17, 95, 60],
    x => {
      set(0, x);
      H.set(f, 0, off);
      return pen(vs[1]) + cross(0, [2]) + 1.5 * v3.dist(padC(0), tx) + .0002 * (x[3] - .55 * x[2]) ** 2 + .006 * Math.abs(x[1]);
    },
    n
  );
  set(0, x);
  return s;
};

const s0 = idx(G.trig, 1500), fire = f.slice(0, 4), tp = padC(0), s1 = idx(v3.add(tp, [-.42, 0, 0]), 500), pulled = f.slice(0, 4);
set(0, fire);
console.log('trigger', s0.toFixed(2), 'pad', tp.map(x => +x.toFixed(2)), 'pull', s1.toFixed(2), Date.now() - t0);
// 4 thumb lies forward along the frame
const [xt, st] = multi(
  [[26, 20, 0, 8, 12], [10, 10, 0, 20, 20], [40, 26, -8, 0, 0]],
  [-14, -16, -26, -10, -16],
  [66, 36, 28, 50, 62],
  x => {
    set(4, x);
    H.set(f, 0, off);
    const c = padC(4);
    return pen(vs[5])
      + cross(4, [2, 3])
      + intoPalm(4)
      + gap(pad[5][3]) * 1.4
      + gap(pad[5][2]) * .5
      + .22 * v3.dist(c, G.guide)
      + .006 * Math.abs(x[2])
      + .0006 * (x[3] - 12) ** 2
      + .0005 * (x[4] - 14) ** 2;
  },
  1800
);
set(4, xt);
const grip = f.slice();
console.log('thumb', st.toFixed(2), Date.now() - t0);
// 5 finger held straight along the frame while not firing
set(0, [2, 0, 0, 0]);
const [xr, sr] = min(
  [2, 0, 2, 0],
  [-18, -8, -24, -9],
  [36, 8, 34, 22],
  x => {
    set(0, x);
    H.set(f, 0, off);
    const c = padC(0);
    return pen(vs[1], .1)
      + cross(0, [2])
      + gap(pad[1][3]) * .9
      + .3 * Math.abs(c[2] - 4.7)
      + (c[1] < .6 ? 4 : 0)
      + .004 * Math.abs(x[2] - 6)
      + .004 * Math.abs(x[3] - 3);
  },
  1200
);
set(0, xr);
const ready = f.slice();
console.log('ready', sr.toFixed(2), Date.now() - t0);
const chk = n => {
    H.set(n, 0, off);
    H.bodies.forEach(b => b.refit(H.V));
    const a = H.bodies.map(b => collide(b, gun));
    let w = 0;
    for (let i = 0; i < 6; i++)
      for (let j = i + 1; j < 6; j++) w += between(i, j, 99);
    return { gun: a, fingers: w, bad: a.reduce((x, y) => x + y, 0) + w };
  },
  R = a => a.map(x => +x.toFixed(2));
const pl = [...pulled, ...grip.slice(4)], c1 = chk(grip), c2 = chk(ready), c3 = chk(pl);
{
  set(0, fire);
  H.set(f, 0, off);
  H.bodies[1].refit(H.V);
  let c = [0, 0, 0], n = 0, lo = [9, 9, 9], hi = [-9, -9, -9];
  collide(H.bodies[1], gun, (a, b) => {
    const v = gun.F[b * 3] * 3;
    for (let k = 0; k < 3; k++) {
      const q = gun.P[v + k];
      lo[k] = Math.min(lo[k], q);
      hi[k] = Math.max(hi[k], q);
    }
    n++;
  });
  console.log(
    'index hits',
    n,
    lo.map(x => +x.toFixed(2)),
    hi.map(x => +x.toFixed(2)),
    'angles',
    fire.map(x => +x.toFixed(0)),
    'joints',
    [1, 2, 3].map(k => H.joint('index_0' + k).map(x => +x.toFixed(1)).join(' '))
  );
}
console.log('exact test  fire', JSON.stringify(c1), 'pulled', JSON.stringify(c3), 'ready', JSON.stringify(c2));
console.log(
  'grip',
  JSON.stringify(R(grip)),
  'pull',
  JSON.stringify(R(v3.sub(pulled, fire).concat(pulled[3] - fire[3]))),
  'ready',
  JSON.stringify(R(xr))
);
const total = so + sc[1] + sc[2] + sc[3] + s0 + st + sr;
const bad = c1.bad + c2.bad + c3.bad, hold = T.inv(off);
console.log('total', total.toFixed(3), bad ? 'crossings remain' : 'clean');
fs.writeFileSync(
  path.join(OUT, `pistol_${seed}.json`),
  JSON.stringify({
    name: 'pistol',
    b: total,
    bad,
    hold: { p: hold.p.map(x => +x.toFixed(3)), e: Q.toEuler(hold.q).map(x => +x.toFixed(3)) },
    fingers: { pistol_fire: R(grip), pistol_ready: R(ready), pistol_pull: R(pl) },
    pull: R(pulled.map((x, i) => x - fire[i]))
  })
);
