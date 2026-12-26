// The body rests on the street, not in it: when a hip, a knee or a back would sink into the floor, the whole performer
// (eye, hands, guns and camera too) is carried up by just that much.
import { v3, clamp } from './math.js';
import * as P from './performer.js';
import { newPose, finishPose } from './rig.js';
import { gauss, stateOf, poseFrame } from './bake.js';
import { kneeOf } from './legs.js';

function feelers(rig) {
  // the outermost cloth, thinned out; hems and boots are left to the feet
  if (rig._feel) return rig._feel;
  const L = [], hem = rig._hem = { r: [], l: [] };
  for (const n of ['trousers', 'jacket', 'belt', 'shoulder_r', 'shoulder_l']) {
    const m = rig.byName[n];
    if (!m) continue;
    const seen = new Set();
    for (let v = 0; v < m.P.length / 3; v++) {
      const x = m.P[v * 3], y = m.P[v * 3 + 1], z = m.P[v * 3 + 2];
      if (n === 'trousers' && z < 24) {
        if (v % 5 === 0) hem[y > 0 ? 'r' : 'l'].push([m, v]);
        continue;
      }
      const k = [x / 2.6, y / 2.6, z / 2.6].map(Math.round).join();
      if (seen.has(k)) continue;
      seen.add(k);
      L.push([m, v]);
    }
  }
  return rig._feel = L;
}

function lowest(rig, mats, L = feelers(rig)) {
  let lo = 1e9;
  for (const [m, v] of L) {
    let z = 0;
    const x = m.P[v * 3], y = m.P[v * 3 + 1], h = m.P[v * 3 + 2];
    for (let j = 0; j < 4; j++) {
      const w = m.BW[v * 4 + j];
      if (!w) continue;
      const o = m.BI[v * 4 + j] * 12;
      z += w * (mats[o + 8] * x + mats[o + 9] * y + mats[o + 10] * h + mats[o + 11]);
    }
    if (z < lo) lo = z;
  }
  return lo;
}

export function raise(f, h) {
  if (!h) return;
  const up = x => ({ ...x, p: [x.p[0], x.p[1], x.p[2] + h] });
  f.V = up(f.V);
  f.eye = [f.eye[0], f.eye[1], f.eye[2] + h];
  f.cam = up(f.cam);
  if (f.G) {
    f.G.view = f.V;
    f.G.chest = up(f.G.chest);
  }
  for (const s of ['r', 'l']) {
    f.hand[s] = up(f.hand[s]);
    if (f.asked) f.asked[s] = [f.asked[s][0], f.asked[s][1], f.asked[s][2] + h];
    if (f.pre) f.pre.hand[s] = up(f.pre.hand[s]);
  }
  f.lift = (f.lift || 0) + h;
}

const lift1 = (f, s, h) => {
  if (h)
    for (const k of ['foot', 'footRaw']) if (f[k]) f[k] = { ...f[k], [s]: { p: v3.add(f[k][s].p, [0, 0, h]), q: f[k][s].q } };
};

export function rest(M, ref) {
  const { F, C, rig, A, fps } = M;
  if (C.nofloor || !C.mocap) return 0;
  if (ref) {
    if (ref.lift)
      F.forEach(f => {
        const x = clamp(f.t * ref.fps - ref.i0, 0, ref.N - 1), i = Math.floor(x), j = Math.min(ref.N - 1, i + 1);
        raise(f, ref.lift[i] + (ref.lift[j] - ref.lift[i]) * (x - i));
      });
    for (const s of ['r', 'l'])
      if (ref.hem?.[s])
        F.forEach(f => {
          const x = clamp(f.t * ref.fps - ref.i0, 0, ref.N - 1),
            i = Math.floor(x),
            j = Math.min(ref.N - 1, i + 1),
            H = ref.hem[s];
          lift1(f, s, H[i] + (H[j] - H[i]) * (x - i));
        });
    return 0;
  }
  const n = F.length,
    pose = M.pose,
    L = new Float32Array(n),
    FL = { r: new Float32Array(n), l: new Float32Array(n) },
    low = F.map(f => f.eye[2] - f.floor);
  let any = 0;
  F.forEach((f, i) => {
    if (low[i] > 148 || f.floor > 30) return;
    const st = { ...stateOf(f) };
    let h = 0;
    for (let it = 0; it < 4; it++) {
      st.eye = [f.eye[0], f.eye[1], f.eye[2] + h];
      P.solveBody(rig, A, st, pose);
      for (const s of ['r', 'l']) {
        for (const c of ['clavicle_', 'upperarm_', 'lowerarm_', 'hand_']) {
          const k = rig.idx[c + s], p = rig.parent[k];
          pose.g[k] = { p: v3.add(pose.g[p].p, v3.sub(rig.bind[k].p, rig.bind[p].p)), q: rig.bind[k].q };
        }
        P.placeLeg(rig, A, pose, s, f.foot[s], kneeOf(M, f, s), f.toe?.[s]);
      }
      finishPose(rig, pose);
      const lo = lowest(rig, pose.mats) - f.floor;
      if (!it)
        for (const s of ['r', 'l']) {
          const z = lowest(rig, pose.mats, rig._hem[s]) - f.floor;
          if (z < .2) FL[s][i] = Math.min(9, .35 - z);
        }
      if (lo > .25) break;
      h += (.35 - lo) * (it ? 1.35 : 1);
      if (h > 24) {
        h = 24;
        break;
      }
    }
    L[i] = h;
    if (h > any) any = h;
  });
  const r = Math.round(fps * .07), first = !M.settled;
  M.settled = true;
  for (const s of ['r', 'l']) {
    if (!FL[s].some(v => v)) continue;
    const e = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let b = 0;
      for (let q = Math.max(0, i - r); q <= Math.min(n - 1, i + r); q++) b = Math.max(b, FL[s][q]);
      e[i] = b;
    }
    gauss(e, fps * .04, 1, C.loop);
    if (first) (M.hem ||= {})[s] = e; // later lifts travel with the solved feet
    F.forEach((f, i) => lift1(f, s, e[i]));
  }
  if (!any) return 0;
  const e = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let b = 0;
    for (let q = Math.max(0, i - r); q <= Math.min(n - 1, i + r); q++) b = Math.max(b, L[q]);
    e[i] = b;
  }
  gauss(e, fps * .04, 1, C.loop);
  M.lift = M.lift ? M.lift.map((v, i) => v + e[i]) : e;
  F.forEach((f, i) => raise(f, e[i]));
  return any;
}

// Once the arms are solved: a shoulder or an elbow rolls lower than the resting arm of the first pass showed.
export function restArms(M) {
  const { F, C, rig, fps, pose } = M;
  if (C.nofloor || !C.mocap) return 0;
  if (!rig._armFeel) {
    const L = rig._armFeel = [];
    for (const n of ['shoulder_r', 'shoulder_l', 'sleeve_r', 'sleeve_l']) {
      const m = rig.byName[n];
      if (m)
        for (let v = 0; v < m.P.length / 3; v += 2) L.push([m, v]);
    }
  }
  const n = F.length, L = new Float32Array(n);
  let any = 0;
  F.forEach((f, i) => {
    if (f.eye[2] - f.floor > 110 || f.floor > 30) return;
    poseFrame(M, i, pose);
    finishPose(rig, pose);
    const lo = lowest(rig, pose.mats, rig._armFeel) - f.floor;
    if (lo < .25) any = Math.max(any, L[i] = Math.min(14, .4 - lo));
  });
  if (!any) return 0;
  const r = Math.round(fps * .06), e = new Float32Array(n);
  for (let i = 0; i < n; i++)
    for (let q = Math.max(0, i - r); q <= Math.min(n - 1, i + r); q++) e[i] = Math.max(e[i], L[q]);
  gauss(e, fps * .035, 1, C.loop);
  M.lift = M.lift ? Array.from(M.lift, (v, i) => v + e[i]) : e;
  F.forEach((f, i) => raise(f, e[i]));
  return any;
}
