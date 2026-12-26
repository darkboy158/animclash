// Writes sources/motion/walk.bvh: a walk made from scratch in code, so there is a free motion to import and to test
// with.
// node tools/make_walk.mjs && node cli.mjs import sources/motion/walk.bvh
// BVH space: X to the left, Y up, Z forward, centimetres. The feet are planned first, the legs are solved to reach
// them.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { Q, v3, clamp, lerp } from '../engine/math.js';
const FPS = 60, SECONDS = 6, CYCLE = 1.08, SPEED = 132, STANCE = .62, THIGH = 42.5, SHIN = 41, ANKLE = 8.5, HEEL = 4.5,
  BALL = 13.5, HIP = 9.5, RAD = Math.PI / 180;
const J = [
  ['Hips', null, [0, 92, 0]],
  ['Spine', 'Hips', [0, 11, 0]],
  ['Spine1', 'Spine', [0, 13, 0]],
  ['Spine2', 'Spine1', [0, 13, 0]],
  ['Neck', 'Spine2', [0, 13, 0]],
  ['Head', 'Neck', [0, 10, 1]],
  ...[['Left', 1], ['Right', -1]].flatMap(
    ([s, x]) => [
      [s + 'Shoulder', 'Spine2', [5 * x, 9, 0]],
      [s + 'Arm', s + 'Shoulder', [12 * x, 0, 0]],
      [s + 'ForeArm', s + 'Arm', [28 * x, 0, 0]],
      [s + 'Hand', s + 'ForeArm', [25 * x, 0, 0]],
      [s + 'HandMiddle1', s + 'Hand', [9 * x, 0, 0]],
      [s + 'UpLeg', 'Hips', [HIP * x, -4, 0]],
      [s + 'Leg', s + 'UpLeg', [0, -THIGH, 0]],
      [s + 'Foot', s + 'Leg', [0, -SHIN, 0]],
      [s + 'ToeBase', s + 'Foot', [0, -ANKLE + 1.5, BALL]]
    ]
  )
];
const turn = (axis, d) => Q.exp(v3.mul(axis, d * RAD)),
  X = [1, 0, 0],
  Y = [0, 1, 0],
  Z = [0, 0, 1],
  ease = u => u * u * (3 - 2 * u),
  wave = (p, at) => Math.cos(2 * Math.PI * (p - at));
// one foot through its step, phase 0 = the heel comes down. Pitch: minus = toes up, plus = heel up
const PITCH = [[0, -20], [.09, 0], [.34, 0], [.5, 18], [STANCE, 52], [.74, 34], [.88, -8], [1, -20]],
  pitchAt = p => {
    let i = 0;
    while (i < PITCH.length - 2 && PITCH[i + 1][0] <= p) i++;
    const [a, b] = [PITCH[i], PITCH[i + 1]],
      z = PITCH[i - 1] || a,
      y = PITCH[i + 2] || b,
      h = b[0] - a[0],
      u = (p - a[0]) / h,
      m0 = (b[1] - z[1]) / (b[0] - z[0]) * h,
      m1 = (y[1] - a[1]) / (y[0] - a[0]) * h;
    const flat = a[1] === 0 && b[1] === 0;
    return flat
      ? 0
      : a[1]
        + u
          * (
            (a[1] === 0 || i === 0 ? 0 : m0)
              + u
                * (
                  3 * (b[1] - a[1])
                    - 2 * (a[1] === 0 || i === 0 ? 0 : m0)
                    - (b[1] === 0 ? 0 : m1)
                    + u * (2 * (a[1] - b[1]) + (a[1] === 0 || i === 0 ? 0 : m0) + (b[1] === 0 ? 0 : m1))
                )
          );
  };

// the ankle while the foot is on the ground
const down = (p, z0) => {
  const a = pitchAt(p),
    q = turn(X, a),
    pivot = a < 0 ? [0, 0, z0 - HEEL] : [0, 1.5, z0 + BALL],
    from = a < 0 ? [0, ANKLE, HEEL] : [0, ANKLE - 1.5, -BALL];
  return v3.add(pivot, Q.rot(q, from));
};

const stride = SPEED * CYCLE,
  foot = (cycles, side) => {
    // cycles since this foot's first heel strike
    const n = Math.floor(cycles), p = cycles - n, z0 = n * stride + 27, x = 7.4 * side;
    if (p <= STANCE) {
      const a = down(p, z0);
      return { p: [x, a[1], a[2]], pitch: pitchAt(p) };
    }
    const A = down(STANCE, z0),
      B = down(0, z0 + stride),
      e = .002,
      va = v3.mul(v3.sub(A, down(STANCE - e, z0)), (1 - STANCE) / e),
      vb = v3.mul(v3.sub(down(e, z0 + stride), B), (1 - STANCE) / e),
      u = (p - STANCE) / (1 - STANCE);
    va[1] *= .6;
    const h = [2 * u ** 3 - 3 * u * u + 1, u ** 3 - 2 * u * u + u, 3 * u * u - 2 * u ** 3, u ** 3 - u * u],
      a = [0, 1, 2].map(c => A[c] * h[0] + va[c] * h[1] + B[c] * h[2] + vb[c] * h[3]);
    return { p: [x + side * 1.2 * Math.sin(Math.PI * u), a[1] + Math.sin(Math.PI * u) + .6 * Math.sin(Math.PI * u) ** 2, a[2]], pitch: pitchAt(p) };
  };

function pose(t) {
  const c = t / CYCLE + 1,
    W = {},
    L = c,
    R = c + .5,
    hips = [1.9 * wave(L, .31), 88.4 - 1.9 * wave(2 * L, .06), SPEED * t + SPEED * CYCLE + 1.1 * wave(2 * L, .8)];
  const pelvis = Q.mul(turn(Y, -5 * wave(L, .02)), Q.mul(turn(Z, 3.2 * wave(L, .16)), turn(X, 4)));
  W.Hips = pelvis;
  const chest = Q.mul(turn(Y, 6 * wave(L, .02)), Q.mul(turn(Z, -1.4 * wave(L, .16)), turn(X, 5)));
  W.Spine = Q.slerp(pelvis, chest, .3);
  W.Spine1 = Q.slerp(pelvis, chest, .7);
  W.Spine2 = chest;
  W.Neck = Q.slerp(chest, turn(X, 2), .55);
  W.Head = Q.mul(turn(Y, 1.2 * wave(L, .1)), turn(X, 1.2 + .8 * wave(2 * L, .1)));
  for (const [s, x, ph] of [['Left', 1, L], ['Right', -1, R]]) {
    const f = foot(ph, x);
    if (x < 0) f.p[2] -= stride / 2; // the right foot is half a cycle on, so half a stride back
    const hip = v3.add(hips, Q.rot(pelvis, [HIP * x, -4, 0])),
      d = v3.sub(f.p, hip),
      len = clamp(v3.len(d), 20, THIGH + SHIN - .15),
      dir = v3.norm(d),
      bend = Math.acos(clamp((THIGH ** 2 + len ** 2 - SHIN ** 2) / (2 * THIGH * len), -1, 1)),
      side = v3.norm(v3.cross(dir, Q.rot(turn(Y, 7 * x), Z))),
      knee = Q.rot(Q.exp(v3.mul(side, bend)), dir),
      shin = v3.norm(v3.sub(v3.mul(dir, len), v3.mul(knee, THIGH))),
      bone = v => {
        const y = v3.mul(v, -1), xx = v3.norm(v3.cross(y, v3.cross(side, y))), h = v3.dot(xx, X) < 0 ? v3.mul(xx, -1) : xx;
        return Q.basis(h, y, v3.cross(h, y));
      };
    W[s + 'UpLeg'] = bone(knee);
    W[s + 'Leg'] = bone(shin);
    W[s + 'Foot'] = Q.mul(turn(Y, 6 * x), turn(X, f.pitch));
    W[s + 'ToeBase'] = Q.mul(
      turn(Y, 6 * x),
      turn(X, Math.max(0, f.pitch) * (ph % 1 <= STANCE + .04 ? 0 : .5) + Math.min(0, f.pitch))
    );
    const swing = 20 * wave(ph, .53) - 3,
      arm = Q.mul(turn(X, -swing), turn(Z, -76 * x)),
      fore = Q.mul(turn(X, -swing - 22 - 9 * wave(ph, .6)), Q.mul(turn(Y, -9 * x), turn(Z, -78 * x)));
    W[s + 'Shoulder'] = Q.mul(chest, turn(Z, -4 * x));
    W[s + 'Arm'] = arm;
    W[s + 'ForeArm'] = fore;
    W[s + 'Hand'] = Q.mul(fore, turn(X, -4));
    W[s + 'HandMiddle1'] = W[s + 'Hand'];
  }
  return { hips, W };
}

// Z, X, Y turns in that order
const euler = q => {
  const [x, y, z, w] = q;
  return [
    Math.atan2(2 * (z * w - x * y), 1 - 2 * (x * x + z * z)),
    Math.asin(clamp(2 * (y * z + x * w), -1, 1)),
    Math.atan2(2 * (y * w - x * z), 1 - 2 * (x * x + y * y))
  ].map(v => v / RAD);
};

const kids = Object.fromEntries(J.map(([n]) => [n, J.filter(j => j[1] === n)])),
  tree = (n, d) => {
    const [, p, o] = J.find(j => j[0] === n), t = '\t'.repeat(d), ch = kids[n].map(k => tree(k[0], d + 1)).join('');
    return `${t}${p ? 'JOINT' : 'ROOT'} ${n}\n${t}{\n${t}\tOFFSET ${(p ? o : [0, 0, 0]).map(v => v.toFixed(3)).join(' ')}\n${t}\tCHANNELS ${p ? 3 : '6 Xposition Yposition Zposition'} Zrotation Xrotation Yrotation\n${ch || `${t}\tEnd Site\n${t}\t{\n${t}\t\tOFFSET 0 0 ${n.includes('Toe') ? '6' : '4'}\n${t}\t}\n`}${t}}\n`;
  };
const order = [];
(function walk(n) {
  order.push(n);
  kids[n].forEach(k => walk(k[0]));
})('Hips');
const parent = Object.fromEntries(J.map(j => [j[0], j[1]])), rows = [];
for (let i = 0; i <= FPS * SECONDS; i++) {
  const { hips, W } = pose(i / FPS), r = [hips[0], hips[1], hips[2] - SPEED * CYCLE];
  for (const n of order) r.push(...euler(Q.norm(parent[n] ? Q.mul(Q.inv(W[parent[n]]), W[n]) : W[n])));
  rows.push(r.map(v => (Math.abs(v) < 5e-5 ? 0 : v).toFixed(4)).join(' '));
}
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sources/motion/walk.bvh');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(
  out,
  `HIERARCHY\n${tree('Hips', 0)}MOTION\nFrames: ${rows.length}\nFrame Time: ${(1 / FPS).toFixed(7)}\n${rows.join('\n')}\n`
);
console.log(`sources/motion/walk.bvh  ${rows.length} frames`);
