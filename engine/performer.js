// Turns an animation state (eye, chest, hand targets, finger angles, feet) into a full skeleton pose.
// Eye position is authoritative: the body hangs from the camera, the feet stay planted by IK.
import { v3, Q, T, RAD, clamp, lerp, smooth } from './math.js';
import { FINGERS, finishPose } from './rig.js';
const SPINE = { pelvis: 0, spine_01: .16, spine_02: .34, spine_03: .54, spine_04: .78, spine_05: 1 };
const NECK = { neck_01: .3, neck_02: .62, head: 1 };
export const SWIVELS = 60;

export function buildAnatomy(rig) {
  const b = rig.bind, i = rig.idx, A = { arm: {}, leg: {}, fingers: {} };
  for (const s of ['r', 'l']) {
    const S = b[i['upperarm_' + s]].p,
      E = b[i['lowerarm_' + s]].p,
      W = b[i['hand_' + s]].p,
      hinge = v3.norm(v3.cross(v3.sub(E, S), v3.sub(W, E)));
    const fr = (a, c) => {
      const x = v3.norm(v3.sub(c, a)), y = v3.norm(v3.sub(hinge, v3.mul(x, v3.dot(hinge, x))));
      return Q.basis(x, y, v3.cross(x, y));
    };
    A.arm[s] = {
      L1: v3.dist(S, E),
      L2: v3.dist(E, W),
      qU: Q.inv(fr(S, E)),
      qF: Q.inv(fr(E, W)),
      side: s === 'r' ? 1 : -1,
      rings: rig.ringS.map((_, k) => i[`sleeve_${String(k).padStart(2, '0')}_${s}`])
    };
    const H = b[i['thigh_' + s]].p, K = b[i['calf_' + s]].p, F = b[i['foot_' + s]].p;
    const kn = v3.norm(v3.cross(v3.sub(K, H), v3.sub(F, K)));
    const lf = (a, c) => {
      const x = v3.norm(v3.sub(c, a)), y = v3.norm(v3.sub(kn, v3.mul(x, v3.dot(kn, x))));
      return Q.basis(x, y, v3.cross(x, y));
    };
    A.leg[s] = {
      L1: v3.dist(H, K),
      L2: v3.dist(K, F),
      qT: Q.inv(lf(H, K)),
      qC: Q.inv(lf(K, F)),
      foot: b[i['foot_' + s]],
      side: s === 'r' ? 1 : -1,
      rings: (rig.legS || []).map((_, k) => i[`leg_${String(k).padStart(2, '0')}_${s}`])
    };
    // finger joints in grip space
    const g = rig.hand[s].frame, loc = n => T.ipt(g, b[i[n + '_' + s]].p), J = {};
    for (const d of FINGERS) {
      // every joint bends round its own axis, as measured on the hand
      const p = [1, 2, 3].map(k => loc(`${d}_0${k}`)),
        a = v3.norm(v3.sub(p[1], p[0])),
        c = v3.norm(v3.sub(p[2], p[1])),
        own = rig.fingerAxis[s][d].map(v3.norm),
        flex = own[0];
      J[d] = { p, a, c, flex, own, spread: v3.norm(v3.cross(flex, a)) };
    }
    A.fingers[s] = J;
  }
  for (const s of ['r', 'l']) {
    const a = A.arm[s],
      S = b[i['upperarm_' + s]].p,
      E = b[i['lowerarm_' + s]].p,
      W = b[i['hand_' + s]].p,
      h = v3.norm(v3.cross(v3.sub(E, S), v3.sub(W, E)));
    a.tw0 = wristAngles(rig, s, rig.hand[s].frame.q, v3.norm(v3.sub(W, E)), h)[2] * a.side;
  }
  const head = b[i.head];
  A.eye = v3.add(head.p, rig.eye);
  A.stand = A.eye.slice();
  A.chain = rig.bones.map((n, k) => n in SPINE ? ['s', SPINE[n]] : n in NECK ? ['n', NECK[n]] : null);
  A.armBone = rig.bones.map(n => /^(clavicle|upperarm|lowerarm|hand|index|middle|ring|pinky|thumb|sleeve)/.test(n));
  return A;
}

// Finger pose: for each digit [mcp flex, spread, pip flex, dip flex]; thumb [flex, abduct, twist, mcp, ip]; degrees
// from relaxed.
export const FINGER_SIZE = 21;
export const PAD = [0, 1.45, 1.1]; // cm the soft inside of the first finger swells when the fist closes

export function applyFingers(rig, A, pose, s, f) {
  const i = rig.idx, bind = rig.bind, gB = rig.hand[s].frame, hand = i['hand_' + s], inv = Q.inv(gB.q), sd = s === 'r' ? 1 : -1;
  const H = pose.g[hand], HB = bind[hand], Dh = Q.mul(H.q, Q.inv(HB.q));
  let o = 0;
  for (const d of FINGERS) {
    const J = A.fingers[s][d], ax = v => Q.rot(gB.q, v);
    let D = Dh, pp = H.p, pb = HB.p;
    const mc = i[`${d}_metacarpal_${s}`];
    if (mc !== undefined) {
      const b = bind[mc];
      pose.g[mc] = { p: v3.add(H.p, Q.rot(Dh, v3.sub(b.p, HB.p))), q: Q.mul(Dh, b.q) };
    }
    for (let u = 1; u <= 3; u++) {
      let r;
      if (d === 'thumb')
        r = u === 1
          ? Q.mul(
            Q.axis(ax(J.a), f[o + 2] * RAD * sd),
            Q.mul(Q.axis(ax(J.spread), f[o + 1] * RAD * sd), Q.axis(ax(J.flex), f[o] * RAD))
          )
          : Q.axis(ax(J.own[u - 1]), f[o + 1 + u] * RAD);
      else
        r = u === 1
          ? Q.mul(Q.axis(ax(J.spread), f[o + 1] * RAD * sd), Q.axis(ax(J.flex), f[o] * RAD))
          : Q.axis(ax(J.own[u - 1]), f[o + u] * RAD);
      const k = i[`${d}_0${u}_${s}`], h = i[`${d}_0${u}_half_${s}`], b = bind[k], p = v3.add(pp, Q.rot(D, v3.sub(b.p, pb)));
      const full = Q.mul(D, r), hf = Q.mul(D, Q.exp(v3.mul(Q.log(r), .5)));
      pose.g[k] = { p, q: Q.mul(full, b.q) };
      pose.g[h] = { p, q: Q.mul(hf, b.q) };
      D = full;
      pp = p;
      pb = b.p;
      const pad = d === 'index' && u < 3 ? i[`index_pad_0${u}_${s}`] : undefined;
      // the pad swells into the curl of a closed fist
      if (pad !== undefined) {
        const c = u === 1 ? J.a : J.c,
          n = v3.norm(v3.cross(J.flex, c)),
          k1 = PAD[u] * smooth(60, 77, f[o + 2]) * smooth(28, 48, f[o]);
        pose.g[pad] = { p: v3.add(p, Q.rot(full, v3.mul(ax(n), k1))), q: Q.mul(full, b.q) };
      }
    }
    o += d === 'thumb' ? 5 : 4;
  }
}

// signed distance from a chest-space point (bind coordinates, +X forward) to the tailored torso
// The outline is cut from the jacket itself: 72 directions every 1.5 cm of height, then a 1.25 cm grid of signed
// distances (|y| only: the coat is symmetrical)
const TG = { x0: -34, z0: 92, nx: 61, ny: 33, nz: 40, h: 1.25, hz: 1.5 };

function torsoGrid(rig) {
  const J = rig.byName.jacket, P = J.P, F = J.F, { x0, z0, nx, ny, nz, h, hz } = TG, K = 72, D = new Float32Array(nx * ny * nz),
    top = rig.torso.at(-1)[0], cx = .8;
  for (let k = 0; k < nz; k++) {
    const z = Math.min(Math.max(z0 + k * hz, 96.5), top), R = new Float32Array(K + 1);
    for (let t = 0; t < F.length; t += 3) {
      const a = F[t] * 3, b = F[t + 1] * 3, c = F[t + 2] * 3, q = [];
      for (const [u, v] of [[a, b], [b, c], [c, a]]) {
        const du = P[u + 2] - z, dv = P[v + 2] - z;
        if (du < 0 !== dv < 0) {
          const w = du / (du - dv);
          q.push([P[u] + (P[v] - P[u]) * w - cx, P[u + 1] + (P[v + 1] - P[u + 1]) * w]);
        }
      }
      if (q.length < 2) continue;
      for (let e = 0; e <= 4; e++) {
        const x = q[0][0] + (q[1][0] - q[0][0]) * e / 4,
          y = Math.abs(q[0][1] + (q[1][1] - q[0][1]) * e / 4),
          m = Math.round(Math.atan2(y, x) / Math.PI * K);
        R[m] = Math.max(R[m], Math.hypot(x, y));
      }
    }
    for (let g = 0; g < 4; g++)
      for (let m = 0; m <= K; m++) if (!R[m]) R[m] = Math.max(R[m - 1] || 0, R[m + 1] || 0);
    const poly = Array.from(R, (r, m) => [cx + r * Math.cos(m / K * Math.PI), r * Math.sin(m / K * Math.PI)]);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const x = x0 + i * h, y = j * h;
        let d = 1e9;
        for (let m = 0; m < K; m++) {
          const [ax, ay] = poly[m],
            [bx, by] = poly[m + 1],
            ex = bx - ax,
            ey = by - ay,
            u = clamp(((x - ax) * ex + (y - ay) * ey) / (ex * ex + ey * ey + 1e-9), 0, 1),
            q = Math.hypot(x - ax - ex * u, y - ay - ey * u);
          if (q < d) d = q;
        }
        const an = Math.atan2(y, x - cx) / Math.PI * K, m0 = Math.min(K - 1, an | 0);
        if (Math.hypot(x - cx, y) < lerp(R[m0], R[m0 + 1], an - m0)) d = -d;
        D[(k * ny + j) * nx + i] = d;
      }
  }
  return D;
}

export function torsoDist(rig, x, y, z) {
  const D = rig._tg ||= torsoGrid(rig),
    { x0, z0, nx, ny, nz, h, hz } = TG,
    top = rig.torso.at(-1)[0],
    cl = (v, n) => v < 0 ? 0 : v > n - 1.001 ? n - 1.001 : v,
    fx = (x - x0) / h,
    fy = Math.abs(y) / h,
    u = cl(fx, nx),
    v = cl(fy, ny),
    w = cl((Math.min(z, top) - z0) / hz, nz),
    i = u | 0,
    j = v | 0,
    k = w | 0,
    a = u - i,
    b = v - j,
    c = w - k,
    at = (k, j) => {
      const o = (k * ny + j) * nx + i;
      return D[o] + (D[o + 1] - D[o]) * a;
    };
  const l = (p, q, t) => p + (q - p) * t;
  let d = l(l(at(k, j), at(k, j + 1), b), l(at(k + 1, j), at(k + 1, j + 1), b), c);
  if (u !== fx || v !== fy) d += Math.hypot(u - fx, v - fy) * h;
  if (z > top) d = d > 0 ? Math.hypot(d, z - top) : z - top;
  return d;
}

export const sleeveRadius = s => 5.0 + .8 * smooth(6, 27, s) - .4 * smooth(34, 50, s);

// ---- body -------------------------------------------------------------------------------------
export function solveBody(rig, A, st, pose) {
  const n = rig.n, g = pose.g, base = st.base || rig.bind, D = pose.D || (pose.D = new Array(n));
  pose.bodyOf = null;
  // world rotations relative to a +X facing bind
  const R = st.root.q, chest = Q.mul(R, st.chest), hips = Q.mul(R, st.hips), head = st.head;
  let up = rig._toHead;
  // the first pass only looks for the eye
  if (!up) {
    up = rig._toHead = new Uint8Array(n);
    for (let k = rig.idx.head; k >= 0; k = rig.parent[k]) up[k] = 1;
  }
  for (let pass = 0, off = [0, 0, 0]; pass < 2; pass++) {
    for (let k = 0; k < n; k++) {
      if (!pass && !up[k]) continue;
      const p = rig.parent[k], c = A.chain[k];
      if (p < 0) {
        D[k] = R;
        g[k] = { p: v3.add(st.root.p, Q.rot(R, base[k].p)), q: Q.mul(R, base[k].q) };
        continue;
      }
      D[k] = c ? c[0] === 's' ? Q.slerp(hips, chest, c[1]) : Q.slerp(chest, head, c[1]) : D[p];
      if (rig.bones[k] === 'pelvis') g[k] = { p: v3.add(v3.add(st.root.p, Q.rot(R, base[k].p)), off), q: Q.mul(D[k], base[k].q) };
      else g[k] = { p: v3.add(g[p].p, Q.rot(D[p], v3.sub(base[k].p, base[p].p))), q: Q.mul(D[k], base[k].q) };
    }
    if (pass) break;
    const h = g[rig.idx.head],
      eye = v3.add(h.p, Q.rot(st.base ? Q.mul(h.q, Q.inv(rig.bind[rig.idx.head].q)) : D[rig.idx.head], rig.eye));
    off = v3.sub(st.eye, eye);
  }
  // from here on: the full turn of each part, captured lean included
  if (st.base)
    for (let k = 0; k < n; k++) if (A.chain[k]) D[k] = Q.norm(Q.mul(g[k].q, Q.inv(rig.bind[k].q)));
  pose.eye = st.eye.slice();
  pose.chestQ = D[rig.idx.spine_05];
  pose.kneeDir = st.knee || null;
  return pose;
}

export function shoulder(rig, A, st, pose, s, W) {
  // clavicle follows the hand: protraction with reach, elevation with height
  const i = rig.idx, c = pose.g[i['clavicle_' + s]], u = rig.bind[i['upperarm_' + s]], cb = rig.bind[i['clavicle_' + s]],
    C = pose.chestQ, arm = A.arm[s], L = arm.L1 + arm.L2;
  const S0 = v3.add(c.p, Q.rot(C, v3.sub(u.p, cb.p))),
    d = Q.rot(Q.inv(C), v3.sub(W, S0)),
    r = v3.len(d) / L,
    dn = v3.norm(d),
    sd = arm.side;
  const fwd = smooth(.55, 1.08, r) * clamp(dn[0], -.5, 1) * 15
    + clamp(-dn[1] * sd, 0, 1) * 9 * smooth(.4, .9, r)
    + (st.shrug?.[s]?.[1] || 0);
  const up = smooth(-.35, .95, dn[2]) * 20 * smooth(.35, .95, r) + 2 + (st.shrug?.[s]?.[0] || 0);
  const q = Q.mul(Q.axis([0, 0, 1], -fwd * RAD * sd), Q.axis([1, 0, 0], up * RAD * sd));
  const D = Q.mul(C, q);
  return { D, S: v3.add(c.p, Q.rot(D, v3.sub(u.p, cb.p))) };
}

export function armFrame(S, W) {
  // swivel reference around the shoulder-wrist axis
  return v3.norm(v3.sub(W, S));
}

const PF = v3.norm([1, 0, -.25]), PD = v3.norm([-.25, 0, -1]);

export function pole(x, C, side, phi) {
  // phi=0 elbow hangs straight down, positive opens outward
  // Two references. In front of the body: gravity. Beside and behind it, gravity's reference turns over (the elbow used
  // to jump to the other side of the arm there),
  // so the frame is carried along from the forward direction instead; that one is smooth everywhere but straight back
  // and up, where no arm goes.
  const R = Q.mul(Q.between(Q.rot(C, PF), x), C),
    aT = Q.rot(R, PD),
    bT = Q.rot(R, [0, side, 0]),
    w = smooth(.16, .42, v3.dot(x, Q.rot(C, PF)));
  let th = 0;
  if (w > 0) {
    const dn = Q.rot(C, [-.25, 0, -1]), a = v3.norm(v3.sub(dn, v3.mul(x, v3.dot(dn, x))));
    th = Math.atan2(v3.dot(a, bT), v3.dot(a, aT)) * w;
  }
  return v3.add(v3.mul(aT, Math.cos(phi + th)), v3.mul(bT, Math.sin(phi + th)));
}

export function elbow(arm, S, W, p) {
  const d = Math.min(v3.dist(S, W), (arm.L1 + arm.L2) * .9995),
    x = v3.norm(v3.sub(W, S)),
    a = (arm.L1 * arm.L1 - arm.L2 * arm.L2 + d * d) / (2 * d),
    h = Math.sqrt(Math.max(0, arm.L1 * arm.L1 - a * a));
  return v3.add(v3.mad(S, x, a), v3.mul(p, h));
}

export function softReach(arm, S, W) {
  // eases into full extension instead of popping
  const L = arm.L1 + arm.L2, d = v3.dist(S, W), a = L * .955, m = L * .992;
  if (d <= a) return W;
  const nd = a + (m - a) * (1 - Math.exp(-(d - a) / (m - a)));
  return v3.mad(S, v3.norm(v3.sub(W, S)), nd);
}

// wrist angles of a hand frame against a forearm: [flexion(+palm), deviation(+thumb), twist]
export function wristAngles(rig, s, handQ, foreDir, hinge) {
  const sd = s === 'r' ? 1 : -1, h = rig.hand[s], f = Q.rot(Q.inv(handQ), foreDir), a = h.foreAxis;
  const flex = (Math.atan2(f[1], f[0]) - Math.atan2(a[1], a[0])) * sd,
    dev = -(Math.atan2(f[2], Math.hypot(f[0], f[1])) - Math.atan2(a[2], Math.hypot(a[0], a[1])));
  const t = foreDir, n = v3.cross(hinge, t), z0 = Q.rot(handQ, [0, 0, 1]);
  // remove the wrist bend before measuring the roll
  const un = Q.between(Q.rot(handQ, h.foreAxis), t),
    z = Q.rot(un, z0),
    zp = v3.norm(v3.sub(z, v3.mul(t, v3.dot(z, t)))),
    tw = Math.atan2(v3.dot(v3.cross(n, zp), t), v3.dot(n, zp));
  return [flex, dev, tw * sd];
}

export function placeArm(rig, A, st, pose, s, grip, phi, sh, opt = {}) {
  const i = rig.idx, arm = A.arm[s], g = pose.g, C = pose.chestQ, sd = arm.side;
  let W = T.pt(grip, rig.hand[s].wrist);
  const W2 = opt.exact ? W : softReach(arm, sh.S, W);
  if (W2 !== W) {
    grip = { p: v3.add(grip.p, v3.sub(W2, W)), q: grip.q };
    W = W2;
  }
  const x = armFrame(sh.S, W), p = pole(x, C, sd, phi), E = elbow(arm, sh.S, W, p), hinge = v3.norm(v3.cross(p, x));
  const uD = v3.norm(v3.sub(E, sh.S)),
    fD = v3.norm(v3.sub(W, E)),
    fr = d => {
      const y = v3.norm(v3.sub(hinge, v3.mul(d, v3.dot(hinge, d))));
      return Q.basis(d, y, v3.cross(d, y));
    };
  const DU = Q.mul(fr(uD), arm.qU), DF = Q.mul(fr(fD), arm.qF), bind = rig.bind;
  const set = (name, D, from, fromB) => {
    const k = i[name + '_' + s];
    if (k === undefined) return;
    const b = bind[k];
    g[k] = { p: v3.add(from, Q.rot(D, v3.sub(b.p, fromB))), q: Q.mul(D, b.q) };
    pose.D[k] = D;
  };
  const cl = g[i['clavicle_' + s]];
  g[i['clavicle_' + s]] = { p: cl.p, q: Q.mul(sh.D, bind[i['clavicle_' + s]].q) };
  for (const q of ['clavicle_out', 'clavicle_scap']) set(q, sh.D, cl.p, bind[i['clavicle_' + s]].p);
  const ub = bind[i['upperarm_' + s]], eb = bind[i['lowerarm_' + s]];
  g[i['upperarm_' + s]] = { p: sh.S, q: Q.mul(DU, ub.q) };
  pose.D[i['upperarm_' + s]] = DU;
  // shoulder half of the upper arm keeps some of the clavicle roll so the cap of the jacket does not wring
  const rel = Q.mul(Q.inv(sh.D), DU),
    sw = Q.between(v3.norm(v3.sub(eb.p, ub.p)), Q.rot(rel, v3.norm(v3.sub(eb.p, ub.p)))),
    swD = Q.mul(sh.D, sw);
  for (const [nm, k] of [['upperarm_twist_01', .35], ['upperarm_twist_02', .7], ['upperarm_correctiveRoot', .5]])
    set(nm, Q.slerp(swD, DU, k), sh.S, ub.p);
  g[i['lowerarm_' + s]] = { p: E, q: Q.mul(DF, eb.q) };
  pose.D[i['lowerarm_' + s]] = DF;
  const wa = wristAngles(rig, s, grip.q, fD, hinge), tw = wa[2] * sd, dt = tw - arm.tw0;
  for (const [nm, k] of [['lowerarm_twist_01', .8], ['lowerarm_twist_02', .4], ['lowerarm_correctiveRoot', 0]])
    set(nm, Q.mul(Q.axis(fD, dt * k), DF), E, eb.p);
  const hb = T.mul(grip, rig.hand[s].boneFromGrip);
  g[i['hand_' + s]] = hb;
  for (const nm of ['weapon']) set(nm, hb.q, hb.p, bind[i['hand_' + s]].p);
  sleeve(rig, A, pose, s, sh.S, E, W, uD, fD, hinge, tw, grip, opt);
  pose.arm = pose.arm || {};
  pose.arm[s] = {
    S: sh.S, E, W, hinge, wrist: wa, bend: Math.acos(clamp(v3.dot(uD, fD), -1, 1)), grip, x,
    reach: v3.dist(sh.S, W) / (arm.L1 + arm.L2)
  };
  return grip;
}

const PRESS = +(globalThis.process?.env?.PRESS ?? 2.4); // cm a sleeve can be squeezed
export const CLOTH = { R: 4.7, half: 5.2, inner: .9 };

function sleeve(rig, A, pose, s, S, E, W, uD, fD, hinge, tw, grip, opt) {
  const arm = A.arm[s],
    F = arm.L2,
    beta = Math.acos(clamp(v3.dot(uD, fD), -1, 1)),
    R = CLOTH.R,
    t = Math.min(R * Math.tan(Math.min(beta, 2.75) / 2), 15),
    rr = beta > 1e-3 ? t / Math.tan(beta / 2) : R,
    lag = opt.cloth;
  const nF = v3.cross(hinge, fD),
    P0 = v3.mad(E, fD, t),
    C = v3.mad(P0, nF, rr),
    hf = Q.rot(grip.q, rig.hand[s].foreAxis),
    toBind = T.mul(rig.bind[rig.idx.spine_04], T.inv(pose.g[rig.idx.spine_04]));
  let press = null;
  arm.rings.forEach((bone, k) => {
    const sl = rig.ringS[k];
    let p, d, w = 0;
    if (sl <= F - t) {
      p = v3.mad(W, fD, -sl);
      d = fD;
      w = smooth(9, 0, F - t - sl);
    } else if (sl >= F + t) {
      p = v3.mad(E, uD, -(sl - F));
      d = uD;
      w = smooth(9, 0, sl - F - t);
    } else {
      const u = (sl - (F - t)) / (2 * t), a = u * beta, q = Q.axis(hinge, -a);
      p = v3.add(C, Q.rot(q, v3.sub(P0, C)));
      d = Q.rot(q, fD);
      w = 1;
    }
    let n = v3.cross(hinge, d);
    const g = w * smooth(.15, 1.1, beta),
      h = CLOTH.half,
      ain = lerp(h, Math.min(h, rr * CLOTH.inner), g),
      aout = h + g * Math.min(3.2, .42 * rr * (1 / Math.cos(Math.min(beta, 2.6) / 2) - 1));
    const sz = (ain + aout) / (2 * h);
    p = v3.mad(p, n, -(aout - ain) / 2);
    // roll: cuff follows the hand, elbow follows the hinge
    const roll = tw * (1 - smooth(1, F * .82, sl));
    let zc = Q.rot(Q.axis(d, roll), n), x = d;
    if (sl < 7) {
      const m = .22 * smooth(5, 0, sl), q = Q.exp(v3.mul(Q.log(Q.between(d, hf)), m));
      x = Q.rot(q, d);
      zc = Q.rot(q, zc);
    }
    if (lag) {
      const L = lag[k];
      if (L) p = v3.add(p, L);
    }
    // cloth squeezed between arm and body: the near side of the ring gives way, the far side stays
    let by = 1, bz = 1;
    if (sl > 9 && sl < 50) {
      const c = T.pt(toBind, p), need = 5.2 * (1 + .03 * g) + .3, d0 = torsoDist(rig, ...c);
      if (d0 < need && c[2] > 98) {
        const e = .3,
          gr = v3.norm(
            [0, 1, 2].map(q => {
              const u = c.slice(), v = c.slice();
              u[q] += e;
              v[q] -= e;
              return torsoDist(rig, ...u) - torsoDist(rig, ...v);
            })
          ),
          nw = Q.rot(Q.inv(toBind.q), gr),
          pr = PRESS * (1 - Math.exp(-(need - d0) / PRESS)) * smooth(9, 16, sl) * smooth(50, 44, sl);
        p = v3.mad(p, nw, pr / 2);
        press = [nw, pr / 2 / h];
      } else press = null;
    } else press = null;
    const y = v3.norm(v3.cross(zc, x)), z = v3.cross(x, y);
    if (press) {
      by = 1 - press[1] * Math.abs(v3.dot(y, press[0]));
      bz = 1 - press[1] * Math.abs(v3.dot(z, press[0]));
    }
    const cf = opt.cuff?.[k], e = cf ? 1 + cf[2] : 1;
    if (cf) p = v3.mad(v3.mad(p, y, cf[0]), z, cf[1]);
    pose.g[bone] = { p, q: Q.basis(x, y, z) };
    pose.scale[bone] = [1, (1 + .06 * g) * e * by, sz * e * bz];
  });
}

const LEGSOFT = .965;

export function placeLeg(rig, A, pose, s, foot, phi = 0, toe = null, bare = false) {
  // bare: only hip, knee and ankle, for the solver that tries many legs
  const i = rig.idx, leg = A.leg[s], g = pose.g, H = g[i['thigh_' + s]].p, bind = rig.bind, L = leg.L1 + leg.L2;
  let F = foot.p;
  const d0 = v3.dist(H, F), a0 = L * LEGSOFT, m = L * .995;
  // a knee never snaps straight
  if (d0 > a0) F = v3.mad(H, v3.norm(v3.sub(F, H)), a0 + (m - a0) * (1 - Math.exp(-(d0 - a0) / (m - a0))));
  const d = v3.dist(H, F),
    x = v3.norm(v3.sub(F, H)),
    fw = Q.rot(Q.slerp(pose.D[i.pelvis], Q.mul(foot.q, Q.inv(leg.foot.q)), .5), [1, 0, 0]);
  let p = v3.norm(v3.sub(fw, v3.mul(x, v3.dot(fw, x))));
  const kd = pose.kneeDir?.[s];
  if (kd && kd.w > .001) {
    const q = v3.sub(kd.d, v3.mul(x, v3.dot(kd.d, x))), l = v3.len(q);
    if (l > .15) {
      const b = v3.lerp(p, v3.mul(q, 1 / l), kd.w), c = v3.sub(b, v3.mul(x, v3.dot(b, x)));
      if (v3.len(c) > .05) p = v3.norm(c);
    }
  }
  if (phi) p = Q.rot(Q.axis(x, phi), p);
  const a = (leg.L1 * leg.L1 - leg.L2 * leg.L2 + d * d) / (2 * d),
    h = Math.sqrt(Math.max(0, leg.L1 * leg.L1 - a * a)),
    K = v3.add(v3.mad(H, x, a), v3.mul(p, h)),
    kn = v3.norm(v3.cross(p, x));
  const fr = d => {
      const y = v3.norm(v3.sub(kn, v3.mul(d, v3.dot(kn, d))));
      return Q.basis(d, y, v3.cross(d, y));
    },
    DT = Q.mul(fr(v3.norm(v3.sub(K, H))), leg.qT),
    DF = Q.mul(foot.q, Q.inv(leg.foot.q));
  let DC = Q.mul(fr(v3.norm(v3.sub(F, K))), leg.qC);
  const DC0 = DC;
  const hb = bind[i['thigh_' + s]].p, kb = bind[i['calf_' + s]].p, fb = bind[i['foot_' + s]].p;
  // a captured shin turns with its foot, not only with the knee
  if (kd?.c && kd.w > .001) {
    const ax = v3.norm(v3.sub(fb, kb)), r = Q.mul(Q.inv(DC), kd.c);
    let tw = 2 * Math.atan2(r[0] * ax[0] + r[1] * ax[1] + r[2] * ax[2], r[3]);
    tw -= 2 * Math.PI * Math.round(tw / (2 * Math.PI));
    const lim = 32 * RAD;
    DC = Q.norm(Q.mul(DC, Q.axis(ax, lim * Math.tanh(tw / lim) * kd.w * (1 - smooth(1.6, 2.6, Math.abs(tw))))));
  }
  if (bare) {
    for (const [nm, D, o] of [['calf_', DC, K], ['foot_', DF, F]]) {
      const k = i[nm + s];
      g[k] = { p: v3.add(o, Q.rot(D, [0, 0, 0])), q: Q.mul(D, bind[k].q) };
    }
    return;
  }
  for (let k = 0; k < rig.n; k++) {
    const nm = rig.bones[k];
    if (!nm.endsWith('_' + s)) continue;
    let D, o, ob;
    if (nm.startsWith('leg_') || nm.startsWith('thigh_half')) continue;
    if (nm.startsWith('thigh')) [D, o, ob] = [DT, H, hb];
    else if (nm.startsWith('calf')) [D, o, ob] = [DC, K, kb];
    else if (nm.startsWith('foot') || nm.startsWith('ball')) [D, o, ob] = [DF, F, fb];
    else continue;
    g[k] = { p: v3.add(o, Q.rot(D, v3.sub(bind[k].p, ob))), q: Q.mul(D, bind[k].q) };
  }
  trouserLeg(rig, A, pose, s, H, K, F, kn, DT, DC, DF, DC0);
  if (toe && i['ball_' + s] !== undefined) g[i['ball_' + s]] = T.mul(g[i['foot_' + s]], toe);
}

// trouser rings: the same bend as the sleeves; the hip carries a half joint, the top keeps the roll of the pelvis, the
// hem follows the boot
export const LEG = { R: 8.2, inner: .88 };

function trouserLeg(rig, A, pose, s, H, K, F, hinge, DT, DC, DF, DC0) {
  const leg = A.leg[s],
    L2 = leg.L2,
    tD = v3.norm(v3.sub(K, H)),
    sD = v3.norm(v3.sub(F, K)),
    beta = Math.acos(clamp(v3.dot(tD, sD), -1, 1)),
    t = Math.min(LEG.R * Math.tan(Math.min(beta, 2.75) / 2), 24),
    rr = beta > 1e-3 ? t / Math.tan(beta / 2) : LEG.R,
    nF = v3.cross(hinge, sD),
    P0 = v3.mad(K, sD, t),
    C = v3.mad(P0, nF, rr),
    DP = pose.D[rig.idx.pelvis],
    bT = v3.norm(v3.sub(rig.bind[rig.idx['calf_' + s]].p, rig.bind[rig.idx['thigh_' + s]].p)),
    rel = Q.rot(Q.mul(Q.inv(DP), DT), bT),
    swing = Q.mul(DP, Q.between(bT, rel)),
    bF = v3.norm(v3.sub(rig.bind[rig.idx['foot_' + s]].p, rig.bind[rig.idx['calf_' + s]].p)),
    rf = Q.mul(Q.inv(DC), DF),
    bend = Q.rot(rf, bF),
    hip = rig.idx['thigh_half_' + s];
  const r0 = Q.mul(Q.inv(DC0), DF);
  let turn = 2 * Math.atan2(r0[0] * bF[0] + r0[1] * bF[1] + r0[2] * bF[2], r0[3]);
  turn -= 2 * Math.PI * Math.round(turn / (2 * Math.PI));
  // how far the boot is turned against the knee: the lower trouser leg turns with it
  {
    const m = 48 * RAD;
    turn = m * Math.tanh(turn / m) * (1 - smooth(1.7, 2.8, Math.abs(turn)));
  }
  // the hem opens as the ankle bends
  const open = smooth(6, 30, 2 * Math.acos(clamp(Math.abs(Q.between(sD, Q.rot(DC, bend))[3]), 0, 1)) / RAD);
  pose.g[hip] = { p: H, q: Q.mul(Q.slerp(DP, swing, .5), rig.bind[hip].q) };
  // the crease of a raised thigh sits a little deeper than its bulk
  {
    const fl = Math.acos(clamp(v3.dot(bT, rel), -1, 1)) / RAD, c = 1 - .085 * smooth(28, 72, fl);
    pose.scale[hip] = [1, c, c];
    pose.g[hip].p = v3.mad(H, Q.rot(DP, [1, 0, -.5]), 1.3 * smooth(35, 75, fl) + 1.7 * smooth(.12, .5, bT[0] - rel[0]));
  }
  leg.rings.forEach((bone, k) => {
    const sl = rig.legS[k], [cy, cz, hz] = rig.legInfo[s][k];
    let p, d, w = 0;
    if (sl <= L2 - t) {
      p = v3.mad(F, sD, -sl);
      d = sD;
      w = smooth(12, 0, L2 - t - sl);
    } else if (sl >= L2 + t) {
      p = v3.mad(K, tD, -(sl - L2));
      d = tD;
      w = smooth(12, 0, sl - L2 - t);
    } else {
      const u = (sl - (L2 - t)) / (2 * t), a = u * beta, q = Q.axis(hinge, -a);
      p = v3.add(C, Q.rot(q, v3.sub(P0, C)));
      d = Q.rot(q, sD);
      w = 1;
    }
    let n = v3.cross(hinge, d);
    const g = w * smooth(.2, 1.1, beta),
      hb = hz + cz,
      hf = hz - cz,
      ain = lerp(hb, Math.min(hb, rr * LEG.inner), g),
      aout = hf + g * Math.min(4.5, .42 * rr * (1 / Math.cos(Math.min(beta, 2.6) / 2) - 1)),
      sz = (ain + aout) / (2 * hz),
      cn = (ain - aout) / 2;
    if (sl > 50) {
      const n0 = Q.rot(swing, Q.rot(rig.bind[bone].q, [0, 0, 1])),
        m = v3.norm(v3.sub(n0, v3.mul(d, v3.dot(n0, d)))),
        a = Math.atan2(v3.dot(v3.cross(n, m), d), v3.dot(n, m));
      n = Q.rot(Q.axis(d, a * smooth(52, 80, sl)), n);
    }
    if (sl < 40) n = Q.rot(Q.axis(d, turn * .94 * smooth(40, 9, sl)), n);
    // toes up: the hem rides up over the boot
    if (sl < 20) {
      const f0 = Q.rot(DF, [1, 0, 0]),
        dors = Math.max(0, Math.asin(clamp(-v3.dot(f0, sD), -1, 1)) / RAD - 8),
        ride = smooth(20, 0, sl) * Math.min(4.2, dors * .11);
      p = v3.mad(v3.mad(p, sD, -ride), n, ride * .45);
    }
    let x = d;
    if (sl < 16) {
      const m = .62 * smooth(18, 0, sl), q = Q.exp(v3.mul(Q.log(Q.between(sD, Q.rot(DC, bend))), m));
      x = Q.rot(q, d);
      n = Q.rot(q, n);
    }
    const y = v3.norm(v3.cross(n, x)), z = v3.cross(x, y);
    pose.g[bone] = { p: v3.mad(v3.mad(p, y, cy), z, cn), q: Q.basis(x, y, z) };
    const op = sl < 22 ? 1 + .085 * open * smooth(22, 3, sl) : 1;
    pose.scale[bone] = [1, (1 + .05 * g) * op, sz * op];
  });
}

export { finishPose };
