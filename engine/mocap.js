// Captured performances under a move: body, legs, travel, head and, when asked, the arms. Weights crossfade in time.
// Two kinds of clip. Old ones run on the spot at a constant speed ("travel"). Captures with a root path ("rm") carry
// their real travel, turns, falls and head.
import { v3, Q, T, RAD, clamp, smooth } from './math.js';

// speed ramps, as an editor would cut them: ramp = [[time, speed, ground speed], ...], eased between the keys. "start"
// is the clip time at t0 (or at "at")
const seg = (r, t) => {
  let i = 0;
  while (i < r.length - 1 && r[i + 1][0] <= t) i++;
  const a = r[i], b = r[i + 1];
  return b && t > a[0] ? [a, b, (t - a[0]) / (b[0] - a[0])] : [a, a, 0];
};

const run = (r, t) => {
  if (t <= r[0][0]) return (t - r[0][0]) * r[0][1];
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[i + 1];
    if (!b || t <= b[0]) {
      const d = b ? b[0] - a[0] : 0, x = t - a[0], u = d ? x / d : 0;
      return s + a[1] * x + (b ? (b[1] - a[1]) * d * (u * u * u - u * u * u * u / 2) : 0);
    }
    s += (a[1] + b[1]) / 2 * (b[0] - a[0]);
  }
  return s;
};

const clipTime = (b, t) => b.ramp ? b.start + run(b.ramp, t) - run(b.ramp, b.at ?? b.t0) : b.start + (t - b.t0) * b.rate;

const goAt = (b, t) => {
  if (!b.ramp || b.ramp[0][2] == null) return b.go ?? 1;
  const [a, c, u] = seg(b.ramp, t), s = u * u * (3 - 2 * u);
  return (a[2] + (c[2] - a[2]) * s) / Math.max(.02, a[1] + (c[1] - a[1]) * s);
};

export function clipSample(b, t) {
  const n = b.clip.frames.length, L = n - 1;
  let x = clipTime(b, t) * b.clip.fps;
  x = b.loop ? ((x % L) + L) % L : clamp(x, 0, L - .001);
  return [Math.floor(x), x - Math.floor(x)];
}

export function clipWeight(b, t) {
  const fi = b.fadeIn ?? b.fade, fo = b.fadeOut ?? b.fade;
  return b.w * smooth(b.t0 - fi / 2, b.t0 + fi / 2, t + (b.t0 <= 0 ? 1e3 : 0)) * (1 - smooth(b.t1 - fo / 2, b.t1 + fo / 2, t));
}

// a sample between captured frames: smooth in place and in turning, so a clip played slowly does not move in straight
// pieces
const nb = (b, n, i) => {
  const L = n - 1;
  return b.loop
    ? [((i - 1) % L + L) % L, i % L, (i + 1) % L, (i + 2) % L]
    : [i > 0 ? i - 1 : -1, Math.min(i, L), Math.min(i + 1, L), i + 2 <= L ? i + 2 : -1];
};

const cq = (a, k, u, g = x => x) =>
  Q.cubic(k[0] < 0 ? null : g(a[k[0]]), g(a[k[1]]), g(a[k[2]]), k[3] < 0 ? null : g(a[k[3]]), u);

const cv = (a, k, u, g = x => x) => {
  const b = g(a[k[1]]),
    c = g(a[k[2]]),
    z = k[0] < 0 ? v3.sub(v3.mul(b, 2), c) : g(a[k[0]]),
    d = k[3] < 0 ? v3.sub(v3.mul(c, 2), b) : g(a[k[3]]);
  return [cat(z[0], b[0], c[0], d[0], u), cat(z[1], b[1], c[1], d[1], u), cat(z[2], b[2], c[2], d[2], u)];
};

const cat = (p0, p1, p2, p3, u) => p1 + .5 * u * (p2 - p0 + u * (2 * p0 - 5 * p1 + 4 * p2 - p3 + u * (3 * (p1 - p2) + p3 - p0)));
const FK = (rig, c, arms) => c.frames.map(f => {
  const g = new Array(rig.n);
  for (let k = 0; k < rig.n; k++) {
    const p = rig.parent[k], j = c.map[k];
    g[k] = p < 0
      ? { p: [0, 0, 0], q: rig.bind[k].q }
      : T.mul(
        g[p],
        j >= 0 && (arms || !/^(clavicle|upperarm|lowerarm|hand)/.test(rig.bones[k]))
          ? { p: f[j].slice(0, 3), q: Q.norm(f[j].slice(3)) }
          : rig.local[k]
      );
  }
  return g;
});

const blurQ = (a, r, loop) => {
  if (r < .3) return a;
  const n = a.length, R = Math.ceil(r * 2.5), at = k => a[loop ? ((k % (n - 1)) + n - 1) % (n - 1) : clamp(k, 0, n - 1)];
  return a.map((q, i) => {
    let s = [0, 0, 0], W = 0;
    const inv = Q.inv(q);
    for (let k = -R; k <= R; k++) {
      const w = Math.exp(-k * k / (2 * r * r));
      W += w;
      let d = Q.mul(inv, at(i + k));
      if (d[3] < 0) d = d.map(x => -x);
      s = v3.mad(s, Q.log(d), w);
    }
    return Q.norm(Q.mul(q, Q.exp(v3.mul(s, 1 / W))));
  });
};

const blurV = (a, r, loop) => {
  if (r < .3) return a;
  const n = a.length, R = Math.ceil(r * 2.5), at = k => a[loop ? ((k % (n - 1)) + n - 1) % (n - 1) : clamp(k, 0, n - 1)];
  return a.map((_, i) => {
    let s = [0, 0, 0], W = 0;
    for (let k = -R; k <= R; k++) {
      const w = Math.exp(-k * k / (2 * r * r));
      W += w;
      s = v3.mad(s, at(i + k), w);
    }
    return v3.mul(s, 1 / W);
  });
};

export function prepClips(rig, A, C) {
  const hd = rig.idx.head;
  for (const b of C.clips) {
    const c = b.clip;
    if (!c.map) {
      c.map = new Int16Array(rig.n).fill(-1);
      c.bones.forEach((n, i) => { if (rig.idx[n] !== undefined) c.map[rig.idx[n]] = i; });
    }
    c.gl ||= FK(rig, c, false);
    b.gl = c.gl;
    b.speed = Math.hypot(...c.speed) * b.rate;
    if (b.rm) {
      const hq = c.hq ||= c.gl.map(g => Q.norm(Q.mul(g[hd].q, Q.inv(rig.bind[hd].q))));
      for (let i = 1; i < hq.length; i++) if (hq[i].reduce((s, x, k) => s + x * hq[i - 1][k], 0) < 0) hq[i] = hq[i].map(x => -x);
      b.H = blurV(c.gl.map((g, i) => v3.sub(v3.add(g[hd].p, Q.rot(hq[i], rig.eye)), A.eye)), (b.softP ?? .012) * c.fps, b.loop);
      // a runner looks at the ground ahead; the player looks straight on
      {
        const pit = hq.map(q => Math.asin(clamp(Q.rot(q, [1, 0, 0])[2], -1, 1)) / RAD),
          lv = b.level ?? (b.loop ? -pit.reduce((x, y) => x + y, 0) / pit.length : 14);
        const ya = b.loop
            ? Math.atan2(hq.reduce((x, q) => x + Q.rot(q, [1, 0, 0])[1], 0), hq.reduce((x, q) => x + Q.rot(q, [1, 0, 0])[0], 0))
              / RAD
            : 0,
          yq = Q.euler(0, -ya, 0);
        b.HQ = blurQ(hq.map(q => Q.mul(yq, Q.mul(q, Q.euler(lv, 0, 0)))), (b.soft ?? .035) * c.fps, b.loop);
      }
      if (!c.arm) {
        const g = FK(rig, c, true);
        c.arm = {};
        for (const s of ['r', 'l']) {
          const ix = rig.idx, inv = T.inv(rig.hand[s].boneFromGrip);
          c.arm[s] = g.map(f => {
            const S = f[ix['upperarm_' + s]].p, E = f[ix['lowerarm_' + s]].p, W = f[ix['hand_' + s]].p, x = v3.norm(v3.sub(W, S)),
              d = v3.sub(E, S);
            return { p: T.mul(f[ix['hand_' + s]], inv), el: v3.norm(v3.sub(d, v3.mul(x, v3.dot(d, x)))) };
          });
        }
      }
    } else {
      const H = b.gl.map(g => g[hd].p),
        m = b.loop
          ? [0, 1, 2].map(k => H.reduce((a, x) => a + x[k], 0) / H.length)
          : (b.ref ? H[Math.round(b.ref * c.fps)] : H[0]);
      b.H = H.map(x => v3.sub(x, m));
    }
  }
  const at = (b, a, k) => {
    const n = a.length, L = n - 1;
    return a[b.loop ? ((k % L) + L) % L : clamp(k, 0, L)];
  };
  C.bob = t => {
    let o = [0, 0, 0];
    for (const b of C.clips) {
      const w = clipWeight(b, t);
      if (w < 1e-3) continue;
      const [i, u] = clipSample(b, t);
      o = v3.add(
        o,
        [0, 1, 2].map(
          c => cat(at(b, b.H, i - 1)[c], at(b, b.H, i)[c], at(b, b.H, i + 1)[c], at(b, b.H, i + 2)[c], u) * b.head[c] * w
        )
      );
    }
    return o;
  };
  const RM = C.clips.filter(b => b.rm);
  C.mocap = RM.length > 0;
  // how the head turns: a share goes into the line of sight that the hands follow, the rest only into the camera
  C.headTurn = t => {
    let look = Q.id(), cam = Q.id();
    if (!RM.length) return { look, cam };
    let W = 0;
    for (const b of RM) {
      const w = clipWeight(b, t);
      if (w < 1e-3) continue;
      const [i, u] = clipSample(b, t), q = cq(b.HQ, nb(b, b.HQ.length, i), u);
      W += w;
      const m = w / Math.max(W, 1);
      look = Q.slerp(look, Q.slerp(Q.id(), q, b.look), m);
      cam = Q.slerp(cam, b.camera >= .999 ? q : Q.slerp(Q.id(), q, b.camera), m);
    }
    return { look, cam };
  };
  // how far the captured arms are from their own middle: this drives the framed guns, so a run looks like a run
  for (const b of RM)
    for (const s of ['r', 'l']) {
      const c = b.clip;
      c.mid ||= {};
      if (c.mid[s]) continue;
      const n = c.arm[s].length;
      let m = [0, 0, 0];
      c.arm[s].forEach((a, i) => { m = v3.mad(m, v3.sub(a.p.p, b.H[i]), 1 / n); });
      let q = c.arm[s][0].p.q;
      for (let k = 0; k < 4; k++) {
        let e = [0, 0, 0];
        const inv = Q.inv(q);
        for (const a of c.arm[s]) e = v3.mad(e, Q.log(Q.mul(a.p.q, inv)), 1 / n);
        q = Q.mul(Q.exp(e), q);
      }
      c.mid[s] = { p: m, q };
    }
  // which way the captured chest faces, against the way the player looks: aiming arms take this turn back (a shooter
  // squares up)
  for (const b of RM) {
    const c = b.clip, k = rig.idx.spine_05;
    c.trunk ||= blurQ(c.gl.map(g => Q.norm(Q.mul(g[k].q, Q.inv(rig.bind[k].q)))), .03 * c.fps, b.loop);
  }
  C.trunk = t => {
    let o = Q.id(), W = 0;
    for (const b of RM) {
      const w = clipWeight(b, t);
      if (w < 1e-3) continue;
      const [i, u] = clipSample(b, t);
      W += w;
      o = Q.slerp(o, cq(b.clip.trunk, nb(b, b.clip.trunk.length, i), u), w / Math.max(W, 1));
    }
    return o;
  };
  C.swing = (s, t) => {
    let p = [0, 0, 0], r = [0, 0, 0];
    for (const b of RM) {
      const w = clipWeight(b, t) * (b.arms ?? 1);
      if (w < 1e-3) continue;
      const [i, u] = clipSample(b, t),
        k4 = nb(b, b.H.length, i),
        m = b.clip.mid[s],
        x = v3.sub(v3.sub(cv(b.clip.arm[s], k4, u, a => a.p.p), cv(b.H, k4, u)), m.p),
        e = Q.log(Q.mul(cq(b.clip.arm[s], k4, u, a => a.p.q), Q.inv(m.q)));
      // turned over with the whole body: no swing any more, and no flip at half a turn
      const far = 1 - smooth(1.5, 2.7, v3.len(e));
      const sd = s === 'r' ? 1 : -1;
      if (x[1] * sd < 0) { x[1] *= .22; } // never across the other gun
      for (let k = 0; k < 3; k++) {
        p[k] += w * [20, 12, 20][k] * Math.tanh(x[k] / [20, 12, 20][k]);
        r[k] += w * far * .45 * Math.tanh(e[k] / .45);
      }
    }
    return { p, r };
  };
  // hands of the capture, relative to its eye
  C.clipHand = (s, t) => {
    let x = null, W = 0, el = [0, 0, 0];
    for (const b of RM) {
      const w = clipWeight(b, t);
      if (w < 1e-3) continue;
      const [i, u] = clipSample(b, t),
        k4 = nb(b, b.H.length, i),
        e = v3.add(A.eye, cv(b.H, k4, u)),
        y = { p: v3.sub(cv(b.clip.arm[s], k4, u, a => a.p.p), e), q: cq(b.clip.arm[s], k4, u, a => a.p.q) };
      W += w;
      x = x ? T.lerp(x, y, w / W) : y;
      el = v3.mad(el, cv(b.clip.arm[s], k4, u, a => a.el), w);
    }
    return x ? { ...x, el } : { p: [30, s === 'r' ? 18 : -18, -40], q: Q.id(), el: [0, 0, -1] };
  };
  // the travel path: steps of every clip, weighted and laid end to end
  if (!RM.length) {
    C.path = null;
    return;
  }
  const h = 1 / 240,
    n = Math.ceil(C.len / h) + 2,
    X = [{ p: [0, 0, 0], y: 0 }],
    rootOf = (b, x) => {
      const r = b.clip.root, L = r.length - 1;
      x = clamp(x, 0, L);
      const i = Math.min(L - 1, Math.floor(x)), u = x - i, g = k => r[clamp(k, 0, L)];
      return [0, 1, 2, 3].map(c => cat(g(i - 1)[c], g(i)[c], g(i + 1)[c], g(i + 2)[c], u));
    };
  const step = (a, c) => {
    const w = -a[3] * RAD, dx = c[0] - a[0], dy = c[1] - a[1];
    return [dx * Math.cos(w) - dy * Math.sin(w), dx * Math.sin(w) + dy * Math.cos(w), 0, c[3] - a[3]];
  };
  const inc = (b, t) => {
    const L = b.clip.frames.length - 1, x0 = clipTime(b, t) * b.clip.fps, x1 = clipTime(b, t + h) * b.clip.fps;
    if (!b.loop) return step(rootOf(b, x0), rootOf(b, x1));
    const m = x => ((x % L) + L) % L, a = m(x0), c = m(x1);
    if (c >= a) return step(rootOf(b, a), rootOf(b, c));
    const p = step(rootOf(b, a), rootOf(b, L)), q = step(rootOf(b, 0), rootOf(b, c));
    return p.map((v, k) => v + q[k]);
  };
  const zAt = t => {
    let z = 0;
    for (const b of RM) {
      const w = clipWeight(b, t);
      if (w < 1e-3) continue;
      const [i, u] = clipSample(b, t), r = b.clip.root;
      z += w * (b.rz ?? 1) * (cv(r, nb(b, r.length, i), u)[2] - (b.z0 || 0));
    }
    return z;
  };
  for (let k = 0; k < n; k++) {
    const t = k * h;
    let d = [0, 0, 0, 0], W = 0;
    for (const b of RM) {
      const w = clipWeight(b, t + h / 2);
      if (w < 1e-3) continue;
      W += w;
      const s = inc(b, t), g = goAt(b, t + h / 2);
      d[0] += s[0] * w * g;
      d[1] += s[1] * w * g;
      d[3] += s[3] * w * (b.turn ?? 1);
    }
    const m = 1 / Math.max(1, W), P = X[k], a = P.y * RAD, dx = d[0] * m, dy = d[1] * m;
    X.push({
      p: [P.p[0] + dx * Math.cos(a) - dy * Math.sin(a), P.p[1] + dx * Math.sin(a) + dy * Math.cos(a), 0],
      y: P.y + d[3] * m
    });
  }
  for (let k = 0; k < X.length; k++) X[k].p[2] = zAt(Math.min(k * h, C.len));
  const raw = t => {
    const x = clamp(t / h, 0, X.length - 1.001),
      i = Math.floor(x),
      u = x - i,
      g = k => X[clamp(k, 0, X.length - 1)],
      P = [0, 1, 2].map(c => cat(g(i - 1).p[c], g(i).p[c], g(i + 1).p[c], g(i + 2).p[c], u));
    return { p: P, q: Q.euler(0, cat(g(i - 1).y, g(i).y, g(i + 1).y, g(i + 2).y, u), 0) };
  };
  if (!C.loop) {
    C.path = t => raw(clamp(t, 0, C.len));
    return;
  }
  const end = raw(C.loop), back = T.inv(end);
  C.path = t => {
    let k = Math.floor(t / C.loop), P = raw(t - k * C.loop);
    for (; k > 0; k--) P = T.mul(end, P);
    for (; k < 0; k++) P = T.mul(back, P);
    return P;
  };
}

export function mocapLayer(rig, A, C, F) {
  // blends clips over the standing pose; the feet become IK targets so they stay planted
  const N = rig.n;
  F.forEach(f => {
    let base = null, W = 0, rm = 0;
    for (const b of C.clips) {
      const w = clipWeight(b, f.t);
      if (w < 1e-3) continue;
      const [i, u] = clipSample(b, f.t), G = b.gl, k4 = nb(b, G.length, i), g = new Array(N);
      for (let k = 0; k < N; k++) g[k] = { p: cv(G, k4, u, x => x[k].p), q: cq(G, k4, u, x => x[k].q) };
      W += w;
      if (b.rm) rm += w;
      const m = w / W;
      base = base ? base.map((x, k) => T.lerp(x, g[k], m)) : g;
    }
    if (!base) return;
    W = Math.min(1, W);
    rm = Math.min(1, rm);
    f.base = W > .999 ? base : base.map((x, k) => T.lerp(rig.bind[k], x, W));
    // the knee points where the performer's own knee pointed
    for (const s of ['r', 'l']) {
      const k = rig.idx['foot_' + s],
        fa = C.footAdd[s].t.length ? C.footAdd[s].at(f.t) : null,
        x = fa ? { p: v3.add(base[k].p, fa.slice(0, 3)), q: Q.mul(Q.euler(fa[3], fa[4], fa[5]), base[k].q) } : base[k],
        w = T.mul(f.R, x);
      f.foot[s] = T.lerp(f.foot[s], w, W);
      f.toe = f.toe || {};
      const b = rig.idx['ball_' + s], still = T.mul(T.inv(rig.bind[k]), rig.bind[b]);
      f.toe[s] = base[b] ? T.lerp(still, T.mul(T.inv(base[k]), base[b]), W) : null; // the toes fade with their clip
      if (rm > .01) {
        const H = f.base[rig.idx['thigh_' + s]],
          K = f.base[rig.idx['calf_' + s]].p,
          An = f.base[k].p,
          d = v3.norm(v3.sub(An, H.p)),
          e = v3.sub(K, H.p),
          p = v3.sub(e, v3.mul(d, v3.dot(e, d))),
          l = v3.len(p),
          th = Q.rot(Q.mul(H.q, Q.inv(rig.bind[rig.idx['thigh_' + s]].q)), [1, 0, 0]),
          t = v3.norm(v3.sub(th, v3.mul(d, v3.dot(th, d)))),
          m = l > .01 ? v3.norm(v3.lerp(t, v3.mul(p, 1 / l), smooth(3, 10, l))) : t;
        (f.knee ||= {})[s] = {
          d: Q.rot(f.R.q, m),
          w: rm,
          c: Q.mul(f.R.q, Q.mul(f.base[rig.idx['calf_' + s]].q, Q.inv(rig.bind[rig.idx['calf_' + s]].q)))
        };
      }
    }
  });
}
