// Performer rig: mannequin skeleton + anatomical hands + ringed sleeves.
import { v3, Q, T, toMat, matMul } from './math.js';
export const YAW = Q.euler(0, -90, 0); // mannequin faces +Y; the performer faces +X
export const FINGERS = ['index', 'middle', 'ring', 'pinky', 'thumb'];

export function makeRig(json, buffer) {
  const n = json.bones.length, idx = {};
  json.bones.forEach((b, i) => idx[b] = i);
  const bind = json.bind.map(g => {
    const t = { p: g.slice(0, 3), q: Q.norm(g.slice(3)) };
    return { p: Q.rot(YAW, t.p), q: Q.mul(YAW, t.q) };
  });
  const inv = new Float32Array(n * 12);
  bind.forEach((b, i) => toMat(T.inv(b), inv, i * 12));
  const local = bind.map((b, i) => json.parent[i] < 0 ? b : T.mul(T.inv(bind[json.parent[i]]), b));
  const meshes = json.meshes.map(m => {
    const f = (k, A) => new A(buffer, m[k][0], m[k][1]);
    const pos = f('pos', Float32Array), nrm = f('nrm', Float32Array), P = new Float32Array(pos.length),
      N = new Float32Array(pos.length);
    const prop = !!m.prop;
    for (let i = 0; i < pos.length; i += 3) {
      // same yaw as the skeleton; props already face +X
      if (prop) {
        P[i] = pos[i];
        P[i + 1] = pos[i + 1];
        P[i + 2] = pos[i + 2];
        N[i] = nrm[i];
        N[i + 1] = nrm[i + 1];
        N[i + 2] = nrm[i + 2];
      } else {
        P[i] = pos[i + 1];
        P[i + 1] = -pos[i];
        P[i + 2] = pos[i + 2];
        N[i] = nrm[i + 1];
        N[i + 1] = -nrm[i];
        N[i + 2] = nrm[i + 2];
      }
    }
    return {
      ...m, prop, P, N, U: f('uv', Float32Array), F: f('idx', Uint32Array), BI: f('bi', Uint16Array), BW: f('bw', Float32Array),
      PID: f('pid', Uint32Array)
    };
  });
  const hand = {};
  for (const s of ['r', 'l']) {
    const R = json.handfit[s].R, t = json.handfit[s].t, col = k => [R[0][k], R[1][k], R[2][k]];
    // grip frame in bind space (X along barrel, Z up). The grip frame is where a held prop sits at identity.
    const X = Q.rot(YAW, col(0)), Y = Q.rot(YAW, col(1)), Z = Q.rot(YAW, col(2)), g = { p: Q.rot(YAW, t), q: Q.basis(X, Y, Z) };
    // where the wrist and the elbow lie, seen from the hand
    const wrist = T.ipt(g, bind[idx['hand_' + s]].p), elbow = T.ipt(g, bind[idx['lowerarm_' + s]].p);
    hand[s] = { frame: g, wrist, foreAxis: v3.norm(v3.sub(wrist, elbow)), boneFromGrip: T.mul(T.inv(g), bind[idx['hand_' + s]]) };
  }
  return {
    n,
    bones: json.bones,
    parent: json.parent,
    idx,
    bind,
    inv,
    local,
    meshes,
    byName: Object.fromEntries(meshes.map(m => [m.name, m])),
    hand,
    ringS: json.ringS,
    legS: json.legS,
    legInfo: json.legInfo,
    torso: json.torso,
    fore: json.fore,
    upper: json.upper,
    eye: json.eye,
    fingerAxis: json.fingerAxis
  };
}

export const newPose = rig => ({
  g: rig.bind.map(b => ({ p: b.p.slice(), q: b.q.slice() })),
  scale: {},
  mats: new Float32Array(rig.n * 12)
});
const tmp = new Float32Array(12);

export function finishPose(rig, pose) {
  for (let i = 0; i < rig.n; i++) {
    toMat(pose.g[i], tmp, 0, pose.scale[i]);
    matMul(tmp, 0, rig.inv, i * 12, pose.mats, i * 12);
  }
  return pose;
}

export function skin(mesh, mats, out, outN) {
  const { P, N, BI, BW } = mesh;
  for (let i = 0, k = 0; i < P.length; i += 3, k += 4) {
    let a0 = 0, a1 = 0, a2 = 0, a3 = 0, b0 = 0, b1 = 0, b2 = 0, b3 = 0, c0 = 0, c1 = 0, c2 = 0, c3 = 0;
    for (let j = 0; j < 4; j++) {
      const w = BW[k + j];
      if (w === 0) continue;
      const o = BI[k + j] * 12;
      a0 += w * mats[o];
      a1 += w * mats[o + 1];
      a2 += w * mats[o + 2];
      a3 += w * mats[o + 3];
      b0 += w * mats[o + 4];
      b1 += w * mats[o + 5];
      b2 += w * mats[o + 6];
      b3 += w * mats[o + 7];
      c0 += w * mats[o + 8];
      c1 += w * mats[o + 9];
      c2 += w * mats[o + 10];
      c3 += w * mats[o + 11];
    }
    const x = P[i], y = P[i + 1], z = P[i + 2];
    out[i] = a0 * x + a1 * y + a2 * z + a3;
    out[i + 1] = b0 * x + b1 * y + b2 * z + b3;
    out[i + 2] = c0 * x + c1 * y + c2 * z + c3;
    if (outN) {
      const u = N[i], v = N[i + 1], w = N[i + 2];
      outN[i] = a0 * u + a1 * v + a2 * w;
      outN[i + 1] = b0 * u + b1 * v + b2 * w;
      outN[i + 2] = c0 * u + c1 * v + c2 * w;
    }
  }
}
