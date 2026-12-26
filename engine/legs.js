// Lower body clearance: ankles keep their range, legs pass beside each other, the pelvis tilts under a high knee,
// heels stay off the seat.
import { v3, Q, T, RAD, clamp, lerp, smooth } from './math.js';
import * as P from './performer.js';
import { gauss, stateOf } from './bake.js';
// hip pitch, knee r, knee l, side r, side l, reach r, reach l
const HANDS = ['r', 'l'], CH = 7, LO = [-6, -9, -9, -3, -3, -34, -34], HI = [22, 48, 48, 14, 14, 34, 34];

const seg = (a, b, c, d) => {
  // closest distance between two segments with parameters
  const u = v3.sub(b, a), v = v3.sub(d, c), w = v3.sub(a, c), A = v3.dot(u, u), B = v3.dot(u, v), C = v3.dot(v, v),
    D = v3.dot(u, w), E = v3.dot(v, w), den = A * C - B * B;
  let s = den > 1e-6 ? clamp((B * E - C * D) / den, 0, 1) : 0, t = (B * s + E) / C;
  if (t < 0) {
    t = 0;
    s = clamp(-D / A, 0, 1);
  } else if (t > 1) {
    t = 1;
    s = clamp((B - D) / A, 0, 1);
  }
  return [v3.dist(v3.mad(a, u, s), v3.mad(c, v, t)), s, t];
};

function turnOut(M, f, s) {
  // a loaded foot pivots on the ball toward its knee, so the ankle hinges instead of rolling
  const { rig, A, pose } = M, x = f.footRaw[s];
  if (M.C.nofloor) return x;
  const b = A.leg[s].foot, ix = rig.idx;
  P.placeLeg(rig, A, pose, s, x, kneeOf(M, f, s));
  const K = pose.g[ix['calf_' + s]].p,
    An = pose.g[ix['foot_' + s]].p,
    D = Q.mul(x.q, Q.inv(b.q)),
    fw = Q.rot(D, [1, 0, 0]),
    dx = K[0] - An[0],
    dy = K[1] - An[1],
    lean = Math.hypot(dx, dy),
    flat = clamp((Math.hypot(fw[0], fw[1]) - .5) / .3, 0, 1);
  let a = (Math.atan2(dy, dx) - Math.atan2(fw[1], fw[0])) / RAD;
  a -= 360 * Math.round(a / 360);
  // a captured foot already turns by itself
  const ex = Math.sign(a) * Math.max(0, Math.abs(a) - 8),
    up = x.p[2] - f.floor - b.p[2],
    w = clamp((lean - 5) / 10, 0, 1)
      * clamp((24 - up) / 14, 0, 1)
      * flat
      * (Math.abs(a) > 110 ? clamp((150 - Math.abs(a)) / 40, 0, 1) : 1),
    y = clamp(ex * w, -42, 42) * (1 - (f.knee?.[s]?.w || 0));
  if (Math.abs(y) < .05) return x;
  const Z = Q.axis([0, 0, 1], y * RAD), ball = Q.rot(D, v3.sub(rig.bind[ix['ball_' + s]].p, b.p));
  return { p: v3.add(x.p, v3.sub(ball, Q.rot(Z, ball))), q: Q.mul(Z, x.q) };
}

export function limitAnkles(M, sel) {
  // roll, pitch, twist against the shin in degrees; a planted sole stays flat until the ankle runs out, then the heel
  // lifts over the ball
  const { F, rig, A, pose } = M,
    soft = (x, m) => {
      const a = Math.abs(x), k = m * .72;
      return a <= k ? x : Math.sign(x) * (k + (m - k) * (1 - Math.exp(-(a - k) / (m - k))));
    };
  F.forEach(f => {
    f.footRaw ||= { r: f.foot.r, l: f.foot.l };
    P.solveBody(rig, A, stateOf(f), pose);
    for (const s of HANDS) {
      if (sel && !(sel[s][f.i] > .001)) continue;
      if (!sel) f.foot[s] = turnOut(M, f, s);
      for (let it = sel ? 1 : 0; it < 5; it++) {
        const lim = it ? (x, m) => clamp(x, -m, m) : soft; // the knee follows the foot, so repeat until it holds
        P.placeLeg(rig, A, pose, s, f.foot[s], kneeOf(M, f, s), null, true);
        // a real ankle cannot roll, bend and twist to its ends all at once
        const b = A.leg[s].foot,
          g = pose.g,
          ix = rig.idx,
          shin = Q.mul(g[ix['calf_' + s]].q, Q.inv(rig.bind[ix['calf_' + s]].q)),
          D0 = Q.mul(f.foot[s].q, Q.inv(b.q)),
          e = Q.log(Q.mul(Q.inv(shin), D0)).map(x => x / RAD),
          up = Math.min(f.foot[s].p[2] - f.floor, wallGap(M, f.foot[s].p)) - b.p[2],
          w = M.C.nofloor ? 1 : clamp((up - .5) / 9, 0, 1),
          L3 = [lerp(28, 16, w), lerp(33, 27, w), lerp(34, 24, w)],
          l1 = e.map((x, k) => lim(x, L3[k])),
          full = Math.hypot(...l1.map((x, k) => x / L3[k])),
          cap = lerp(1.75, 1.12, w),
          l = full > cap ? l1.map(x => x * cap / full) : l1;
        if (v3.dist(l, e) < .05) break;
        const D1 = Q.norm(Q.mul(shin, Q.exp(v3.mul(l, RAD)))),
          ball = v3.sub(rig.bind[ix['ball_' + s]].p, b.p),
          p = v3.add(f.foot[s].p, v3.mul(v3.sub(Q.rot(D0, ball), Q.rot(D1, ball)), 1 - w));
        f.foot[s] = { p, q: Q.mul(D1, b.q) };
      }
    }
  });
  soles(M);
}

// nothing goes below the ground: the lowest point of the sole rests on it
function shoeHull(rig, s) {
  // the outermost points of the real shoe in 260 directions, with how much each follows the toes
  const key = '_hull_' + s;
  if (rig[key]) return rig[key];
  const m = rig.byName.shoes, sd = s === 'r' ? 1 : -1, bi = rig.idx['ball_' + s], L = [], set = new Set();
  for (let v = 0; v < m.P.length / 3; v++) if (m.P[v * 3 + 1] * sd > 0) L.push(v);
  for (let k = 0; k < 260; k++) {
    const z = 1 - 2 * (k + .5) / 260, r = Math.sqrt(1 - z * z), a = k * 2.399963, d = [r * Math.cos(a), r * Math.sin(a), z];
    let b = -1e9, w = -1;
    for (const v of L) {
      const x = m.P[v * 3] * d[0] + m.P[v * 3 + 1] * d[1] + m.P[v * 3 + 2] * d[2];
      if (x > b) {
        b = x;
        w = v;
      }
    }
    set.add(w);
  }
  for (const v of L) if (m.P[v * 3 + 2] < .9 && v % 3 === 0) set.add(v); // plus the tread
  return rig[key] = [...set].map(v => {
    let wb = 0;
    for (let j = 0; j < 4; j++) if (m.BI[v * 4 + j] === bi) wb += m.BW[v * 4 + j];
    return [m.P[v * 3], m.P[v * 3 + 1], m.P[v * 3 + 2], wb];
  });
}

// a wall that is run on: move.wall = { y, side } (side +1: it stands on the right)
const wallGap = (M, p) => {
  const w = M.C.wall;
  return w ? (w.y - p[1]) * w.side : 1e9;
};

export function soles(M) {
  if (M.C.wall) {
    const { F, A, rig } = M, n = -M.C.wall.side;
    for (const f of F)
      for (const s of HANDS) {
        const x = f.foot[s], b = A.leg[s].foot;
        if (wallGap(M, x.p) > 34) continue;
        const bb = rig.bind[rig.idx['ball_' + s]],
          t = f.toe?.[s],
          X = T.mul(x, T.inv(b)),
          XT = t ? T.mul(T.mul(x, t), T.inv(bb)) : X;
        let lo = 0;
        for (const [u, v, h, w] of shoeHull(rig, s)) {
          let g = wallGap(M, T.pt(X, [u, v, h]));
          if (t && w) g += w * (wallGap(M, T.pt(XT, [u, v, h])) - g);
          if (g < lo) lo = g;
        }
        if (lo < -.15) f.foot[s] = { p: [x.p[0], x.p[1] - n * (lo - .1), x.p[2]], q: x.q };
      }
  }
  if (M.C.nofloor) return;
  const { F, A, rig } = M;
  for (const f of F)
    for (const s of HANDS) {
      const x = f.foot[s], b = A.leg[s].foot;
      if (x.p[2] - f.floor > 34) continue;
      const bb = rig.bind[rig.idx['ball_' + s]],
        t = f.toe?.[s],
        X = T.mul(x, T.inv(b)),
        XT = t ? T.mul(T.mul(x, t), T.inv(bb)) : X,
        az = Q.rot(Q.inv(X.q), [0, 0, 1]),
        at = Q.rot(Q.inv(XT.q), [0, 0, 1]);
      let lo = 0;
      for (const [u, v, h, w] of shoeHull(rig, s)) {
        let z = X.p[2] + az[0] * u + az[1] * v + az[2] * h;
        if (t && w) z += w * (XT.p[2] + at[0] * u + at[1] * v + at[2] * h - z);
        z += -f.floor;
        if (z < lo) lo = z;
      }
      if (lo < -.15) f.foot[s] = { p: [x.p[0], x.p[1], x.p[2] - lo - .1], q: x.q };
    }
}

// degrees outward
export const kneeOf = (M, f, s) => (
  (M.C.knee[s].t.length ? M.C.knee[s].at(f.t)[0] : 0) + (f.legFix ? f.legFix[s === 'r' ? 1 : 2] : 0)
)
  * RAD
  * (s === 'r' ? -1 : 1)
  + (f.calm?.[s] || 0);

export function energy(M, f, base, st0, x) {
  // how much the legs overlap for a given correction
  const { rig, A, pose } = M, ix = rig.idx, st = x[0] ? { ...st0, hips: Q.mul(st0.hips, Q.euler(x[0], 0, 0)) } : st0;
  // the body only moves when the hips do
  if (!pose.bodyOf || pose.bodyOf[0] !== st0 || pose.bodyOf[1] !== x[0]) {
    P.solveBody(rig, A, st, pose);
    pose.bodyOf = [st0, x[0]];
  }
  const g = pose.g, L = {}, RQ = f.R.q;
  let e = 0;
  const add = v => { if (v > 0) e += v * v; };
  HANDS.forEach((s, i) => {
    const sd = i ? -1 : 1, H = g[ix['thigh_' + s]].p, side = Q.rot(RQ, [0, sd, 0]);
    let F = v3.mad(base[s].p, side, x[3 + i]);
    const h = v3.sub(F, H), hl = v3.len(h);
    F = v3.mad(F, v3.mul(h, 1 / hl), x[5 + i]);
    const foot = { p: F, q: base[s].q };
    P.placeLeg(rig, A, pose, s, foot, kneeOf(M, f, s) - x[1 + i] * RAD * sd, null, true);
    const K = g[ix['calf_' + s]].p,
      An = g[ix['foot_' + s]].p,
      D = Q.mul(g[ix['foot_' + s]].q, Q.inv(A.leg[s].foot.q)),
      heel = v3.add(An, Q.rot(D, [-5, 0, -4.5])),
      toe = v3.add(An, Q.rot(D, [17, 0, -5]));
    L[s] = { H, K, F: An, heel, toe, top: v3.lerp(H, K, .22), mid: v3.lerp(H, K, .34), D };
  });
  const gap = M.C.legGap || 0,
    r = L.r,
    l = L.l,
    pr = (a, b, ra, c, d, rb, m = 1.1) => {
      const [q, u, v] = seg(a, b, c, d);
      add((Array.isArray(ra) ? lerp(ra[0], ra[1], u) : ra) + (Array.isArray(rb) ? lerp(rb[0], rb[1], v) : rb) + m + gap - q);
    };
  pr(r.mid, r.K, [9.6, 9.2], l.mid, l.K, [9.6, 9.2], .9);
  pr(r.top, r.K, [10, 9.2], l.K, l.F, [9.2, 8.6]);
  pr(l.top, l.K, [10, 9.2], r.K, r.F, [9.2, 8.6]);
  pr(r.K, r.F, [9.2, 8.6], l.K, l.F, [9.2, 8.6]); // legs beside each other
  pr(r.heel, r.toe, 6, l.heel, l.toe, 6, .4);
  pr(r.heel, r.toe, 6, l.K, l.F, [9.2, 8.6]);
  pr(l.heel, l.toe, 6, r.K, r.F, [9.2, 8.6]);
  pr(r.heel, r.toe, 6, l.top, l.K, [10.4, 9.2]);
  pr(l.heel, l.toe, 6, r.top, r.K, [10.4, 9.2]);
  const DP = pose.D[ix.pelvis],
    c0 = g[ix.pelvis].p,
    seat = p => {
      const q = Q.rot(Q.inv(DP), v3.sub(p, c0));
      return Math.max(0, Math.hypot(Math.max(0, Math.abs(q[1]) - 9), q[0] + 1, Math.max(0, Math.abs(q[2] + 3) - 4)));
    };
  // hip flexion against the belt; thigh never crosses under the other
  for (const s of HANDS) {
    const o = L[s];
    for (const p of [o.heel, o.F, o.toe, v3.lerp(o.F, o.K, .5)]) add(18.5 + (p === o.F ? 2.5 : 0) - seat(p));
    const th = v3.norm(v3.sub(o.H, o.K)), sh = v3.norm(v3.sub(o.F, o.K)), fold = Math.acos(clamp(v3.dot(th, sh), -1, 1)) / RAD;
    add((58 - fold) * .5); // knee keeps 58 degrees between thigh and shin
    const t = Q.rot(Q.inv(DP), v3.norm(v3.sub(o.K, o.H))), fl = Math.atan2(t[0], -t[2]) / RAD;
    add((fl - 58) * .34);
    add((-t[1] * (s === 'r' ? 1 : -1) * 57 - 9) * .3);
  }
  // a loaded shin stays over the foot, knee points with the toes
  for (const s of HANDS) {
    const o = L[s],
      sh = Q.rot(Q.inv(o.D), v3.norm(v3.sub(o.K, o.F))),
      kn = Q.rot(Q.inv(o.D), v3.norm(v3.sub(o.K, v3.lerp(o.H, o.F, .5))));
    const ld = clamp((26 - (o.F[2] - f.floor)) / 12, .6, 1);
    add((Math.abs(Math.asin(clamp(sh[1], -1, 1))) / RAD - 16) * .24 * ld);
    if (v3.dist(o.H, o.F) < 78) add((Math.abs(Math.atan2(kn[1], Math.max(.05, kn[0] * .8 + kn[2] * .2))) / RAD - 40) * .1 * ld);
  }
  const fl = f.floor;
  if (!M.C.nofloor)
    for (const s of HANDS) {
      const o = L[s];
      for (
        const [p, r] of [
          [o.K, 9.6], [o.mid, 9.8], [v3.lerp(o.K, o.F, .5), 9], [v3.lerp(o.K, o.F, .85), 8.4], [o.heel, 3.6], [o.toe, 3]
        ]
      ) add((r + .3 - p[2] + fl) * .8);
    }
  return e;
}

export function legRoom(M, passes = 5) {
  let w = 0;
  for (let k = 0; k < passes; k++) {
    w = roomPass(M, k);
    if (!w) break;
  }
  return w;
}

function roomPass(M, pass) {
  const { F, C, fps } = M,
    n = F.length,
    W = [1 / 30, 1 / 32, 1 / 32, 1 / 5, 1 / 5, 1 / 9, 1 / 9],
    step = [6, 7, 7, 1.4, 1.4, 1.6, 1.6];
  let any = false;
  const orig = F.map(f => ({ r: f.foot.r, l: f.foot.l, hips: f.hips }));
  limitAnkles(M);
  const base = F.map(f => ({ r: { p: f.footRaw.r.p, q: f.foot.r.q }, l: { p: f.footRaw.l.p, q: f.foot.l.q } })),
    fix = new Float32Array(n * CH);
  let x = new Array(CH).fill(0);
  F.forEach((f, i) => {
    const st = { ...stateOf(f) },
      J = y => energy(M, f, base[i], st, y) * 1.2 + y.reduce((s, v, k) => s + (v * W[k]) ** 2, 0) * .35;
    const zero = new Array(CH).fill(0);
    if (energy(M, f, base[i], st, zero) < .02) {
      x = zero;
      return;
    }
    any = true;
    if (f.legFix) x = x.map((v, k) => clamp(v + f.legFix[k], LO[k], HI[k]) - f.legFix[k]);
    let b = J(x), z = J(zero);
    if (z < b) {
      x = zero;
      b = z;
    }
    let g = 1;
    for (let it = 0; it < 16; it++) {
      let better = false;
      for (let k = 0; k < CH; k++)
        for (const d of [1, -1]) {
          const y = x.slice(), of = f.legFix, k0 = of ? of[k] : 0;
          y[k] = clamp(y[k] + k0 + d * step[k] * g, LO[k], HI[k]) - k0;
          const c = J(y);
          if (c < b - 1e-6) {
            x = y;
            b = c;
            better = true;
          }
        }
      if (!better) {
        g *= .5;
        if (g < .12) break;
      }
    }
    for (let k = 0; k < CH; k++) fix[i * CH + k] = x[k];
  });
  if (!any) return 0;
  const r = Math.round(fps * .06), e = new Float32Array(fix.length); // hold the largest correction a moment, then ease
  for (let k = 0; k < CH; k++)
    for (let i = 0; i < n; i++) {
      let v = 0;
      for (let q = i - r; q <= i + r; q++) {
        const j = C.loop ? ((q % (n - 1)) + n - 1) % (n - 1) : clamp(q, 0, n - 1), y = fix[j * CH + k];
        if (Math.abs(y) > Math.abs(v)) v = y;
      }
      e[i * CH + k] = v;
    }
  gauss(e, fps * .045, CH, C.loop);
  let worst = 0;
  F.forEach((f, i) => {
    const o = f.legFix, y = Array.from(e.subarray(i * CH, i * CH + CH), (v, k) => o ? clamp(v + o[k], LO[k], HI[k]) - o[k] : v);
    f.legFix = o ? y.map((v, k) => v + o[k]) : y.slice();
    f.hips = Q.mul(orig[i].hips, Q.euler(y[0], 0, 0));
    HANDS.forEach((s, q) => {
      const sd = q ? -1 : 1, side = Q.rot(f.R.q, [0, sd, 0]), st = stateOf(f);
      P.solveBody(M.rig, M.A, st, M.pose);
      const H = M.pose.g[M.rig.idx['thigh_' + s]].p;
      let p = v3.mad(base[i][s].p, side, y[3 + q]);
      p = v3.mad(p, v3.norm(v3.sub(p, H)), y[5 + q]);
      const lo = f.floor + M.A.leg[s].foot.p[2] - .5;
      if (p[2] < Math.min(lo, base[i][s].p[2])) p[2] = Math.min(lo, base[i][s].p[2]);
      f.footRaw[s] = { p, q: f.footRaw[s].q };
      f.foot[s] = { p, q: base[i][s].q };
    });
    const z = energy(M, f, { r: f.foot.r, l: f.foot.l }, stateOf(f), [0, 0, 0, 0, 0, 0, 0]);
    worst = Math.max(worst, z);
  });
  limitAnkles(M);
  return worst > .05 ? worst : 0;
}

// No leg moves faster than a person can move it. Where hip, knee or the turn of the knee round the leg would (a knee
// that changes its side while the leg is nearly straight,
// a foot that is pulled along and then let go), foot and knee are eased over a few hundredths of a second there, and
// only there.
export const CALM = { swing: [1600, 1950], whole: [1700, 2050], twist: [900, 1300], foot: .036, knee: .036 };

export function calmLegs(M) {
  const { F, C, rig, A, pose, fps } = M,
    n = F.length,
    K = { ...CALM, ...(M.move?.calm || {}) },
    ix = rig.idx,
    mask = { r: new Float32Array(n), l: new Float32Array(n) };
  if (M.move?.calm === false || n < 8) return 0;
  F.forEach((f, i) => {
    f.i = i;
    f.eased = { r: 0, l: 0 };
  });
  let any = 0;
  const deg = 1 / RAD;
  for (let pass = 0; pass < 3; pass++) {
    let hit = 0;
    const X = { r: [], l: [] };
    F.forEach(f => {
      P.solveBody(rig, A, stateOf(f), pose);
      const g = pose.g, hp = g[ix.pelvis];
      for (const s of HANDS) {
        P.placeLeg(rig, A, pose, s, f.foot[s], kneeOf(M, f, s), null, true);
        const H = g[ix['thigh_' + s]].p,
          N = g[ix['calf_' + s]].p,
          An = g[ix['foot_' + s]].p,
          x = v3.norm(v3.sub(An, H)),
          o = v3.sub(N, H),
          p = v3.norm(v3.sub(o, v3.mul(x, v3.dot(o, x))));
        X[s].push({
          H,
          rel: v3.sub(An, H),
          x,
          p,
          th: Q.rot(Q.inv(hp.q), v3.norm(o)),
          wh: Q.mul(
            Q.inv(hp.q),
            (d => {
              const k = v3.norm(v3.cross(p, x)), y = v3.norm(v3.sub(k, v3.mul(d, v3.dot(k, d))));
              return Q.basis(d, y, v3.cross(d, y));
            })(v3.norm(o))
          ),
          kn: Math.acos(clamp(v3.dot(v3.norm(o), v3.norm(v3.sub(An, N))), -1, 1))
        });
      }
    });
    for (const s of HANDS) {
      const Y = X[s], phi = new Float32Array(n), w = new Float32Array(n);
      for (let i = 1; i < n; i++) {
        const a = Y[i - 1],
          b = Y[i],
          c = v3.cross(a.x, b.x),
          l = v3.len(c),
          t = l > 1e-7 ? Q.rot(Q.axis(v3.mul(c, 1 / l), Math.atan2(l, v3.dot(a.x, b.x))), a.p) : a.p,
          d = Math.atan2(v3.dot(v3.cross(t, b.p), b.x), clamp(v3.dot(t, b.p), -1, 1));
        phi[i] = phi[i - 1] + d;
        const v = q => q * deg * fps, sw = Math.max(v(Math.acos(clamp(v3.dot(a.th, b.th), -1, 1))), v(Math.abs(b.kn - a.kn)));
        w[i] = Math.max(
          smooth(
            K.whole[0],
            K.whole[1],
            v(2 * Math.acos(clamp(Math.abs(a.wh[0] * b.wh[0] + a.wh[1] * b.wh[1] + a.wh[2] * b.wh[2] + a.wh[3] * b.wh[3]), 0, 1)))
          ),
          smooth(K.swing[0], K.swing[1], sw),
          smooth(K.twist[0], K.twist[1], v(Math.abs(d)))
        );
      }
      // a strike keeps its snap
      for (const [o0, o1] of K.off || []) F.forEach((f, i) => { if (f.t >= o0 && f.t <= o1) w[i] = 0; });
      if (!w.some(v => v > .02)) continue;
      hit = 1;
      const r = Math.round(fps * .07), m = new Float32Array(n);
      for (let i = 0; i < n; i++)
        for (let q = Math.max(0, i - r); q <= Math.min(n - 1, i + r); q++) m[i] = Math.max(m[i], w[q]);
      gauss(m, fps * .03);
      for (const [o0, o1] of K.off || [])
        F.forEach((f, i) => { m[i] *= 1 - smooth(o0 - .05, o0, f.t) * (1 - smooth(o1, o1 + .05, f.t)); });
      m[0] = m[n - 1] = 0;
      const ps = phi.slice(), R = new Float32Array(n * 3), QS = new Float32Array(n * 4);
      gauss(ps, fps * K.knee);
      let last = null;
      Y.forEach((y, i) => {
        let q = F[i].foot[s].q;
        if (last && q[0] * last[0] + q[1] * last[1] + q[2] * last[2] + q[3] * last[3] < 0) q = q.map(v => -v);
        last = q;
        for (let c = 0; c < 3; c++) R[i * 3 + c] = y.rel[c];
        for (let c = 0; c < 4; c++) QS[i * 4 + c] = q[c];
      });
      gauss(R, fps * K.foot, 3);
      gauss(QS, fps * K.foot, 4);
      F.forEach((f, i) => {
        if (!(m[i] > .001)) return;
        mask[s][i] = Math.max(mask[s][i], m[i]);
        (f.calm ||= { r: 0, l: 0 })[s] += (ps[i] - phi[i]) * m[i];
        // a foot that stands, stands
        const x = f.foot[s],
          up = Math.min(x.p[2] - f.floor, wallGap(M, x.p)) - A.leg[s].foot.p[2],
          u = m[i] * (C.nofloor ? 1 : clamp((up - .8) / 6, 0, 1));
        if (u <= 0) return;
        const p = v3.add(Y[i].H, [R[i * 3], R[i * 3 + 1], R[i * 3 + 2]]),
          q = Q.norm([QS[i * 4], QS[i * 4 + 1], QS[i * 4 + 2], QS[i * 4 + 3]]);
        f.foot[s] = { p: v3.lerp(x.p, p, u), q: Q.slerp(x.q, q, u) };
      });
    }
    if (!hit) break;
    any = pass + 1;
    limitAnkles(M, mask); // the shin has turned
  }
  if (any) F.forEach((f, i) => { f.eased = { r: mask.r[i], l: mask.l[i] }; });
  return any;
}

// The solved legs of an eased stretch, for the other rates: they run on a smooth curve through the finished legs, for
// the raw motion between two solved pictures still has the flip in it.
const poleOf = (M, f, s) => {
  P.placeLeg(M.rig, M.A, M.pose, s, f.foot[s], kneeOf(M, f, s), null, true);
  const g = M.pose.g,
    ix = M.rig.idx,
    H = g[ix['thigh_' + s]].p,
    x = v3.norm(v3.sub(g[ix['foot_' + s]].p, H)),
    o = v3.sub(g[ix['calf_' + s]].p, H);
  return { x, p: v3.norm(v3.sub(o, v3.mul(x, v3.dot(o, x)))) };
};

export function carryLegs(M, R, at) {
  if (!R.calm) return;
  if (!R.poles)
    R.poles = R.F.map(f => {
      P.solveBody(R.rig, R.A, stateOf(f), R.pose);
      return { r: poleOf(R, f, 'r').p, l: poleOf(R, f, 'l').p };
    });
  const c4 = (a, b, c, d, u) => b.map(
    (v, k) => v + .5 * u * (c[k] - a[k] + u * (2 * a[k] - 5 * v + 4 * c[k] - d[k] + u * (3 * (v - c[k]) + d[k] - a[k])))
  );
  M.F.forEach((f, n) => {
    const x = at[n],
      i = Math.min(R.N - 1, Math.floor(x + 1e-5)),
      u = Math.max(0, x - i) < 1e-4 ? 0 : x - i,
      k = [i - 1, i, i + 1, i + 2].map(q => clamp(q, 0, R.N - 1));
    if (!u) return;
    let body = false;
    for (const s of HANDS) {
      const e = R.F[k[1]].eased?.[s] || 0, m = e + ((R.F[k[2]].eased?.[s] || 0) - e) * u, w = smooth(0, .3, m);
      if (w < 1e-3) continue;
      const X = k.map(q => R.F[q].foot[s]);
      f.foot[s] = T.lerp(
        f.foot[s],
        { p: c4(X[0].p, X[1].p, X[2].p, X[3].p, u), q: Q.cubic(X[0].q, X[1].q, X[2].q, X[3].q, u) },
        w
      );
      if (!body) {
        P.solveBody(M.rig, M.A, stateOf(f), M.pose);
        body = true;
      }
      const now = poleOf(M, f, s),
        z = c4(R.poles[k[0]][s], R.poles[k[1]][s], R.poles[k[2]][s], R.poles[k[3]][s], u),
        t = v3.norm(v3.sub(z, v3.mul(now.x, v3.dot(z, now.x))));
      (f.calm ||= { r: 0, l: 0 })[s] += Math.atan2(v3.dot(v3.cross(now.p, t), now.x), v3.dot(now.p, t)) * w;
    }
  });
}
