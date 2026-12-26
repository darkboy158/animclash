// Contact response. The wrist pushes the cuff around like cloth: each ring near the hand shifts and widens just enough
// to stay clear.
import { v3, Q, T, clamp, lerp } from './math.js';
import { finishPose } from './rig.js';
import { poseFrame, gauss } from './bake.js';
import { torsoDist } from './performer.js';
import { KINDS } from './props.js';
const BINS = 48, CUFF = 4;

function cuffModel(rig, A, s) {
  // inner profile of the sleeve and the wrist skin that lives inside it
  const key = '_cuff_' + s;
  if (rig[key]) return rig[key];
  const h = rig.byName['hand_' + s], sl = rig.byName['sleeve_' + s], g = rig.hand[s].frame, skinV = [], heel = [], rings = [];
  // the heel of the hand and the thumb root reach into the cuff when the wrist folds
  for (let v = 0, seen = new Set(); v < h.P.length / 3; v++) {
    if (seen.has(h.PID[v])) continue;
    seen.add(h.PID[v]);
    const x = T.ipt(g, [h.P[v * 3], h.P[v * 3 + 1], h.P[v * 3 + 2]])[0];
    if (x < 1.5) {
      skinV.push(v);
      heel.push(x >= -4.2);
    }
  }
  for (let k = 0; k < CUFF; k++) {
    const b = rig.bind[A.arm[s].rings[k]], pts = [], w = [1.6, 2.4, 2.8, 2.8][k];
    for (let v = 0; v < sl.P.length; v += 3) {
      const p = T.ipt(b, [sl.P[v], sl.P[v + 1], sl.P[v + 2]]);
      if (Math.abs(p[0]) < w) pts.push([p[1], p[2]]);
    }
    let lo = [9, 9], hi = [-9, -9];
    for (const p of pts)
      for (let c = 0; c < 2; c++) {
        lo[c] = Math.min(lo[c], p[c]);
        hi[c] = Math.max(hi[c], p[c]);
      }
    const c = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2], R = new Float32Array(BINS).fill(99);
    for (const p of pts) {
      const a = Math.atan2(p[1] - c[1], p[0] - c[0]),
        i = Math.floor((a + Math.PI) / (2 * Math.PI) * BINS) % BINS,
        r = Math.hypot(p[0] - c[0], p[1] - c[1]);
      for (const j of [i, (i + 1) % BINS, (i + BINS - 1) % BINS]) R[j] = Math.min(R[j], r);
    }
    rings.push({ c, R, w });
  }
  return rig[key] = { skinV, heel, rings };
}

const rad = (m, x, y) => {
  const a = (Math.atan2(y, x) + Math.PI) / (2 * Math.PI) * BINS - .5, i = Math.floor(a), f = a - i;
  return lerp(m.R[(i + BINS) % BINS], m.R[(i + 1) % BINS], f);
};

function push(L, r, d, e, sc, to, o) {
  for (let it = 0; it < 70; it++) {
    let w = 0, wx = 0, wy = 0;
    for (const p of L) {
      const x = p[0] - d[0], y = p[1] - d[1], l = Math.hypot(x, y), q = l + p[2] - rad(r, x, y) * e;
      if (q > w) {
        w = q;
        wx = x / l;
        wy = y / l;
      }
    }
    if (w < .004) break;
    d[0] += wx * w * .55;
    d[1] += wy * w * .55;
    if (it > 12) e += w * .05;
  }
  to[o] = d[0] * sc[1];
  to[o + 1] = d[1] * sc[2];
  to[o + 2] = e - 1;
}

export function cuffs(M) {
  const { F, rig, A, pose, fps } = M, n = F.length, out = {}, keep = { r: [], l: [] };
  M.cuff = null;
  for (const s of ['r', 'l']) out[s] = CUFF && new Float32Array(n * CUFF * 3);
  for (let i = 0; i < n; i++) {
    poseFrame(M, i, pose);
    finishPose(rig, pose);
    const m = pose.mats;
    for (const s of ['r', 'l']) {
      const C = cuffModel(rig, A, s), H = rig.byName['hand_' + s], P = [];
      for (const v of C.skinV) {
        const p = [0, 0, 0], x = H.P[v * 3], y = H.P[v * 3 + 1], z = H.P[v * 3 + 2];
        for (let j = 0; j < 4; j++) {
          const w = H.BW[v * 4 + j];
          if (!w) continue;
          const o = H.BI[v * 4 + j] * 12;
          for (let c = 0; c < 3; c++)
            p[c] += w * (m[o + c * 4] * x + m[o + c * 4 + 1] * y + m[o + c * 4 + 2] * z + m[o + c * 4 + 3]);
        }
        P.push(p);
      }
      C.rings.forEach((r, k) => {
        const b = A.arm[s].rings[k], g = pose.g[b], sc = pose.scale[b] || [1, 1, 1], L = [];
        for (let n = 0; n < P.length; n++) {
          const q = T.ipt(g, P[n]);
          if (!(Math.abs(q[0]) < r.w && (!C.heel[n] || q[0] < .3))) continue;
          const x = q[1] / sc[1] - r.c[0], y = q[2] / sc[2] - r.c[1];
          // only what sits in the mouth of the cuff, not a palm folded far over it
          if (C.heel[n] && Math.hypot(x, y) > rad(r, x, y) + 3) continue;
          L.push([x, y, (C.heel[n] ? .34 : .16) + .05 * k]);
        }
        const o = (i * CUFF + k) * 3;
        keep[s][i * CUFF + k] = [L, sc];
        push(L, r, [0, 0], 1, sc, out[s], o);
      });
    }
  }
  // smoothing takes a little back where the hand moves fast: what is missing is given once more
  const near = {};
  for (const s of ['r', 'l']) {
    const a = near[s] = gauss(out[s], fps * .018, CUFF * 3, M.C.loop), R = cuffModel(rig, A, s).rings;
    for (let i = 0; i < n * CUFF; i++) {
      const [L, sc] = keep[s][i];
      push(L, R[i % CUFF], [a[i * 3] / sc[1], a[i * 3 + 1] / sc[2]], 1 + a[i * 3 + 2], sc, a, i * 3);
    }
  }
  M.cuff = {};
  for (const s of ['r', 'l']) {
    const a = near[s];
    M.cuff[s] = Array.from(
      { length: n },
      (_, i) => Array.from({ length: CUFF }, (_, k) => {
        const o = (i * CUFF + k) * 3;
        return [a[o], a[o + 1], a[o + 2]];
      })
    );
  }
}

// ---- joint limits: a wrist gives way softly near the end of its range instead of folding ----------
// degrees: [back, palm], [little-finger side, thumb side]; bend and side tilt share one elliptical range
const LIM = { flex: [58, 60], dev: [33, 23] };

function ellipse(fl, dv, on = 0, wide = 1) {
  // a wrist behind a gun on its target uses its whole range before it starts to give way
  const a = LIM.flex[fl > 0 ? 1 : 0] * wide,
    b = LIM.dev[dv > 0 ? 1 : 0] * wide,
    r = Math.hypot(fl / a, dv / b),
    k = .74 + .2 * on;
  if (r <= k) return [fl, dv];
  const n = k + (1 - k) * (1 - Math.exp(-(r - k) / (1 - k)));
  return [fl * n / r, dv * n / r];
}

export function limitWrists(M) {
  const { F, rig, pose } = M, D = 180 / Math.PI;
  let worst = 0;
  F.forEach((f, i) => {
    poseFrame(M, i, pose, true);
    for (const s of ['r', 'l']) {
      if ((f.glue?.[s]?.w || 0) > .5) continue;
      const a = pose.arm[s],
        w = a.wrist,
        aim = f.sight?.[s] || 0,
        [fl, dv] = ellipse(
          w[0] * D,
          w[1] * D,
          M.C.onTarget ? M.C.onTarget(s, M.C.loop ? ((f.t % M.C.loop) + M.C.loop) % M.C.loop : f.t) : 0,
          1 + .2 * aim
        ).map(x => x / D),
        over = Math.hypot(w[0] - fl, w[1] - dv);
      (f.strain ||= {})[s] = over * D;
      if (over < 1e-3) continue;
      worst = Math.max(worst, over);
      const h = rig.hand[s],
        ax = h.foreAxis,
        sd = s === 'r' ? 1 : -1,
        az = Math.atan2(ax[1], ax[0]) + fl * sd,
        el = Math.atan2(ax[2], Math.hypot(ax[0], ax[1])) - dv,
        g = f.hand[s],
        fw = Q.rot(Q.inv(g.q), v3.norm(v3.sub(a.W, a.E))),
        t = [Math.cos(el) * Math.cos(az), Math.cos(el) * Math.sin(az), Math.sin(el)],
        back = Q.between(t, fw),
        q = Q.norm(Q.mul(g.q, aim ? Q.slerp(Q.id(), back, 1 - aim) : back));
      let W = T.pt(g, h.wrist);
      // a gun on its target keeps its line: not the hand turns, the forearm comes round behind it
      if (aim) W = v3.add(W, v3.mul(v3.sub(v3.add(a.E, v3.mul(Q.rot(g.q, t), v3.dist(a.W, a.E))), a.W), aim));
      let p = v3.sub(W, Q.rot(q, h.wrist));
      if (aim && f.asked) {
        // but it stays in the picture: a hand's breadth, no more
        const o = v3.sub(p, f.asked[s]), l = v3.len(o), l0 = v3.len(v3.sub(g.p, f.asked[s])), most = Math.max(4, l0);
        if (l > most) p = v3.mad(f.asked[s], o, most / l);
      }
      f.hand[s] = { p, q };
    }
  });
  return worst * D;
}

// ---- body avoidance: hands, forearms and whatever the hands hold steer around torso, hips and legs -------
const PALM = [[-3, 0, 0, 4.3], [3, -1.5, .5, 4.6], [2, -1, -3.5, 4]];

const cap = (p, a, b, ra, rb) => {
  const d = v3.sub(b, a), u = clamp(v3.dot(v3.sub(p, a), d) / v3.dot(d, d), 0, 1);
  return v3.dist(p, v3.mad(a, d, u)) - lerp(ra, rb, u);
};

export function legSense(rig, pose) {
  const g = pose.g, ix = rig.idx, L = ['r', 'l'].map(s => [g[ix['thigh_' + s]].p, g[ix['calf_' + s]].p, g[ix['foot_' + s]].p]);
  return p => {
    let d = 99;
    for (const [a, b, q] of L) d = Math.min(d, cap(p, a, b, 11.8, 10.2), cap(p, b, q, 10.6, 9.4));
    return d;
  };
}

export function bodySense(M, pose) {
  const { rig } = M,
    ix = rig.idx,
    g = pose.g,
    tb = n => T.mul(rig.bind[ix[n]], T.inv(g[ix[n]])),
    C = tb('spine_04'),
    H = tb('pelvis'),
    L = ['r', 'l'].map(s => [g[ix['thigh_' + s]].p, g[ix['calf_' + s]].p, g[ix['foot_' + s]].p]);
  return p => {
    let d = 99;
    const c = T.pt(C, p);
    if (c[2] > 100) d = torsoDist(rig, ...c);
    const h = T.pt(H, p),
      z = Math.max(86 - h[2], h[2] - 104, 0),
      dx = h[0] - .8,
      rx = 13.2,
      k = Math.pow(Math.pow(Math.abs(dx) / rx, 2.4) + Math.pow(Math.abs(h[1]) / 20.6, 2.4), 1 / 2.4),
      r = Math.hypot(dx, h[1]),
      e = k < 1e-3 ? -rx : r * (1 - 1 / k);
    d = Math.min(d, z ? (e > 0 ? Math.hypot(e, z) : Math.max(e, z)) : e);
    for (const [a, b, q] of L) d = Math.min(d, cap(p, a, b, 11.8, 10.2), cap(p, b, q, 10.6, 9.4));
    return d;
  };
}

export function avoidBody(M, margin = .9) {
  const { F, C, rig, fps, pose, lib } = M, n = F.length, off = { r: new Float32Array(n * 3), l: new Float32Array(n * 3) };
  let any = 0;
  const held = (s, t) => {
    const o = [];
    for (const pr of Object.values(C.props)) {
      let k = 0;
      while (k < pr.keys.length - 1 && pr.keys[k + 1].t <= t) k++;
      if (pr.keys[k].at === s && KINDS[pr.kind]?.points) o.push(pr.kind);
    }
    return o;
  };
  F.forEach((f, i) => {
    poseFrame(M, i, pose, true);
    // fists and guns stay off the ground too
    const body = bodySense(M, pose),
      fl = C.nofloor || f.floor > 30 ? null : f.floor,
      sense = fl === null ? body : p => Math.min(body(p), p[2] - fl);
    for (const s of ['r', 'l']) {
      if ((f.pin?.[s] || 0) > .5) continue;
      const sd = s === 'r' ? 1 : -1,
        g = f.hand[s],
        a = pose.arm[s],
        P = PALM.map(q => [T.pt(g, [q[0], q[1] * sd, q[2]]), q[3], 1]);
      for (const k of held(s, f.t)) {
        const h = lib.hold[k][s], H = T.mul(g, { p: h.p, q: h.q || Q.euler(...h.e) });
        for (const q of KINDS[k].points) P.push([T.pt(H, q), q[3], 1]);
      }
      for (const u of [.3, .5, .7, .88]) P.push([v3.lerp(a.E, a.W, u), 5.2, u]);
      let o = [0, 0, 0];
      for (let it = 0; it < 14; it++) {
        let w = 0, wp = null, wk = 1;
        for (const [p, r, k] of P) {
          const v = r + margin - sense(v3.mad(p, o, k));
          if (v > w) {
            w = v;
            wp = v3.mad(p, o, k);
            wk = k;
          }
        }
        if (w < .05) break;
        const e = .4,
          g0 = [0, 1, 2].map(c => {
            const a = wp.slice(), b = wp.slice();
            a[c] += e;
            b[c] -= e;
            return sense(a) - sense(b);
          }),
          l = v3.len(g0) || 1;
        o = v3.mad(o, g0, w * .8 / wk / l);
      }
      const l = v3.len(o);
      if (l > 28) o = v3.mul(o, 28 / l);
      if (l > .06) any = Math.max(any, l);
      for (let c = 0; c < 3; c++) off[s][i * 3 + c] = o[c];
    }
  });
  if (!any) return 0;
  for (const s of ['r', 'l']) {
    const o = off[s], r = Math.round(fps * .045), e = new Float32Array(o.length);
    for (let i = 0; i < n; i++) {
      let b = -1, bi = i;
      for (let q = Math.max(0, i - r); q <= Math.min(n - 1, i + r); q++) {
        const l = o[q * 3] ** 2 + o[q * 3 + 1] ** 2 + o[q * 3 + 2] ** 2;
        if (l > b) {
          b = l;
          bi = q;
        }
      }
      for (let c = 0; c < 3; c++) e[i * 3 + c] = o[bi * 3 + c];
    }
    gauss(e, fps * .03, 3, C.loop);
    F.forEach((f, i) => {
      const w = 1 - (f.pin?.[s] || 0);
      f.hand[s] = { p: v3.add(f.hand[s].p, [e[i * 3] * w, e[i * 3 + 1] * w, e[i * 3 + 2] * w]), q: f.hand[s].q };
    });
  }
  return any;
}

// two hands, two guns: neither touches the other unless the move pins them together. Both give way by half, eased in
// and out
export function keepApart(M, margin = .9) {
  const { F, C, fps, lib } = M, n = F.length, o = new Float32Array(n * 3);
  let any = 0;
  const held = (s, t) => {
    for (const pr of Object.values(C.props)) {
      let k = 0;
      while (k < pr.keys.length - 1 && pr.keys[k + 1].t <= t) k++;
      if (pr.keys[k].at === s && !pr.part && KINDS[pr.kind]?.points) return pr.kind;
    }
    return null;
  };
  F.forEach((f, i) => {
    if ((f.pin?.r || 0) > .3 || (f.pin?.l || 0) > .3 || (f.glue?.r?.w || 0) > .3 || (f.glue?.l?.w || 0) > .3) return;
    const S = {};
    for (const s of ['r', 'l']) {
      const g = f.hand[s], sd = s === 'r' ? 1 : -1, L = PALM.map(q => [T.pt(g, [q[0], q[1] * sd, q[2]]), q[3]]), k = held(s, f.t);
      if (k) {
        const h = lib.hold[k][s], H = T.mul(g, { p: h.p, q: h.q || Q.euler(...h.e) }), P = KINDS[k].points;
        for (const q of P) L.push([T.pt(H, q), q[3]]);
        for (const u of [.33, .66]) L.push([T.pt(H, [0, 1, 2].map(c => lerp(P[0][c], P[1][c], u))), 2.5]);
      }
      S[s] = L;
    }
    const right = Q.rot(f.V.q, [0, 1, 0]);
    let d = [0, 0, 0];
    for (let it = 0; it < 12; it++) {
      let w = 0, dir = null;
      for (const [a, ra] of S.r)
        for (const [b, rb] of S.l) {
          const e = v3.sub(v3.add(a, d), b), l = v3.len(e), v = ra + rb + margin - l;
          if (v > w) {
            w = v;
            dir = v3.norm(v3.add(v3.mul(e, .5 / (l || 1)), v3.mul(right, .8)));
          }
        }
      if (w < .05) break;
      d = v3.mad(d, dir, w * .85);
    }
    const l = v3.len(d);
    if (l > .05) any = Math.max(any, l);
    for (let c = 0; c < 3; c++) o[i * 3 + c] = d[c];
  });
  if (!any) return 0;
  const r = Math.round(fps * .05), e = new Float32Array(o.length);
  for (let i = 0; i < n; i++) {
    let b = -1, bi = i;
    for (let q = Math.max(0, i - r); q <= Math.min(n - 1, i + r); q++) {
      const l = o[q * 3] ** 2 + o[q * 3 + 1] ** 2 + o[q * 3 + 2] ** 2;
      if (l > b) {
        b = l;
        bi = q;
      }
    }
    for (let c = 0; c < 3; c++) e[i * 3 + c] = o[bi * 3 + c];
  }
  gauss(e, fps * .035, 3, C.loop);
  F.forEach((f, i) => {
    const x = [e[i * 3] / 2, e[i * 3 + 1] / 2, e[i * 3 + 2] / 2];
    f.hand.r = { p: v3.add(f.hand.r.p, x), q: f.hand.r.q };
    f.hand.l = { p: v3.sub(f.hand.l.p, x), q: f.hand.l.q };
  });
  return any;
}

export function clearance(M) { return M; }
