// Move -> motion. Keys and beats become a physical performance:
// 1 evaluate keys in their own spaces 2 add mass, inertia, recoil, breath 3 choose elbows over the whole move
// 4 keep every part clear of the others 5 pose the skeleton, cloth rings and props
import { v3, Q, T, RAD, DEG, clamp, lerp, smooth, minjerk, noise1, rng } from './math.js';
import { Curve, RotCurve, find, herm } from './tracks.js';
import * as P from './performer.js';
import { newPose, finishPose } from './rig.js';
import { clipSample, clipWeight, prepClips, mocapLayer } from './mocap.js';
export { clipSample, clipWeight };
import { rest, restArms } from './ground.js';
import { cuffs, limitWrists, avoidBody, keepApart, legSense } from './clearance.js';
import { legRoom, kneeOf, limitAnkles, soles, calmLegs, carryLegs } from './legs.js';
import { KINDS } from './props.js';
export const HANDS = ['r', 'l'];
export const PHYS = {
  posF: 8.4, posZ: .64, rotF: 9.2, rotZ: .57, inertia: .4, turnLag: .42, breath: 1, tremor: 1, recoil: 1, overlap: 1, body: 1,
  camera: 1, handheld: 1, cloth: 1
};
// What a shot does, per weapon. Centimetres and degrees at power 1. The wrist takes the blow first (fast), the arm and
// shoulder give way after it (slow), the head last.
// back, up, side: the gun; whip, twist: muzzle up, roll; cam: pitch, yaw, roll of the head; dip: head pushed back;
// chest: shoulders; fov: lens punch; shake: rattle
export const RECOIL = {
  pistol: {
    after: .0167, back: 3.4, up: 1.5, side: .4, whip: 15, twist: 3.6, cam: [1.15, .3, .6], dip: .6, chest: [1.2, 1.9, .5],
    fov: 1.5, shake: .34
  }
};
const E = e => Q.euler(e?.[0] || 0, e?.[1] || 0, e?.[2] || 0), z3 = [0, 0, 0];
const up = s => s === 'r' ? 'R' : 'L', other = s => s === 'r' ? 'l' : 'r';

class Spring {
  // semi-implicit second order system with exact-ish substeps
  constructor(f, z, dim = 3) {
    this.w = 2 * Math.PI * f;
    this.z = z;
    this.x = new Array(dim).fill(0);
    this.v = new Array(dim).fill(0);
  }

  step(dt, y, a) {
    const w = this.w, k = w * w, c = 2 * this.z * w;
    for (let i = 0; i < this.x.length; i++) {
      const f = k * ((y ? y[i] : 0) - this.x[i]) - c * this.v[i] + (a ? a[i] : 0);
      this.v[i] += f * dt;
      this.x[i] += this.v[i] * dt;
    }
    return this.x;
  }

  kick(peak) {
    const z = Math.min(this.z, .999), s = Math.sqrt(1 - z * z), g = Math.exp(-z / s * Math.atan2(s, z));
    for (let i = 0; i < this.x.length; i++) this.v[i] += (peak[i] || 0) * this.w / g;
  }
}

export const STANCE = { footR: { p: [-14, 17, 0], e: [0, 24, 0] }, footL: { p: [16, -14, 0], e: [0, -8, 0] } };

export function compile(move, lib) {
  const tk = move.tracks || {},
    L = move.loop ? move.length : 0,
    rep = a => L ? [-2, -1, 0, 1, 2].flatMap(n => a.filter(k => k.t < L - 1e-6).map(k => ({ ...k, t: k.t + n * L }))) : a,
    get = n => rep((tk[n] || []).slice().sort((a, b) => a.t - b.t)),
    C = { move, len: move.length, get, loop: L };
  C.phys = { ...PHYS, ...(move.physics || {}) };
  C.root = new Curve(get('root'), k => k.p || z3, 3);
  C.rootYaw = new Curve(get('root'), k => [k.yaw || 0], 1);
  // the whole performer turned about the feet: running on a wall, flying flat
  C.tilt = new Curve(get('tilt'), k => [...(k.p || z3), k.pitch || 0, k.yaw || 0, k.roll || 0], 6);
  C.aim = new Curve(get('aim'), k => k.e, 3);
  C.eye = new Curve(get('eye'), k => k.p, 3);
  C.chest = new Curve(get('chest'), k => k.e, 3);
  // where the captured chest ends up against the line of sight, whatever the clip did to it: pitch up, yaw right, roll
  C.torso = new Curve(get('torso'), k => [k.pitch || 0, k.yaw || 0, k.roll || 0, k.w ?? 1], 4);
  C.hips = new Curve(get('hips'), k => k.e, 3);
  // the head lifted or turned on the neck: somebody in a dive looks at the floor, the player looks at the target, and the
  // body hangs behind the lens accordingly
  C.neck = new Curve(get('neck'), k => k.e, 3);
  C.cam = new Curve(get('camera'), k => [...(k.e || z3), ...(k.p || z3), k.fov || 0], 7);
  // where the eyes are in the end, whatever a captured head did: the slow part of its nodding is taken out, its bounce
  // stays
  C.gaze = new Curve(get('gaze'), k => [k.pitch || 0, k.yaw || 0, k.w ?? 1], 3);
  C.pump = new Curve(get('pump'), k => [k.v || 0], 1); // the slide, worked by the other hand: 0 forward to 1 back
  C.elbow = { r: new Curve(get('elbowR'), k => [k.v, k.w ?? 1], 2), l: new Curve(get('elbowL'), k => [k.v, k.w ?? 1], 2) };
  C.knee = { r: new Curve(get('kneeR'), k => [k.v], 1), l: new Curve(get('kneeL'), k => [k.v], 1) };
  C.shrug = {
    r: new Curve(get('shrugR'), k => [k.up || 0, k.fwd || 0], 2),
    l: new Curve(get('shrugL'), k => [k.up || 0, k.fwd || 0], 2)
  };
  const fp0 = 0,
    fp = n => {
      const v = Array.isArray(n) ? n : lib.fingers[n];
      if (!v) throw Error('unknown finger pose ' + n);
      return v;
    };
  C.fingers = {};
  C.hand = {};
  C.foot = {};
  for (const s of HANDS) {
    let fk = get('fingers' + up(s));
    if (!fk.length) fk = [{ t: 0, pose: 'relaxed' }];
    fk = fk.flatMap((k, i) => {
      // the trigger finger follows its proven route between frame and trigger
      const n = fk[i + 1];
      if (n && (k.pose === 'fist') !== (n.pose === 'fist') && !Array.isArray(k.pose) && !Array.isArray(n.pose)) {
        const cl = n.pose === 'fist', F1 = fp('fist'), O = fp(cl ? k.pose : n.pose);
        const st = (u, m, th, ease = 'auto') => ({
            t: lerp(k.t, n.t, cl ? u : 1 - u),
            pose: F1.map((v, q) => q < 16 ? lerp(O[q], v, m) : th[q - 16]),
            ease
          }),
          a = st(.52, .85, [-10, 10, 0, 0, 4]),
          b = st(.76, 1, [-14, 46, -4, 10, 20]);
        return cl ? [k, a, b] : [k, b, a];
      }
      const w = n && lib.via?.[k.pose + '>' + n.pose];
      if (!w) return [k];
      const a = fp(k.pose), b = fp(n.pose);
      return [
        { ...k, ease: 'stop' },
        ...w.map((m, j) => {
          const u = (j + 1) / (w.length + 1);
          return {
            t: lerp(k.t, n.t, .5 - Math.asin(1 - 2 * u) / Math.PI),
            pose: [...m, ...a.slice(4).map((x, q) => lerp(x, b[q + 4], u))],
            ease: 'through'
          };
        })
      ];
    });
    C.fingers[s] = new Curve(
      fk,
      k => {
        const a = fp(k.pose);
        if (k.mix) {
          const b = fp(k.mix[0]), w = k.mix[1];
          return a.map((x, i) => lerp(x, b[i], w));
        }
        return a;
      },
      P.FINGER_SIZE
    );
    const hk = get('hand' + up(s));
    if (!hk.length) hk.push({ t: 0, p: [18, s === 'r' ? 26 : -26, -58], e: [-55, 0, 0], space: 'view' });
    C.hand[s] = hk.map(k => ({ ...k, space: k.space || 'view', q: k.q || E(k.e) }));
    const d = STANCE['foot' + up(s)], f = get('foot' + up(s));
    C.foot[s] = f.length
      ? { p: new Curve(f, k => k.p, 3), q: new RotCurve(f, k => E(k.e)), k: f }
      : { p: { at: () => d.p }, q: { at: () => E(d.e) } };
  }
  // eyes on the sights: 1 while a gun is held on a target (keys from aimAt carry `on`), then the head stops wandering
  // and looks where the barrel looks
  C.onTarget = (s, t, n = 'on') => {
    const k = C.hand[s];
    let i = 0;
    while (i < k.length - 1 && k[i + 1].t <= t) i++;
    const a = k[i], b = k[i + 1];
    return b && t > a.t ? lerp(a[n] || 0, b[n] || 0, smooth(a.t, b.t, t)) : a[n] || 0;
  };
  C.both = t => Math.max(C.onTarget('l', t, 'both'), C.onTarget('r', t, 'both')); // two hands on one gun
  C.sight = t => Math.max(C.onTarget('r', t), C.onTarget('l', t));
  C.wall = move.wall || null;
  C.legGap = move.legGap || 0; // extra air between the legs, cm: for poses where one shin rides over the other shoe
  // small lies for the lens: a captured boot raised into the frame
  C.footAdd = {
    r: new Curve(get('footAddR'), k => [...(k.p || z3), ...(k.e || z3)], 6),
    l: new Curve(get('footAddL'), k => [...(k.p || z3), ...(k.e || z3)], 6)
  };
  C.nofloor = !!move.nofloor;
  C.gunIn = {};
  for (const h of HANDS) {
    const pr = Object.values(move.props || {}).find(p => !p.part && (p.hand === h || (p.keys || []).some(k => k.at === h)));
    C.gunIn[h] = pr && lib.hold?.[pr.kind] ? pr.kind : null;
  }
  C.events = rep((move.events || []).slice().sort((a, b) => a.t - b.t));
  C.props = {};
  for (const [id, pr] of Object.entries(move.props || {}))
    C.props[id] = {
      ...pr,
      left: pr.left ?? (pr.hand === 'l' || move.props[pr.of]?.hand === 'l'),
      keys: (pr.keys || [{ t: 0, at: pr.hand || id.toLowerCase() }]).slice().sort((a, b) => a.t - b.t)
    };
  C.clips = (move.body?.clips || []).map(b => {
    const c = lib.clips?.[b.name];
    if (!c) throw Error('body clip not loaded: ' + b.name);
    const rm = !!c.root && !b.travel;
    return {
      t0: 0, t1: 1e9, start: 0, rate: 1, w: 1, fade: .25, loop: rm ? !!c.loop : true, head: rm ? [1, 1, 1] : [.35, .6, .62], rm,
      look: .22, camera: .72, ...b, clip: c
    };
  });
  for (const b of C.clips) {
    const l = L || b.fit;
    if (!l) continue;
    const T = (b.clip.frames.length - 1) / b.clip.fps, n = Math.max(1, Math.round(l * b.rate / T));
    b.rate = n * T / l;
  }
  return C;
}

// position path with time-varying end points so a reach lands on a moving target
export function handTarget(keys, t, frames) {
  const n = keys.length,
    at = k => {
      const F = frames(k.space);
      return T.mul(F, { p: k.p, q: k.q });
    },
    V = T.inv(frames('view')),
    loc = k => T.mul(V, at(k));
  let i = 0;
  while (i < n - 1 && keys[i + 1].t <= t) i++;
  if (i >= n - 1 || t <= keys[0].t) {
    const k = keys[t <= keys[0].t ? 0 : n - 1];
    return loc(k);
  }
  const a = keys[i], b = keys[i + 1], pa = keys[Math.max(0, i - 1)], pb = keys[Math.min(n - 1, i + 2)], h = b.t - a.t,
    u = (t - a.t) / h, A = loc(a), B = loc(b);
  if (a.ease === 'hold') return A;
  const A0 = i ? loc(pa) : A, B1 = i + 2 < n ? loc(pb) : B, ha = i ? a.t - pa.t : h, hb = i + 2 < n ? pb.t - b.t : h;
  const slope = (x0, x1, x2, h0, h1, e, incoming) => {
    // per component; a natural flow through waypoints, full stop at extremes
    const d0 = (x1 - x0) / h0, d1 = (x2 - x1) / h1;
    if (e === 'hit') return incoming ? d0 * 1.8 : 0;
    if (e === 'stop') return 0;
    const cr = (d0 * h1 + d1 * h0) / (h0 + h1);
    if (e === 'through') return cr;
    if (d0 * d1 <= 0) return cr * .25;
    const m = 2.6 * Math.min(Math.abs(d0), Math.abs(d1));
    return clamp(cr, -m, m);
  };
  const p = [0, 1, 2].map(c => {
    const m0 = i ? slope(A0.p[c], A.p[c], B.p[c], ha, h, a.ease, false) : 0,
      m1 = i + 2 < n ? slope(A.p[c], B.p[c], B1.p[c], h, hb, b.ease, true) : b.ease === 'hit' ? (B.p[c] - A.p[c]) / h * 1.8 : 0;
    return herm(u, A.p[c], B.p[c], m0 * h, m1 * h);
  });
  if (a.arc)
    for (let c = 0; c < 3; c++) p[c] += a.arc[c] * 4 * u * (1 - u) * (1 - Math.abs(2 * u - 1) * .15);
  const w = Q.log(Q.mul(Q.inv(A.q), B.q)),
    w0 = i ? Q.log(Q.mul(Q.inv(A0.q), A.q)) : z3,
    w1 = i + 2 < n ? Q.log(Q.mul(Q.inv(B.q), B1.q)) : z3;
  const m0 = [0, 0, 0], m1 = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const s3 = (d0, d1, h0, h1, e, inc) => {
      if (e === 'hit') return inc ? d0 / h0 * 1.8 : 0;
      if (e === 'stop') return 0;
      const x = d0 / h0, y = d1 / h1, cr = (x * h1 + y * h0) / (h0 + h1);
      if (e === 'through') return cr;
      if (x * y <= 0) return cr * .25;
      const m = 2.6 * Math.min(Math.abs(x), Math.abs(y));
      return clamp(cr, -m, m);
    };
    m0[c] = (i ? s3(w0[c], w[c], ha, h, a.ease, false) : 0) * h;
    m1[c] = (i + 2 < n ? s3(w[c], w1[c], h, hb, b.ease, true) : b.ease === 'hit' ? w[c] / h * 1.8 : 0) * h;
  }
  return { p, q: Q.herm(A.q, B.q, m0, m1, u) };
}

function swingAt(keys, t, d) {
  let i = 0;
  while (i < keys.length - 1 && keys[i + 1].t <= t) i++;
  const f = k => k.sw ?? (k.space === 'view' || k.space === 'chest' ? d : 0), a = keys[i], b = keys[i + 1];
  return b && t > a.t ? lerp(f(a), f(b), smooth(a.t, b.t, t)) : f(a);
}

function pinAt(keys, t) {
  // 1 while a contact is held, ramps outside
  let w = 0;
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    if (!k.pin) continue;
    const n = keys[i + 1], a = k.t, b = n && n.pin ? n.t : k.t, tin = k.pinIn || .07, tout = k.pinOut || .07;
    w = Math.max(w, t < a ? smooth(a - tin, a, t) : t > b ? 1 - smooth(b, b + tout, t) : 1);
  }
  return w;
}

// numbers that crossed a thread boundary arrive boxed and make the solver three times slower; a round trip through
// text packs them again
export const plain = o => JSON.parse(JSON.stringify(o));

export function bake(rig, A, move, lib, opt = {}) {
  move = plain(move);
  // the springs always run at 240 steps a second; finer pictures lie between them
  const C = compile(move, lib),
    ph = C.phys,
    fps = opt.fps || 60,
    fine = fps > 240 && fps % 240 === 0 ? fps / 240 : 1,
    sub = Math.max(1, Math.round(240 / fps)),
    dt = fine > 1 ? 1 / 240 : 1 / (fps * sub),
    N0 = Math.round(C.len * fps) + 1,
    i0 = opt.win ? clamp(Math.round(opt.win[0] * fps), 0, N0 - 1) : 0,
    N = opt.win ? clamp(Math.round(opt.win[1] * fps), i0, N0 - 1) - i0 + 1 : N0,
    pre = opt.win ? Math.round((opt.warm ?? (C.loop ? 1.5 : .6)) / dt) : Math.round((C.loop || .5) / dt);
  const seed = move.seed || 7,
    ns = Array.from({ length: 16 }, (_, k) => {
      const f = noise1(seed * 131 + k * 977);
      return f;
    }),
    cyc = C.loop
      ? (f => t => {
        const u = ((t % C.loop) + C.loop) % C.loop, w = smooth(.7 * C.loop, C.loop, u);
        return f(u) * (1 - w) + f(u - C.loop) * w;
      })
      : f => f,
    rnd = rng(seed);
  prepClips(rig, A, C);
  // ---- frames of reference ---------------------------------------------------------------------
  const trav = C.clips.filter(b => b.travel),
    dist = t => trav.reduce(
      (d, b) => {
        const n = 24, a = Math.max(0, b.t0 - b.fade), e = Math.min(t, b.t1 + b.fade);
        if (e <= a) return d;
        let s = 0;
        for (let i = 0; i < n; i++) s += clipWeight(b, a + (e - a) * (i + .5) / n);
        return d + s / n * (e - a) * b.speed * b.travel;
      },
      0
    );
  const root0 = t => ({
      p: v3.add(C.root.t.length ? C.root.at(t) : [0, 0, 0], [trav.length ? dist(t) : 0, 0, 0]),
      q: Q.euler(0, C.root.t.length ? C.rootYaw.at(t)[0] : 0, 0)
    }),
    base = C.path ? t => T.mul(root0(t), C.path(t)) : root0,
    rootAt = C.tilt.t.length
      ? t => {
        const k = C.tilt.at(t);
        return T.mul(base(t), { p: [k[0], k[1], k[2]], q: Q.euler(k[3], k[4], k[5]) });
      }
      : base;
  const bf = C.loop ? Math.max(1, Math.round(C.loop * .27)) / C.loop : .27,
    breath = t => Math.sin(t * 2 * Math.PI * bf) * .5 + Math.sin(t * 2 * Math.PI * bf * 2 + .6) * .12;
  const GZ = C.gaze.t.length && C.mocap ? gazeOf(C) : null;
  const aimRaw = t => {
    const R = rootAt(t),
      a = C.aim.t.length ? C.aim.at(t) : z3,
      k = C.eye.t.length ? C.eye.at(t) : z3,
      bb = C.bob(t),
      e = v3.add(k, bb),
      b = ph.breath * breath(t);
    const E0 = Q.euler(a[0], a[1], a[2]),
      h0 = C.mocap ? C.headTurn(t) : null,
      h = h0 && GZ ? { look: GZ.fix('look', t, h0.look, a), cam: GZ.fix('cam', t, h0.cam, a) } : h0;
    return {
      p: T.pt(R, [A.eye[0] + e[0], A.eye[1] + e[1], A.eye[2] + e[2] + b * .28]),
      q: h ? Q.mul(R.q, Q.mul(h.look, E0)) : Q.mul(R.q, E0),
      aim: Q.mul(R.q, E0),
      cam: h ? Q.mul(R.q, Q.mul(Q.slerp(h.cam, h.look, .74 * C.sight(t)), E0)) : Q.mul(R.q, E0)
    };
  };
  // a body thrown against a surface (a tilt key that ends in a hit) does not stop like a machine: knees and spine take
  // the speed up, the eyes go on a hand's width and come back
  const lands = (move.tracks?.tilt || []).filter(k => k.ease === 'hit' && k.t > .05).map(k => {
    const e = 1 / 240,
      a = aimRaw(k.t - 2 * e),
      b = aimRaw(k.t - e),
      c = aimRaw(k.t + e),
      d = aimRaw(k.t + 2 * e),
      w = (x, y) => Q.log(Q.mul(y.q, Q.inv(x.q))).map(v => v / e);
    const v = v3.mul(v3.sub(v3.sub(b.p, a.p), v3.sub(d.p, c.p)), 1 / e),
      r = v3.sub(w(a, b), w(c, d)),
      n = v3.len(v),
      m = v3.len(r) / RAD;
    return { t: k.t, v, r, tv: Math.min(.055, 9 * Math.E / Math.max(n, 1)), tr: Math.min(.075, 7 * Math.E / Math.max(m, 1)) };
  });
  const aimAt0 = !lands.length
    ? aimRaw
    : t => {
      const V = aimRaw(t);
      for (const l of lands) {
        const d = t - l.t;
        if (d <= 0 || d > .9) continue;
        const q = Q.exp(v3.mul(l.r, d * Math.exp(-d / l.tr)));
        V.p = v3.mad(V.p, l.v, d * Math.exp(-d / l.tv));
        for (const n of ['q', 'aim', 'cam']) V[n] = Q.mul(q, V[n]);
      }
      return V;
    };
  // where two recordings meet the head can hop by a hand's width within a tenth of a second: move.ease = [[from, to,
  // seconds of softness], ...] lets the eye run a calm line there (hands and view go with it)
  const eased = (move.ease || []).map(([a, b, s]) => {
    const e = 1 / 240,
      t0 = a - .06,
      n = Math.round((b - a + .12) / e),
      k = Math.ceil(3 * s / e),
      P = Array.from({ length: n + 1 + 2 * k }, (_, i) => aimAt0(Math.max(0, Math.min(move.length, t0 + (i - k) * e))).p),
      G = Array.from({ length: 2 * k + 1 }, (_, i) => Math.exp(-.5 * ((i - k) * e / s) ** 2)),
      W = G.reduce((x, y) => x + y, 0);
    const D = Array.from({ length: n + 1 }, (_, i) => {
      const o = [0, 0, 0];
      for (let j = 0; j <= 2 * k; j++)
        for (let c = 0; c < 3; c++) o[c] += P[i + j][c] * G[j] / W;
      const t = t0 + i * e, u = Math.max(0, Math.min(1, (t - a + .06) / .06, (b + .06 - t) / .06)), w = u * u * (3 - 2 * u);
      return o.map((v, c) => (v - P[i + k][c]) * w);
    });
    return { t0, e, D };
  });
  const aimAt = !eased.length
    ? aimAt0
    : t => {
      const V = aimAt0(t);
      for (const { t0, e, D } of eased) {
        const x = (t - t0) / e, i = Math.floor(x);
        if (x < 0 || i >= D.length - 1) continue;
        V.p = [0, 1, 2].map(c => V.p[c] + D[i][c] + (D[i + 1][c] - D[i][c]) * (x - i));
      }
      return V;
    };
  const H = 1 / 120,
    accel = (f, t) => {
      const a = f(t - H), b = f(t), c = f(t + H);
      return v3.mul(v3.sub(v3.add(a, c), v3.mul(b, 2)), 1 / (H * H));
    };
  const st = {};
  for (const s of HANDS)
    st[s] = {
      pos: new Spring(ph.posF, ph.posZ), rot: new Spring(ph.rotF, ph.rotZ), rp: new Spring(3.6, .66), rr: new Spring(3.4, .6),
      rpf: new Spring(9.5, .5), rrf: new Spring(10.5, .44), lag: new Spring(5.4, .55), roll: new Spring(6, .5), init: false,
      qref: null
    };
  const cam = {
    r: new Spring(7.5, .46), rs: new Spring(2.6, .72), p: new Spring(5.5, .5), sh: new Spring(3.6, .6),
    chestR: new Spring(4.2, .6), autoC: new Spring(2.9, .82), mo: new Spring(2.5, .72), turn: new Spring(2.9, .52),
    fov: new Spring(6, .55, 1), rattle: 0, shake: 0
  };
  let hv = [0, 0, 0], hz = 0;
  const lead = { p: 2 * ph.posZ / (2 * Math.PI * ph.posF) * .92, r: 2 * ph.rotZ / (2 * Math.PI * ph.rotF) * .92 };
  let F = [];
  const g0 = fine > 1 ? Math.floor(i0 / fine) - 1 : i0 * sub,
    g1 = fine > 1 ? Math.floor((i0 + N - 1) / fine) + 2 : (i0 + N - 1) * sub;
  let ei = 0;
  const jit = {},
    evs = C.events.map(e => {
      const id = C.loop ? (((e.t % C.loop) + C.loop) % C.loop).toFixed(4) + e.type + e.hand : C.events.indexOf(e);
      return { ...e, ...(jit[id] ||= { k: .88 + rnd() * .24, j: rnd() * 2 - 1, j2: rnd() * 2 - 1 }) };
    });
  while (ei < evs.length && evs[ei].t < (g0 - pre) * dt - 1e-9) ei++;
  const climb = [];
  const order = t => {
    const dep = s => {
      const ks = C.hand[s];
      let i = 0;
      while (i < ks.length - 1 && ks[i + 1].t <= t) i++;
      return [ks[i], ks[i + 1]].some(
        k => k && (k.space === 'hand' + up(other(s)) || k.space === 'gun' + up(other(s)) || k.space === 'pump' + up(other(s)))
      );
    };
    return dep('r') ? ['l', 'r'] : ['r', 'l'];
  };
  let prevG = {};
  // The shot goes where he looks, so the barrel has to look there too: around every shot the hand turns at the wrist
  // until the line of the gun meets the middle of the picture.
  // Up to some degrees it stays as it is, nobody holds a gun like a ruler. A move without its own shots keeps their
  // times in move.sight.
  const aims = Object.fromEntries(
      HANDS.map(
        s => [
          s,
          move.sight === false
            ? []
            : move.sight?.[s] || C.events.filter(e => e.type === 'fire' && (e.hand || 'r') === s).map(e => [e.t, e.kind])
        ]
      )
    ),
    steer = (s, t, V, ck, W0, W, out) => {
      let w = 0, kind = null, best = 9;
      for (const [x0, k] of aims[s])
        for (const x of C.loop ? [x0 - C.loop, x0, x0 + C.loop] : [x0]) {
          const v = t < x ? smooth(x - .32, x - .06, t) : 1 - smooth(x + .1, x + .32, t), d = Math.abs(t - x);
          if (d < best) {
            best = d;
            kind = k;
          }
          w = Math.max(w, v);
        }
      (out.sight ||= {})[s] = w;
      const h = w > 1e-4 && lib.hold?.[kind || C.gunIn[s]]?.r;
      if (!h) return W;
      const gq = Q.mul(W0.q, s === 'r' ? E(h.e) : (q => [-q[0], q[1], -q[2], q[3]])(E(h.e))),
        d = Q.rot(gq, [1, 0, 0]),
        S = { p: v3.add(V.p, Q.rot(V.q, [ck[3], ck[4], ck[5]])), q: Q.mul(V.cam, Q.euler(ck[0], ck[1], ck[2])) },
        to = v3.norm(v3.sub(T.pt(S, [800, 0, 0]), v3.mad(T.pt(W0, [0, 0, 0]), Q.rot(gq, [0, 0, 1]), 6)));
      const c = clamp(v3.dot(d, to), -1, 1), a = Math.acos(c), ax = v3.cross(d, to), n = v3.len(ax);
      if (n < 1e-6) return W;
      const k = w * smooth(3 * RAD, 6.5 * RAD, a) * (1 - smooth(45 * RAD, 70 * RAD, a));
      if (k < 1e-5) return W;
      const dq = Q.exp(v3.mul(ax, a * k / n)), piv = T.pt(W, rig.hand[s].wrist), q = Q.mul(dq, W.q);
      return { p: v3.sub(piv, Q.rot(q, rig.hand[s].wrist)), q };
    };
  for (let i = g0 - pre; i <= g1; i++) {
    const t = i * dt, tc = C.loop ? t : Math.max(0, t), V = aimAt(tc), R = rootAt(tc), out = { t };
    const invV = Q.inv(V.q);
    // chest: keyed + automatic counter-motion that leads the hands by ~60 ms (shoulders start, hands finish)
    const lt = tc + .065 * ph.overlap,
      chestKey = C.chest.t.length ? C.chest.at(tc) : z3,
      hipsKey = C.hips.t.length ? C.hips.at(tc) : z3,
      a = C.aim.t.length ? C.aim.at(tc) : z3;
    const VL = aimAt(lt),
      fl = n => n === 'view'
        ? VL
        : n === 'root' ? rootAt(lt)
        : n === 'world' ? T.id()
        : n === 'clipR' || n === 'clipL'
          ? (h => ({ p: v3.add(VL.p, Q.rot(R.q, h.p)), q: Q.mul(R.q, h.q) }))(C.clipHand(n === 'clipR' ? 'r' : 'l', lt))
        : prevG[n] || VL,
      tr = handTarget(C.hand.r, lt, fl).p,
      tl = handTarget(C.hand.l, lt, fl).p;
    const auto = [
      clamp(-(tr[0] + tl[0] - 70) * .10 + (tr[2] + tl[2] + 36) * .05, -7, 7),
      clamp((tl[0] - tr[0]) * .42 + (tr[1] + tl[1]) * .5, -17, 17),
      clamp((tl[2] - tr[2]) * .2, -7, 7)
    ].map(x => x * ph.body);
    if (C.trunk) {
      // a captured chest may face away from the target; an arm that reaches out to aim brings its own shoulder round (nobody
      // shoots across their own chest)
      const f = Q.rot(
          Q.mul(
            Q.inv(VL.q),
            Q.mul(R.q, Q.mul(Q.euler(chestKey[0] + a[0] * .3, chestKey[1] + a[1] * .72, chestKey[2] + a[2] * .25), C.trunk(lt)))
          ),
          [1, 0, 0]
        ),
        ok = smooth(.35, .75, Math.hypot(f[0], f[1])) * smooth(-.35, .2, f[0]),
        y = Math.atan2(f[1], f[0]) / RAD,
        out1 = (p, s) => Math.max(smooth(33, 42, p[0]), C.onTarget(s, lt), C.both(lt)),
        wr = out1(tr, 'r'),
        wl = out1(tl, 'l');
      auto[1] -= clamp(
        Math.max(0, y - lerp(26, move.blade ?? 3, wr)) * wr + Math.min(0, y + lerp(26, move.blade ?? 3, wl)) * wl,
        -48,
        48
      )
        * ok
        * .92;
    }
    let turn = null;
    if (C.trunk) {
      const iv = Q.inv(R.q),
        q0 = Q.mul(Q.euler(chestKey[0] + a[0] * .3, chestKey[1] + a[1] * .72, chestKey[2] + a[2] * .25), C.trunk(tc)),
        g = Q.rot(Q.mul(iv, aimAt(tc).q), [1, 0, 0]),
        H = Q.euler(0, Math.atan2(g[1], g[0]) / RAD, 0),
        rel = Q.mul(Q.inv(H), q0),
        x = Q.rot(rel, [1, 0, 0]),
        y = Q.rot(rel, [0, 1, 0]),
        z = Q.rot(rel, [0, 0, 1]);
      out.chestAt = [Math.asin(clamp(x[2], -1, 1)) / RAD, Math.atan2(x[1], x[0]) / RAD, Math.atan2(-y[2], z[2]) / RAD];
      if (C.torso.t.length) {
        const [p, yw, ro, w] = C.torso.at(tc);
        if (w > 1e-3) {
          let v = Q.log(Q.mul(Q.mul(H, Q.euler(p, yw, ro)), Q.inv(q0)));
          const n = v3.len(v), k = w * Math.min(1, 95 * RAD / Math.max(n, 1e-6));
          turn = Q.exp(v.map(c => c * k));
          auto[0] *= 1 - w;
          auto[1] *= 1 - w;
          auto[2] *= 1 - w;
        }
      }
    }
    while (climb.length && climb[0].t <= t + 1e-6) {
      const c = climb.shift();
      c.up.forEach(([S, p]) => S.kick(p));
    }
    // a blow is a push of some milliseconds, never a jump in no time: spread over several steps
    const PUSH = [.34, .33, .33],
      BLOW = [.08, .2, .28, .24, .14, .06],
      push = (at, up, W = PUSH) => {
        W.forEach((w, q) => climb.push({ t: at + (q + 1) / 240, up: up.map(([S, p]) => [S, p.map(v => v * w)]) }));
        climb.sort((x, y) => x.t - y.t);
      };
    const ac = cam.autoC.step(dt, auto),
      cr = cam.chestR.step(dt),
      crl = v3.add(cam.r.step(dt), cam.rs.step(dt)),
      cpl = cam.p.step(dt),
      shk = cam.sh.step(dt);
    while (ei < evs.length && evs[ei].t <= t) {
      const e = evs[ei++];
      if (e.type === 'fire') {
        const s = e.hand || 'r',
          sd = s === 'r' ? 1 : -1,
          k = (e.power ?? 1) * ph.recoil * e.k,
          rc = RECOIL[e.kind || C.gunIn[s]] || RECOIL.pistol,
          tw = e.whip ? e.whip : rc.whip;
        // the gun comes straight back first, then it climbs
        for (const [P, R, a] of [[st[s].rpf, st[s].rrf, .62], [st[s].rp, st[s].rr, .5]]) {
          push(t, [[P, [-rc.back * k * a, 0, 0]]]);
          push(
            t + (rc.after ?? .0167),
            [
              [P, [0, (rc.side * sd + .25 * e.j) * k * a, rc.up * k * a]],
              [R, [rc.twist * (.35 * sd + .8 * e.j2) * RAD * k * a, -tw * RAD * k * a, (.9 * sd + 1.1 * e.j) * RAD * k * a]]
            ]
          );
        }
        push(
          t,
          [
            [cam.r, [rc.cam[0] * .7 * k, (.7 * e.j + .3 * sd) * rc.cam[1] * k, (.75 * sd + .5 * e.j2) * rc.cam[2] * k]],
            [cam.rs, [rc.cam[0] * .5 * k, .2 * e.j2 * rc.cam[1] * k, .25 * sd * rc.cam[2] * k]],
            [cam.p, [-rc.dip * k, 0, .1 * rc.dip * k]],
            [cam.chestR, [rc.chest[0] * k, rc.chest[1] * sd * k, rc.chest[2] * sd * k]],
            [cam.fov, [rc.fov * k]]
          ]
        );
        cam.shake = Math.min(2.2, cam.shake + rc.shake * k);
      } else if (e.type === 'bump') {
        const k = e.power ?? 1, S = st[e.hand || 'r'];
        push(
          t,
          [
            [S.rp, (e.p || [0, 0, 1.6]).map(x => x * k)],
            [S.rr, (e.r || [0, 7, 0]).map(x => x * RAD * k)],
            [cam.p, (e.c || [-.1, 0, .22]).map(x => x * k)],
            [cam.r, (e.e || [.5, 0, .3]).map(x => x * k)]
          ]
        );
      } else if (e.type === 'impact') {
        const k = e.power ?? 1;
        cam.shake = Math.min(2.4, cam.shake + .7 * k);
        push(
          t,
          [
            [cam.fov, [(e.fov ?? 1.6) * k]],
            [cam.r, [(e.e?.[0] ?? -1.6) * k, (e.e?.[1] ?? .5) * k, (e.e?.[2] ?? 1.2) * k]],
            [cam.p, (e.p || [-1.2, 0, -.8]).map(x => x * k)],
            ...HANDS.map(s => [st[s].lag, (e.h || [-1.1, 0, -1.9]).map(x => x * k)])
          ],
          BLOW
        );
      }
    }
    out.chest = Q.euler(
      (chestKey[0] + ac[0]) + a[0] * .3 + cr[0] + breath(t) * .55 * ph.breath,
      chestKey[1] + ac[1] + a[1] * .72 + cr[1],
      chestKey[2] + ac[2] + a[2] * .25 + cr[2]
    );
    if (turn) out.chest = Q.mul(turn, out.chest);
    out.hips = Q.euler(hipsKey[0] + chestKey[0] * .18, hipsKey[1] + a[1] * .35 + ac[1] * .12, hipsKey[2]);
    out.R = R;
    out.floor = C.tilt.t.length ? root0(tc).p[2] : R.p[2] - (C.path ? C.path(tc).p[2] : 0);
    const ck = C.cam.t.length ? C.cam.at(tc) : [0, 0, 0, 0, 0, 0, 0],
      cg = ph.camera,
      hh = ph.handheld * cg,
      NC = (k, f, h = 0) => cyc(x => ns[k](x * f + h))(t);
    cam.shake *= Math.exp(-dt / .075);
    cam.rattle += (cam.shake - cam.rattle) * (1 - Math.exp(-dt / .008));
    const rat = cam.rattle * cg,
      op = [0, 1, 2].map(
        c => hh * [.26, .32, .2][c] * NC(10 + c, .55, 3)
          + hh * [.07, .08, .05][c] * NC(13 + c, 2.3, 7)
          + (rat > .01 ? rat * [.8, .55, .7][c] * ns[8 + c](t * 27 + 40 * c) : 0)
      ),
      mo = cam.mo.step(
        dt,
        [clamp(hv[2] * .0085, -1.6, 1.6), clamp(hv[1] * .0095, -2.2, 2.2), clamp(hv[1] * .009 + hz * .012, -2.4, 2.4)]
      ).map(x => x * cg),
      fp = cam.fov.step(dt)[0] * cg;
    out.V = V;
    out.eye = v3.add(V.p, Q.rot(V.q, v3.mul(cpl, cg)));
    const CE = Q.euler(
      ck[0] + crl[0] * cg + shk[0] + op[0] + mo[0],
      ck[1] + crl[1] * cg + op[1] + mo[1],
      ck[2] + crl[2] * cg + ac[1] * .035 + op[2] + mo[2]
    );
    out.cam = { p: v3.add(out.eye, Q.rot(V.q, [ck[3], ck[4], ck[5]])), q: Q.mul(V.cam, CE), fov: (ck[6] || move.fov || 76) + fp };
    out.head = Q.mul(V.aim, Q.slerp(Q.id(), CE, .6));
    if (C.neck.t.length) {
      const k = C.neck.at(tc);
      out.head = Q.mul(out.head, Q.euler(k[0], k[1], k[2]));
    }
    const G = {
      view: V,
      root: R,
      world: T.id(),
      chest: { p: v3.add(V.p, Q.rot(Q.mul(R.q, out.chest), [-10, 0, -34])), q: Q.mul(R.q, out.chest) }
    };
    out.hand = {};
    out.pin = {};
    out.raw = {};
    const vq = x => aimAt(C.loop ? x : Math.max(0, x)).q,
      h2 = 1 / 120,
      va = Q.log(Q.mul(Q.inv(vq(tc - h2)), V.q)),
      vb = Q.log(Q.mul(invV, vq(tc + h2))),
      alpha = t < h2 && !C.loop ? z3 : [0, 1, 2].map(c => clamp((vb[c] - va[c]) / (h2 * h2), -160, 160) * -ph.turnLag),
      tl0 = cam.turn.step(dt, null, alpha),
      drag = Q.exp(tl0.map(x => .28 * Math.tanh(x / .28)));
    for (const s of order(tc)) {
      const S = st[s],
        keys = C.hand[s],
        clipAt = (n, x) => {
          const h = C.clipHand(n === 'clipR' ? 'r' : 'l', x);
          return { p: v3.add(V.p, Q.rot(R.q, h.p)), q: Q.mul(R.q, h.q) };
        },
        fr = x => n => G[n] || (n === 'clipR' || n === 'clipL' ? clipAt(n, x) : G.view),
        TP = handTarget(keys, tc + lead.p, fr(tc + lead.p)),
        TR = handTarget(keys, tc + lead.r, fr(tc + lead.r)),
        T0 = handTarget(keys, tc, fr(tc)),
        sd = s === 'r' ? 1 : -1;
      if (!S.init) {
        S.pos.x = TP.p.slice();
        S.qref = TR.q;
        S.init = true;
      }
      // inertia of the world carrying the arms
      const hp = q => {
          const v = aimAt(C.loop ? q : Math.max(0, q));
          return T.pt(v, TP.p);
        },
        aw = t < H && !C.loop ? z3 : Q.rot(invV, accel(hp, tc)),
        lim = v3.len(aw),
        ag = lim > 1 ? v3.mul(aw, -ph.inertia * Math.min(1, 2600 / lim)) : z3;
      const pv = S.pos.v.slice();
      S.pos.step(dt, TP.p);
      S.lag.step(dt, null, ag);
      const dq = Q.log(Q.mul(TR.q, Q.inv(S.qref)));
      S.qref = TR.q;
      for (let c = 0; c < 3; c++) S.rot.x[c] -= dq[c];
      S.rot.step(dt, z3);
      const rp = v3.add(S.rp.step(dt), S.rpf.step(dt)),
        rr = v3.add(S.rr.step(dt), S.rrf.step(dt)),
        roll = S.roll.step(
          dt,
          [
            clamp(-S.pos.v[1] * .035, -7, 7) * RAD,
            clamp(S.pos.v[2] * .03 - S.pos.v[0] * .012, -6, 6) * RAD,
            clamp(S.pos.v[1] * .03, -6, 6) * RAD
          ]
        );
      const o = s === 'r' ? 0 : 5,
        tq = ph.tremor,
        N1 = (k, f, h = 0) => cyc(x => ns[k](x * f + h))(t),
        n3 = [
          N1(o, 1.1) * .16 + N1(o + 1, 6.3) * .022,
          N1(o + 2, .9) * .22 + N1(o + 3, 7.1) * .022,
          N1(o + 4, 1.0) * .2 + breath(t - .18) * .34 * ph.breath
        ].map(x => x * tq),
        nr = [N1(o + 2, 1.7, 31) * .5, N1(o, 1.5, 17) * .55 + breath(t - .22) * .35, N1(o + 1, 1.3, 9) * .45].map(
          x => x * tq * RAD
        );
      const w = pinAt(keys, t), free = 1 - w;
      const dyn = { p: v3.add(v3.add(S.pos.x, S.lag.x), n3), q: Q.mul(Q.exp([S.rot.x[0], S.rot.x[1], S.rot.x[2]]), TR.q) };
      dyn.q = Q.mul(Q.exp(v3.add(nr, [roll[0], roll[1], roll[2]])), dyn.q);
      if (C.mocap) {
        const k = swingAt(keys, tc, move.swing ?? .4);
        if (k > .001) {
          const w = C.swing(s, tc);
          dyn.p = v3.mad(dyn.p, w.p, k);
          dyn.q = Q.mul(Q.exp(v3.mul(w.r, k * .9)), dyn.q);
        }
      }
      // a fast turn leaves the guns behind for a moment, then they swing past
      {
        const o = [-6, 0, -24];
        dyn.p = v3.add(o, Q.rot(drag, v3.sub(dyn.p, o)));
        dyn.q = Q.mul(drag, dyn.q);
      }
      let L = w > 0 ? T.lerp(dyn, T0, w) : dyn;
      const still = L; // pinned contacts ride the thing they touch exactly
      // the kick runs along the gun, not along the hand
      const piv = Q.rot(L.q, rig.hand[s].wrist),
        gt = kickFrame(lib, C.gunIn[s], s),
        kq = Q.mul(L.q, Q.exp(Q.rot(gt, rr))),
        p1 = v3.add(L.p, v3.sub(piv, Q.rot(kq, rig.hand[s].wrist)));
      L = { p: v3.add(p1, Q.rot(Q.mul(TR.q, gt), rp)), q: kq };
      const W = steer(s, tc, V, ck, T.mul(V, still), T.mul(V, L), out);
      G['hand' + up(s)] = W;
      // the gun itself, so the other hand can work on it
      {
        const h = lib.hold?.[C.gunIn[s]]?.r;
        G['gun' + up(s)] = h
          ? T.mul(
            W,
            s === 'r' ? { p: h.p, q: E(h.e) } : { p: [h.p[0], -h.p[1], h.p[2]], q: (q => [-q[0], q[1], -q[2], q[3]])(E(h.e)) }
          )
          : W;
        {
          const sl = KINDS[C.gunIn[s]]?.slide;
          if (sl)
            G['pump' + up(s)] = T.mul(
              G['gun' + up(s)],
              { p: [C.pump.t.length ? -sl.back * clamp(C.pump.at(tc)[0], 0, 1) : 0, 0, 0], q: [0, 0, 0, 1] }
            );
        }
      }
      out.hand[s] = W;
      out.pin[s] = w;
      // a palm on the floor holds the floor, not the other gun
      const hw = keys.some(k => k.pin && k.space === 'world')
        ? pinAt(keys.map(k => k.space === 'world' ? { ...k, pin: false } : k), t)
        : w;
      if (hw > 0) {
        const o = up(other(s)),
          i = keys.findIndex(k => k.t > tc),
          k1 = keys[i < 0 ? keys.length - 1 : i],
          k0 = keys[i < 0 ? keys.length - 1 : Math.max(0, i - 1)];
        if ([k0, k1].some(k => k.pin && (k.space === 'gun' + o || k.space === 'pump' + o)))
          (out.glue ||= {})[s] = { rel: T.mul(T.inv(G['gun' + o]), W), w: hw };
      }
      out.raw[s] = TP;
    }
    {
      const a = st.r.pos, b = st.l.pos;
      hv = [0, 1, 2].map(c => (a.v[c] + b.v[c]) / 2);
      hz = a.v[2] - b.v[2];
    }
    prevG = G;
    out.G = G;
    if (i >= g0 && (fine > 1 || i % sub === 0)) F.push(out);
  }
  if (fine > 1) {
    const O = F;
    F = Array.from({ length: N }, (_, n) => {
      const x = i0 + n, k = Math.floor(x / fine) - g0, u = x % fine / fine;
      return { ...(u ? between(O[k - 1], O[k], O[k + 1], O[k + 2], u) : O[k]), t: x / fps };
    });
  }
  if (opt.win) C.loop = 0; // a window has no seam to wrap around; breath and noise above still follow the loop
  // ---- fingers, feet, props ------------------------------------------------------------------
  const wrap = C.loop, fire = s => C.events.filter(e => e.type === 'fire' && (e.hand || 'r') === s).map(e => e.t);
  const shots = { r: fire('r'), l: fire('l') };
  // a hand can change its gun in the middle of a move
  const shotKind = Object.fromEntries(
    HANDS.map(
      h => [h, new Map(C.events.filter(e => e.type === 'fire' && (e.hand || 'r') === h && e.kind).map(e => [e.t, e.kind]))]
    )
  );
  const fistT = {};
  for (const q of HANDS) {
    const ks = move.tracks?.['fingers' + up(q)] || [];
    fistT[q] = ks.flatMap((k, i) => {
      const n = ks[i + 1];
      return n && ((k.pose === 'fist') !== (n.pose === 'fist') || (k.tight && n.tight)) ? [[k.t, n.t]] : [];
    });
  }
  const grabs = Object.values(C.props).flatMap(p => p.keys.filter(k => k.catch)),
    catchSign = (s, t) => {
      let w = 1;
      for (const [a, b] of fistT[s]) w = Math.min(w, 1 - smooth(a - .06, a, t) * (1 - smooth(b, b + .06, t)));
      for (const k of grabs)
        if (k.at === s) w = Math.min(w, 1 - 2 * smooth(k.t - .3, k.t - .16, t) * (1 - smooth(k.t + .06, k.t + .2, t)));
      return w;
    };
  F.forEach((f, k) => {
    const t = f.t;
    f.fingers = {};
    f.foot = {};
    f.shrug = {};
    f.elbow = {};
    for (const s of HANDS) {
      const c = C.fingers[s], v = new Array(P.FINGER_SIZE);
      let o = 0;
      for (let d = 0; d < 5; d++) {
        const n = d === 4 ? 5 : 4, x = c.at(t + [0, .010, .020, .032, .006][d] * ph.overlap * (1 - f.pin[s]) * catchSign(s, t));
        for (let q = 0; q < n; q++) v[o + q] = x[o + q];
        o += n;
      }
      let tr = 0, near = 9;
      for (const x of shots[s]) {
        tr = Math.max(tr, t < x ? smooth(x - .06, x - .004, t) : 1 - smooth(x + .045, x + .13, t));
        near = Math.abs(t - x) < Math.abs(t - near) ? x : near;
      }
      const pull = lib.pull?.[shotKind[s].get(near) || C.gunIn?.[s] || 'pistol'];
      if (tr && pull)
        for (let q = 0; q < 4; q++) v[q] += pull[q] * tr;
      f.trigger = f.trigger || {};
      f.trigger[s] = tr;
      f.fingers[s] = v;
      const L = { p: C.foot[s].p.at(t), q: C.foot[s].q.at(t) };
      f.foot[s] = T.mul(f.R, { p: v3.add(L.p, [0, 0, A.leg[s].foot.p[2]]), q: Q.mul(L.q, A.leg[s].foot.q) });
      f.shrug[s] = C.shrug[s].t.length ? C.shrug[s].at(t) : [0, 0];
      f.elbow[s] = C.elbow[s].t.length ? C.elbow[s].at(t) : null;
      if (C.mocap && !f.elbow[s]) {
        const ks = C.hand[s], n = 'clip' + up(s);
        let i = 0;
        while (i < ks.length - 1 && ks[i + 1].t <= t) i++;
        const A0 = ks[i],
          B0 = ks[i + 1],
          u = B0 ? smooth(A0.t, B0.t, t) : 0,
          w = (A0.space === n ? 1 - u : 0) + (B0?.space === n ? u : 0);
        if (w > .01) (f.elbowTo ||= {})[s] = { d: Q.rot(f.R.q, C.clipHand(s, t).el), w };
      }
    }
  });
  if (C.clips.length) mocapLayer(rig, A, C, F);
  const pose = opt.pose || newPose(rig), M = { rig, A, C, F, fps, N, i0, move, lib, pose };
  const carried = opt.clear !== false && !opt.local && (fps !== GRID || opt.win);
  if (carried && !opt.ref) opt = { ...opt, ref: bake(rig, A, move, lib, { fps: GRID, fix: opt.fix }) };
  if (opt.clear !== false) M.sunk = rest(M, carried ? opt.ref : null);
  // where the animator put the hands, before anything steers them clear
  for (const f of F) f.asked = { r: f.hand.r.p, l: f.hand.l.p };
  M.fix = opt.fix || move.fix || null; // learned clearance corrections from the exact mesh test
  for (const f of F)
    f.pre = {
      hips: f.hips, chest: f.chest, shrug: { r: f.shrug.r, l: f.shrug.l }, hand: { r: f.hand.r, l: f.hand.l },
      foot: { r: f.foot.r, l: f.foot.l }
    };
  if (opt.clear !== false && !opt.local && (fps !== GRID || opt.win)) {
    follow(M, opt.ref);
    return M;
  }
  M.legs = opt.clear !== false ? legRoom(M) : 0;
  // the legs have moved: settle once more
  if (opt.clear !== false && M.legs !== undefined) {
    limitAnkles(M);
    rest(M);
  }
  if (opt.clear !== false) inReach(M);
  chooseElbows(M);
  M.info = { push: 0, wrist: 0 };
  if (opt.clear !== false)
    for (let q = 0; q < 4; q++) {
      const tr = opt.trace || (() => {});
      tr('start', M);
      const w = limitWrists(M);
      reglue(M);
      tr('wrists', M);
      const a = makeRoom(M);
      tr('room', M);
      const b1 = avoidBody(M);
      tr('body', M);
      const b = Math.max(b1, keepApart(M));
      tr('apart', M);
      reglue(M);
      tr('glue', M);
      if (!q) {
        M.info.push = b;
        M.info.wrist = w;
      }
      if (!a && !b && !(w > .5 && M.C.events.some(e => e.type === 'fire') | !!M.move.sight)) break;
      chooseElbows(M);
    }
  if (opt.clear !== false) {
    limitAnkles(M); // hips may have moved with the body
    M.calm = calmLegs(M);
  }
  if (opt.clear !== false) {
    inReach(M, true);
    seat(M);
    opt.trace?.('seat', M);
    reglue(M, .999);
    seat(M, true);
    opt.trace?.('seat2', M);
    if (restArms(M)) {
      reglue(M, .999);
      seat(M, true);
    }
  }
  props(M);
  clothLag(M);
  cuffs(M);
  return M;
}

// Every correction is solved once, over the whole move, at 60 a second. Other rates and short windows carry those same
// corrections,
// so the editor, the checker, the clearer and the export all show one and the same motion.
export const GRID = 60;

// how the hand has turned on the gun since its kick was tuned (lib.hold0): identity as long as there is only one hold
function kickFrame(lib, kind, s) {
  const a = lib.hold0?.[kind]?.r, b = lib.hold?.[kind]?.r;
  if (!a || !b) return [0, 0, 0, 1];
  const sd = s === 'r' ? 1 : -1, q = h => Q.euler(h.e[0], h.e[1] * sd, h.e[2] * sd);
  return Q.mul(q(b), Q.inv(q(a)));
}

function between(a, b, c, d, u) {
  // everything a step holds (places, turns, numbers), smooth between two steps
  if (typeof b === 'number') return typeof c === 'number' ? b + (c - b) * u : b;
  if (!b || typeof b !== 'object' || !c) return b;
  if (Array.isArray(b)) {
    if (b.length === 4) return Q.cubic(a || null, b, c, d || null, u);
    const A = a || b.map((v, k) => 2 * v - c[k]), D = d || c.map((v, k) => 2 * v - b[k]);
    return b.map(
      (v, k) => Math.abs(c[k] - v) > 180
        ? (u < .5 ? v : c[k])
        : v + .5 * u * (c[k] - A[k] + u * (2 * A[k] - 5 * v + 4 * c[k] - D[k] + u * (3 * (v - c[k]) + D[k] - A[k])))
    );
  }
  const o = {};
  for (const k in b) o[k] = k in c ? between(a?.[k], b[k], c[k], d?.[k], u) : b[k];
  return o;
}

function follow(M, R) {
  const { F, C } = M,
    mix = (a, b, u) => a.map((v, k) => v + (b[k] - v) * u),
    near = q => q[3] < 0 ? q.map(v => -v) : q,
    dq = (pre, post) => Q.log(near(Q.mul(post.q, Q.inv(pre.q)))),
    at = new Float64Array(F.length);
  M.ref = R;
  const move = (now, a, a1, b, b1, u) => ({
    p: v3.add(now.p, mix(v3.sub(a1.p, a.p), v3.sub(b1.p, b.p), u)),
    q: Q.norm(Q.mul(Q.exp(mix(dq(a, a1), dq(b, b1), u)), now.q))
  });
  M.phi = { r: new Float32Array(F.length), l: new Float32Array(F.length) };
  M.info = R.info;
  M.legs = R.legs;
  M.cloth = { r: [], l: [] };
  M.cuff = { r: [], l: [] };
  F.forEach((f, n) => {
    const x = clamp(f.t * R.fps - R.i0, 0, R.N - 1),
      i = Math.min(R.N - 1, Math.floor(x + 1e-5)),
      j = Math.min(R.N - 1, i + 1),
      u = Math.max(0, x - i) < 1e-4 ? 0 : x - i,
      a = R.F[i],
      b = R.F[j];
    at[n] = x;
    f.hips = Q.norm(
      Q.mul(f.hips, Q.exp(mix(Q.log(near(Q.mul(Q.inv(a.pre.hips), a.hips))), Q.log(near(Q.mul(Q.inv(b.pre.hips), b.hips))), u)))
    );
    if (a.legFix || b.legFix) {
      const z = (a.legFix || b.legFix).map(() => 0);
      f.legFix = mix(a.legFix || z, b.legFix || z, u);
    }
    if (a.calm || b.calm) f.calm = { r: lerp(a.calm?.r || 0, b.calm?.r || 0, u), l: lerp(a.calm?.l || 0, b.calm?.l || 0, u) };
    f.chest = Q.norm(
      Q.mul(Q.exp(mix(dq({ q: a.pre.chest }, { q: a.chest }), dq({ q: b.pre.chest }, { q: b.chest }), u)), f.chest)
    );
    for (const s of HANDS) {
      const z = q => q.shrug[s].map((v, k) => v - q.pre.shrug[s][k]), za = z(a), zb = z(b);
      f.shrug[s] = f.shrug[s].map((v, k) => v + za[k] + (zb[k] - za[k]) * u); // the shoulder blade that made room comes along
      f.hand[s] = move(f.hand[s], a.pre.hand[s], a.hand[s], b.pre.hand[s], b.hand[s], u);
      f.foot[s] = move(f.foot[s], a.pre.foot[s], a.foot[s], b.pre.foot[s], b.foot[s], u);
      M.phi[s][n] = lerp(R.phi[s][i], R.phi[s][j], u);
      const k = u < .5 ? a : b;
      (f.strain ||= {})[s] = k.strain?.[s] || 0;
      for (const w of ['cloth', 'cuff']) {
        const c = R[w]?.[s];
        if (c?.[i]) M[w][s].push(c[i].map((v, q) => mix(v, c[j][q], u)));
      }
    }
  });
  for (const w of ['cloth', 'cuff']) if (!M[w].r.length) M[w] = w === 'cuff' ? null : M[w];
  reglue(M, .999);
  carryLegs(M, R, at);
  soles(M);
  seat(M, true);
  if (!C.loop && M.move?.calm !== false)
    for (const s of HANDS) carryElbow(M, R, s, at);
  props(M);
}

// between the steps of the solver the calmed elbow runs on one curve as well, not on straight lines with corners
function carryElbow(M, R, s, at) {
  const { rig, A, F, pose, fps } = M, m = R.elbowCalm?.[s], w = new Float32Array(F.length);
  F.forEach((f, i) => {
    P.solveBody(rig, A, stateOf(f), pose);
    f.cq = pose.chestQ;
    (f.line ||= {})[s] = v3.norm(v3.sub(T.pt(f.hand[s], rig.hand[s].wrist), f.sh[s].S));
    if (m) {
      const k = Math.min(R.N - 1, Math.floor(at[i]));
      w[i] = lerp(m[k], m[Math.min(R.N - 1, k + 1)], at[i] - k);
    }
  });
  const { a, turn } = swivel(M, s), own = tooFast(a, fps);
  if (!m && !own) return;
  const g = a.slice();
  gauss(g, fps * (own ? .02 : .013));
  F.forEach((f, i) => { M.phi[s][i] += (g[i] - a[i]) * Math.max(w[i], own ? own[i] : 0) * turn; });
}

function seat(M, done) {
  // shoulders and reach for the final hands; `done`: the reach limit is already in the carried correction
  const { rig, A, F, pose } = M;
  F.forEach(f => {
    const st = stateOf(f);
    P.solveBody(rig, A, st, pose);
    for (const s of HANDS) {
      const g = f.hand[s], W0 = T.pt(g, rig.hand[s].wrist), arm = A.arm[s];
      let sh = P.shoulder(rig, A, st, pose, s, W0), W = W0;
      if (!done) {
        W = P.softReach(arm, sh.S, W0);
        for (let q = 0; q < 4 && W !== W0; q++) {
          sh = P.shoulder(rig, A, st, pose, s, W);
          W = P.softReach(arm, sh.S, W0);
        }
        if (W !== W0) {
          f.hand[s] = { p: v3.add(g.p, v3.sub(W, W0)), q: g.q };
          sh = P.shoulder(rig, A, st, pose, s, W);
        }
      }
      (f.sh ||= {})[s] = sh;
      (f.reach ||= {})[s] = v3.dist(sh.S, W0) / (arm.L1 + arm.L2);
    }
  });
}

// the slow drift of a captured gaze, and what it takes to bring it to where the move wants the eyes
function gazeOf(C) {
  const h = 1 / 60,
    n = Math.ceil(C.len / h) + 1,
    S = { look: [], cam: [] },
    ang = q => {
      const x = Q.rot(q, [1, 0, 0]);
      return [Math.asin(clamp(x[2], -1, 1)) / RAD, Math.atan2(x[1], x[0]) / RAD, Math.hypot(x[0], x[1])];
    };
  for (let i = 0; i < n; i++) {
    const k = C.headTurn(i * h);
    for (const c of ['look', 'cam']) S[c].push(ang(k[c]));
  }
  const R = 27, sg = 9, wt = i => C.gaze.at(clamp(i, 0, n - 1) * h)[2] + 1e-3;
  for (const c of ['look', 'cam']) {
    const a = S[c];
    S[c] = a.map((_, i) => {
      let W = 0, p = 0, y = 0;
      for (let k = -R; k <= R; k++) {
        const j = clamp(i + k, 0, n - 1), w = Math.exp(-k * k / (2 * sg * sg)) * wt(i + k);
        W += w;
        p += a[j][0] * w;
        y += (a[j][2] > .3 ? a[j][1] : 0) * w;
      }
      return [p / W, y / W];
    });
  }
  return {
    fix(c, t, q, aim) {
      const g = C.gaze.at(t), x = clamp(t / h, 0, n - 1.001), i = Math.floor(x), u = x - i, a = S[c], w = clamp(g[2], 0, 1),
        p = lerp(a[i][0], a[i + 1][0], u), y = lerp(a[i][1], a[i + 1][1], u);
      return w < 1e-3 ? q : Q.mul(Q.euler(0, (g[1] - y) * w, 0), Q.mul(q, Q.euler((g[0] - p) * w, 0, 0)));
    }
  };
}

export function stateOf(f) {
  return { root: f.R, chest: f.chest, hips: f.hips, head: f.head, eye: f.eye, shrug: f.shrug, base: f.base, knee: f.knee };
}

// ---- elbows: dynamic programming over the full move, so the choice is anatomical, clear and smooth ------
// sleeve and jacket are one seam near the shoulder: closeness there is cloth, not a collision
const ARMPIT = { .36: +(globalThis.process?.env?.PIT ?? .1), .52: 0, .68: 0, .84: 0 };

function chooseElbows(M) {
  // allowed swivel change per second in cells
  const { rig, A, F, C, fps } = M,
    K = P.SWIVELS,
    lo = -.5,
    hi = 2.35,
    ph = [...Array(K)].map((_, k) => lo + (hi - lo) * k / (K - 1)),
    n = F.length,
    step = 2.0 / ((hi - lo) / (K - 1));
  M.phi = { r: new Float32Array(n), l: new Float32Array(n) };
  const pose = M.pose, jump = Math.max(2, Math.ceil(9 / fps / ((hi - lo) / (K - 1))));
  const cost = F.map(() => ({}));
  F.forEach((f, i) => {
    const st = stateOf(f);
    P.solveBody(rig, A, st, pose);
    for (const s of HANDS) P.placeLeg(rig, A, pose, s, f.foot[s], kneeOf(M, f, s));
    const legs = legSense(rig, pose),
      Cq = pose.chestQ,
      toBind = T.mul(rig.bind[rig.idx.spine_04], T.inv(pose.g[rig.idx.spine_04]));
    for (const s of HANDS) {
      const grip = f.hand[s], W0 = T.pt(grip, rig.hand[s].wrist), arm = A.arm[s];
      let sh = P.shoulder(rig, A, st, pose, s, W0), W = P.softReach(arm, sh.S, W0);
      for (let q = 0; q < 4 && W !== W0; q++) {
        sh = P.shoulder(rig, A, st, pose, s, W);
        W = P.softReach(arm, sh.S, W0);
      }
      (f.sh ||= {})[s] = sh;
      const x = v3.norm(v3.sub(W, sh.S));
      (f.line ||= {})[s] = x;
      f.cq = Cq;
      const wB = T.pt(toBind, W), sB = T.pt(toBind, sh.S), c = new Float32Array(K), hb = f.elbow[s];
      if (W !== W0) f.hand[s] = { p: v3.add(grip.p, v3.sub(W, W0)), q: grip.q };
      f.reach = f.reach || {};
      f.reach[s] = v3.dist(sh.S, W0) / (arm.L1 + arm.L2);
      for (let k = 0; k < K; k++) {
        const p = P.pole(x, Cq, arm.side, ph[k]),
          E = P.elbow(arm, sh.S, W, p),
          hinge = v3.norm(v3.cross(p, x)),
          fD = v3.norm(v3.sub(W, E)),
          [fl, dv, tw] = P.wristAngles(rig, s, grip.q, fD, hinge);
        const sq = (v, a, b) => {
            const q = v > b ? v - b : v < a ? a - v : 0;
            return q * q;
          },
          D = x => x * RAD;
        let e = .55 * (ph[k] - .55) ** 2
          + 1.2 * fl * fl * .35
          + 30 * sq(fl, D(-48), D(52))
          + .5 * dv * dv
          + 34 * sq(dv, D(-34), D(20))
          + .12 * tw * tw
          + 16 * sq(tw, D(-72), D(68));
        // cloth clearance along the whole arm against the tailored torso
        const eB = T.pt(toBind, E);
        let mn = 9, lv = 1; // lv: how much a centimetre at the hand helps the tightest spot
        for (const u of [.0, .2, .4, .6, .8, 1]) {
          const q = v3.lerp(eB, wB, u), d = P.torsoDist(rig, ...q) - P.sleeveRadius(arm.L2 * (1 - u));
          if (d < mn) {
            mn = d;
            lv = .55 + .45 * u;
          }
        }
        for (const u of [.36, .52, .68, .84]) {
          const q = v3.lerp(sB, eB, u), d = P.torsoDist(rig, ...q) - P.sleeveRadius(arm.L2 + arm.L1 * (1 - u)) + ARMPIT[u];
          if (d < mn) {
            mn = d;
            lv = .55 * u;
          }
        }
        {
          const d1 = legs(E) - 7.2, d2 = legs(v3.lerp(E, W, .4)) - 5.4, d3 = legs(v3.lerp(sh.S, E, .7)) - 5.4;
          const d0 = Math.min(d1, d2, d3);
          if (d0 < mn) {
            mn = d0;
            lv = .6;
          }
        }
        if (mn < 1.6) e += 1.6 * (1.6 - mn) ** 2 * .5;
        if (mn < .5) e += 9 * (.5 - mn);
        f.room = f.room || {};
        (f.room[s] ||= new Float32Array(K))[k] = mn;
        ((f.lever ||= {})[s] ||= new Float32Array(K))[k] = lv;
        if (hb) e += 9 * hb[1] * (ph[k] - hb[0] * RAD) ** 2;
        if (f.elbowTo?.[s]) e += 6 * f.elbowTo[s].w * (1 - v3.dot(p, f.elbowTo[s].d));
        c[k] = e;
      }
      cost[i][s] = c;
    }
  });
  for (const s of HANDS) {
    const J = new Float32Array(n * K), B = new Int16Array(n * K);
    for (let k = 0; k < K; k++) J[k] = cost[0][s][k];
    const wv = .010 * fps / 60 * 3;
    for (let i = 1; i < n; i++)
      for (let k = 0; k < K; k++) {
        let m = 1e9, b = k;
        for (let q = Math.max(0, k - jump); q <= Math.min(K - 1, k + jump); q++) {
          const v = J[(i - 1) * K + q] + wv * (q - k) * (q - k);
          if (v < m) {
            m = v;
            b = q;
          }
        }
        J[i * K + k] = m + cost[i][s][k] * 60 / fps;
        B[i * K + k] = b;
      }
    let k = 0, m = 1e9;
    for (let q = 0; q < K; q++)
      if (J[(n - 1) * K + q] < m) {
        m = J[(n - 1) * K + q];
        k = q;
      }
    for (let i = n - 1; i >= 0; i--) {
      M.phi[s][i] = ph[k];
      k = B[i * K + k];
    }
    if (C.loop) {
      const d = M.phi[s][0] - M.phi[s][n - 1];
      for (let i = 0; i < n; i++) M.phi[s][i] += d * smooth(.55 * n, n - 1, i);
    }
    gauss(M.phi[s], fps * .055, 1, C.loop);
    if (!C.loop && M.move?.calm !== false) calmElbow(M, s);
  }
}

// An elbow swings round the line from shoulder to wrist. Where the hand passes the shoulder fast, the two references
// of pole() change over within a hundredth of a second and
// throw it round faster than a person can: there, and only there, the elbow follows a calmer curve. The swing of the
// line itself is taken out before measuring.
const ELBOW = { from: 900, to: 1300, ease: .034, near: .03 }; // degrees a second; seconds

function swivel(M, s) {
  // how far the elbow has turned round the line, frame by frame
  const { F, A } = M,
    n = F.length,
    side = A.arm[s].side,
    a = new Float32Array(n),
    at = i => P.pole(F[i].line[s], F[i].cq, side, M.phi[s][i]);
  let p = at(0);
  const x = F[0].line[s], q = P.pole(x, F[0].cq, side, M.phi[s][0] + .1), turn = Math.sign(v3.dot(v3.cross(p, q), x)) || 1;
  for (let i = 1; i < n; i++) {
    const x0 = F[i - 1].line[s],
      x = F[i].line[s],
      c = v3.cross(x0, x),
      l = v3.len(c),
      t = l > 1e-7 ? Q.rot(Q.axis(v3.mul(c, 1 / l), Math.atan2(l, v3.dot(x0, x))), p) : p,
      q = at(i);
    a[i] = a[i - 1] + Math.atan2(v3.dot(v3.cross(t, q), x), clamp(v3.dot(t, q), -1, 1));
    p = q;
  }
  return { a, turn };
}

function tooFast(a, fps) {
  // where the elbow turns faster than a person's, with room to ease in and out; null: nowhere
  const n = a.length, w = a.map((v, i) => i ? smooth(ELBOW.from, ELBOW.to, Math.abs(v - a[i - 1]) / RAD * fps) : 0);
  if (!w.some(v => v > 0)) return null;
  const r = Math.round(fps * ELBOW.near * 2), m = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let b = 0;
    for (let q = Math.max(0, i - r); q <= Math.min(n - 1, i + r); q++) b = Math.max(b, w[q]);
    m[i] = b;
  }
  return gauss(m, fps * ELBOW.near);
}

function calmElbow(M, s) {
  const { a, turn } = swivel(M, s), m = tooFast(a, M.fps);
  if (!m) return;
  const g = a.slice();
  gauss(g, M.fps * ELBOW.ease);
  const old = (M.elbowCalm ||= {})[s];
  M.elbowCalm[s] = old ? old.map((v, i) => Math.max(v, m[i])) : m;
  for (let i = 0; i < a.length; i++) M.phi[s][i] += (g[i] - a[i]) * m[i] * turn;
}

const ROOM = globalThis.ROOM || { a: .25, b: .55, k: 5, max: 14 };

function makeRoom(M) {
  const { F, C, fps, rig } = M, n = F.length, K = P.SWIVELS;
  let any = false;
  for (const s of HANDS) {
    const o = new Float32Array(n * 3), sh = new Float32Array(n), sd = s === 'r' ? 1 : -1;
    let hit = false;
    F.forEach((f, i) => {
      const k = clamp(Math.round((M.phi[s][i] + .5) / 2.85 * (K - 1)), 0, K - 1), m = f.room[s][k], w = 1 - (f.pin?.[s] || 0);
      const lv = f.lever[s][k];
      if (m < .7) sh[i] = Math.min(1.6, .9 - m) * (1 - smooth(.3, .6, lv));
      if (m < .7 && w > 0) {
        const d = (.9 - m) * 1.5 * w * smooth(ROOM.a, ROOM.b, lv), v = Q.rot(Q.mul(f.R.q, f.chest), [.55 * d, sd * .8 * d, 0]);
        for (let c = 0; c < 3; c++) o[i * 3 + c] = v[c];
        hit = true;
      }
    });
    if (sh.some(v => v > 0)) {
      // tight beside the armpit: pushing the hand away does nothing there, the shoulder blade comes forward instead
      any = true;
      const r0 = Math.round(fps * .06), g = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let b = 0;
        for (let q = Math.max(0, i - r0); q <= Math.min(n - 1, i + r0); q++) b = Math.max(b, sh[q]);
        g[i] = b;
      }
      gauss(g, fps * .05, 1, C.loop);
      F.forEach((f, i) => {
        const p = (f.scap ||= { r: 0, l: 0 }), a = clamp(p[s] + g[i] * ROOM.k, 0, ROOM.max) - p[s];
        p[s] += a;
        const z = f.shrug[s];
        f.shrug[s] = [z[0] + a * .3, z[1] + a];
      });
    }
    if (!hit) continue;
    any = true;
    const r = Math.round(fps * .05), e = new Float32Array(o.length);
    for (let i = 0; i < n; i++) {
      let b = 0, bi = i;
      for (let q = Math.max(0, i - r); q <= Math.min(n - 1, i + r); q++) {
        const l = Math.hypot(o[q * 3], o[q * 3 + 1], o[q * 3 + 2]);
        if (l > b) {
          b = l;
          bi = q;
        }
      }
      for (let c = 0; c < 3; c++) e[i * 3 + c] = o[bi * 3 + c];
    }
    gauss(e, fps * .035, 3, C.loop);
    F.forEach((f, i) => {
      f.hand[s] = { p: v3.add(f.hand[s].p, [e[i * 3], e[i * 3 + 1], e[i * 3 + 2]]), q: f.hand[s].q };
    });
  }
  return any;
}

export function gauss(a, sig, dim = 1, loop = 0) {
  const n = a.length / dim, r = Math.ceil(sig * 3), w = [];
  let S = 0;
  for (let k = -r; k <= r; k++) {
    const x = Math.exp(-k * k / (2 * sig * sig || 1e-9));
    w.push(x);
    S += x;
  }
  const o = new Float32Array(a.length);
  for (let i = 0; i < n; i++)
    for (let c = 0; c < dim; c++) {
      let v = 0;
      for (let k = -r; k <= r; k++)
        v += w[k + r] * a[(loop ? ((i + k) % (n - 1) + n - 1) % (n - 1) : clamp(i + k, 0, n - 1)) * dim + c];
      o[i * dim + c] = v / S;
    }
  a.set(o);
  return a;
}

// a hand working on the other hand's gun stays exactly on it, whatever moved the gun hand
// A hand that holds on to the other hand's gun has to stay on its arm. As a person would: the shoulder blade comes
// forward, then the chest turns, and only what is left pulls the gun in.
// side: how much the chest may also tip, against turning along the spine
const REACH = { max: .975, blade: 0, fwd: [-6, 16], up: [-6, 13], turn: 0, side: .2 };

function inReach(M, last) {
  const { rig, A, F, C, pose, fps } = M, n = F.length, K = { ...REACH, ...(M.move?.reach || {}) };
  if (!F.some(f => f.glue)) return false;
  let any = false;
  for (const step of last ? ["gun", "gun"] : [...(K.blade ? ["blade"] : []), ...(K.turn ? ["turn", "turn"] : []), "gun", "gun"])
    for (const s of HANDS) {
      reglue(M);
      const over = new Float32Array(n),
        dir = [],
        arm = A.arm[s],
        L = (arm.L1 + arm.L2) * K.max,
        at = f => {
          const st = stateOf(f);
          P.solveBody(rig, A, st, pose);
          return P.shoulder(rig, A, st, pose, s, T.pt(f.hand[s], rig.hand[s].wrist)).S;
        };
      let hit = false;
      F.forEach((f, i) => {
        const g = f.glue?.[s];
        if (!g || g.w < .02) return;
        const d = v3.sub(T.pt(f.hand[s], rig.hand[s].wrist), at(f)), l = v3.len(d);
        dir[i] = v3.mul(d, 1 / l);
        if (l > L) {
          over[i] = l - L;
          hit = true;
        }
      });
      if (!hit) continue;
      any = true;
      const r = Math.round(fps * .07), e = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        let b = 0;
        for (let q = -r; q <= r; q++) {
          const k = C.loop ? ((i + q) % (n - 1) + n - 1) % (n - 1) : clamp(i + q, 0, n - 1);
          b = Math.max(b, over[k]);
        }
        e[i] = b;
      }
      gauss(e, fps * .035, 1, C.loop);
      let ld = null;
      for (let i = 0; i < n; i++) {
        if (dir[i]) ld = dir[i];
        else dir[i] = ld;
      }
      for (let i = n - 1; i >= 0; i--) {
        if (dir[i]) ld = dir[i];
        else dir[i] = ld;
      }
      const o = other(s);
      F.forEach((f, i) => {
        const x = e[i];
        if (x < .01) return;
        const S0 = at(f), h = 2;
        // the way that brings this shoulder nearest to the gun in this very pose, found by trying each axis a little
        const best = (tries, most, W = [1, 1, 1]) => {
          const g = tries.map((q, c) => v3.dot(v3.sub(q(), S0), dir[i]) / h * W[c]),
            n2 = g.reduce((a, b) => a + b * b, 0) + .004,
            m = Math.sqrt(g.reduce((a, b) => a + b * b, 0)) * x / n2,
            k = m > 1e-6 ? most * Math.tanh(m / most) / m : 0;
          return g.map((v, c) => v * W[c] * x / n2 * k);
        };
        if (step === 'blade') {
          const z = f.shrug[s],
            y = [0, 1].map(c => () => at({ ...f, shrug: { ...f.shrug, [s]: z.map((v, q) => v + (q === c ? h : 0)) } })),
            d = best(y, K.blade);
          f.shrug[s] = [z[0] + d[0], z[1] + d[1]].map((v, c) => {
            const [a, b] = c ? K.fwd : K.up, m = z[c];
            return clamp(v, Math.min(a, m), Math.max(b, m));
          });
        } else if (step === 'turn') {
          const y = [0, 1, 2].map(
              c => () => at({ ...f, chest: Q.mul(f.chest, Q.exp([0, 1, 2].map(q => q === c ? h * RAD : 0))) })
            ),
            d = best(y, K.turn * .6, [K.side, K.side, 1]);
          f.chest = Q.norm(Q.mul(f.chest, Q.exp(d.map(v => v * RAD))));
        } else f.hand[o] = { p: v3.mad(f.hand[o].p, dir[i], -x), q: f.hand[o].q };
      });
    }
  reglue(M);
  return any;
}

function reglue(M, min = 0) {
  const { F, C, lib } = M;
  for (const f of F)
    for (const s in f.glue || {}) {
      const g = f.glue[s];
      if (g.w < min) continue;
      const o = other(s), h = lib.hold[C.gunIn[o]][o], G = T.mul(f.hand[o], { p: h.p, q: h.q || E(h.e) });
      const now = f.hand[s];
      // a hold that fades counts once, however often the solver asks: the hand without the hold is remembered, and what the
      // steps since then did to it is added there. Pulling again and again held on until the last picture and then let go
      // with a jump
      const free = g.out && g.w < .999
        ? { p: v3.add(g.free.p, v3.sub(now.p, g.out.p)), q: Q.norm(Q.mul(Q.mul(now.q, Q.inv(g.out.q)), g.free.q)) }
        : now;
      g.free = free;
      g.out = f.hand[s] = T.lerp(free, T.mul(G, g.rel), g.w);
    }
}

// ---- props ---------------------------------------------------------------------------------------
export function props(M) {
  const { C, F, rig, lib } = M,
    at60 = k => M.ref ? M.ref.F[clamp(k, 0, M.ref.N - 1)] : F[clamp(Math.round(k * M.fps / GRID) - M.i0, 0, F.length - 1)],
    hold = (kind, s) => {
      const h = lib.hold?.[kind]?.[s];
      return h ? { p: h.p, q: h.q || E(h.e) } : T.id();
    };
  // guns before their magazines
  const ids = Object.keys(C.props).sort((a, b) => (C.props[a].part ? 1 : 0) - (C.props[b].part ? 1 : 0));
  for (const id of ids) {
    const pr = C.props[id], keys = pr.keys;
    const frame = (f, at) => at === 'r' || at === 'l'
      ? T.mul(f.hand[at], hold(pr.kind, at))
      : at === 'handR' ? f.hand.r
      : at === 'handL' ? f.hand.l
      : at === 'view' ? f.V
      : at === 'root' ? f.R
      : at === 'world' ? T.id()
      : at === 'chest' ? f.G.chest
      : f.prop?.[at] || f.V;
    const res = (f, k) => T.mul(frame(f, k.at), { p: k.p || z3, q: k.q || E(k.e) });
    const relAt = (s, tau) => {
        const r = lib.release[pr.kind],
          h = lib.hold[pr.kind].r,
          X0 = { p: h.p, q: E(h.e) },
          c = lib.center[pr.kind],
          g = Q.rot(Q.inv(Q.euler(10, 0, r.roll)), [0, 0, -981]),
          q = Q.mul(X0.q, Q.exp(v3.mul(r.w, tau))),
          cp = v3.add(v3.add(T.pt(X0, c), v3.mul(Q.rot(X0.q, r.v), tau)), v3.mul(g, .5 * tau * tau)),
          X = { p: v3.sub(cp, Q.rot(q, c)), q };
        return s === 'r' ? X : { p: [X.p[0], -X.p[1], X.p[2]], q: [-X.q[0], X.q[1], -X.q[2], X.q[3]] };
      },
      RT = .17;
    F.forEach((f, i) => {
      f.prop = f.prop || {};
      let j = 0;
      while (j < keys.length - 1 && keys[j + 1].t <= f.t + 1e-6) j++;
      const a = keys[j], b = keys[j + 1];
      let X;
      if (a.at === 'drop' && a.rel) {
        // leaves the hand along the solved route, then falls
        const s = keys[j - 1].at, dt = f.t - a.t;
        // one frame solved alone, for the preview: where it fell is not known yet
        if (dt <= RT) X = T.mul(f.hand[s], relAt(s, dt));
        else if (!M.ref && i < 2) X = { ...T.mul(f.hand[s], relAt(s, RT)), hide: true };
        else {
          const rate = M.ref ? GRID : M.fps,
            k1 = Math.max(1, Math.floor((a.t + RT) * rate + 1e-6)),
            i1 = M.ref ? k1 : clamp(k1, M.i0 + 1, i + M.i0 - 1),
            seen = k => M.ref ? at60(k) : F[k - M.i0],
            A1 = seen(i1).prop[id],
            A0 = seen(i1 - 1).prop[id],
            c = lib.center[pr.kind],
            u = f.t - seen(i1).t,
            c1 = T.pt(A1, c),
            v = v3.mul(v3.sub(c1, T.pt(A0, c)), rate),
            w = v3.mul(Q.log(Q.mul(Q.inv(A0.q), A1.q)), rate),
            q = Q.mul(A1.q, Q.exp(v3.mul(w, u))),
            cp = v3.add(v3.mad(c1, v, u), [0, 0, -490.5 * u * u]);
          X = { p: v3.sub(cp, Q.rot(q, c)), q };
          if (cp[2] < f.R.p[2] - 30) X.hide = true;
        }
      } else if (b && b.catch && f.t > b.t - RT) X = T.mul(f.hand[b.at], relAt(b.at, b.t - f.t));
      else if (a.at === 'free' || a.at === 'drop') {
        const i0 = Math.round(a.t * GRID),
          prev = keys[j - 1] || a,
          P0 = res(at60(i0), { ...prev, ...(a.p ? { p: a.p, e: a.e } : {}) }),
          dt = f.t - a.t;
        if (a.at === 'free' && b) {
          const i1 = Math.round(b.t * GRID),
            ic = Math.round((b.t - RT) * GRID),
            P1 = b.catch ? T.mul(at60(ic).hand[b.at], relAt(b.at, RT)) : res(at60(i1), b),
            Td = b.t - (b.catch ? RT : 0) - a.t,
            u = clamp(dt / Td, 0, 1),
            g = (a.g ?? 981) * .5 * Td * Td,
            turn = a.spin || z3,
            sp = u;
          X = {
            p: v3.add(v3.lerp(P0.p, P1.p, u), [0, 0, g * u * (1 - u)]),
            q: Q.mul(Q.mul(P0.q, Q.exp(v3.mul(Q.log(Q.mul(Q.inv(P0.q), P1.q)), sp))), Q.exp(v3.mul(turn, 2 * Math.PI * sp)))
          };
          const c = lib.center?.[pr.kind] || z3, q0 = Q.slerp(P0.q, P1.q, u);
          X.p = v3.add(X.p, v3.sub(Q.rot(q0, c), Q.rot(X.q, c)));
        } else {
          const im = Math.max(0, i0 - 1),
            Pm = res(at60(im), prev),
            v = v3.mul(v3.sub(P0.p, Pm.p), i0 > im ? GRID * (a.inh ?? .8) : 0),
            v0 = v3.add(a.vw ? v3.mul(v, .5) : v, a.vw ? Q.rot(at60(i0).R.q, a.vw) : Q.rot(P0.q, a.v || [0, 0, -40])),
            w = a.w || [1, 4, 0],
            c = lib.center?.[pr.kind] || z3,
            q = Q.mul(P0.q, Q.exp(v3.mul(w, dt))),
            c0 = T.pt(P0, c),
            cp = v3.add(v3.add(c0, v3.mul(v0, dt)), [0, 0, -490 * dt * dt]);
          X = { p: v3.sub(cp, Q.rot(q, c)), q };
          if (cp[2] < 2 + f.R.p[2]) X.hide = dt > 1.2;
        }
      } else if (b && b.at !== 'free' && b.at !== 'drop' && !(a.at === b.at && !a.p && !b.p && !a.e && !b.e) && !a.hold) {
        const u = b.snap
          ? (f.t >= b.t ? 1 : 0)
          : (
            a.ease === 'lin'
              ? (f.t - a.t) / (b.t - a.t)
              : a.ease === 'in' ? ((f.t - a.t) / (b.t - a.t)) ** 2
              : minjerk((f.t - a.t) / (b.t - a.t))
          );
        X = T.lerp(res(f, a), res(f, b), u);
      } else X = res(f, a);
      if (a.hide || (pr.part && a.at === pr.of && f.prop[pr.of]?.hide)) X = { ...X, hide: true };
      X.key = j;
      f.prop[id] = X; // a magazine in a gun is hidden with that gun
      if (pr.slide) {
        let sl = 0;
        for (const e of C.events)
          if (
            (e.type === 'fire' && (e.hand || 'r') === (a.at === 'l' ? 'l' : 'r') && (e.prop ? e.prop === id : true))
              || (e.type === 'slide' && e.prop === id)
          ) {
            const x = f.t - e.t;
            if (x >= 0 && x < .12) sl = Math.max(sl, x < .022 ? x / .022 : x < .04 ? 1 : 1 - smooth(.04, .095, x));
          }
        for (const k of pr.lock || []) if (f.t >= k[0] && f.t < k[1]) sl = Math.max(sl, 1 - smooth(k[1] - .03, k[1], f.t));
        // racked by hand
        if (pr.kind === 'pistol' && C.pump.t.length && a.at === (pr.hand || 'r'))
          sl = Math.max(sl, clamp(C.pump.at(f.t)[0], 0, 1));
        X.slide = sl;
      }
    });
  }
}

// ---- cloth: sleeve rings trail the arm on their own springs --------------------------------------
function clothLag(M) {
  const { F, rig, A, C, fps } = M, n = F.length, g = C.phys.cloth;
  M.cloth = { r: [], l: [] };
  if (!g) return;
  const rings = rig.ringS.length, pose = M.pose;
  for (const s of HANDS) {
    const path = [];
    for (let i = 0; i < n; i++) {
      poseFrame(M, i, pose, true);
      path.push(A.arm[s].rings.map(b => pose.g[b].p.slice()));
    }
    const amp = rig.ringS.map(x => 1.15 * smooth(1.5, 11, x) * (1 - smooth(40, 52, x))),
      off = path.map(() => amp.map(() => [0, 0, 0]));
    for (let k = 0; k < rings; k++) {
      if (!amp[k]) continue;
      const S = new Spring(6.2 - k * .1, .42), dt = 1 / fps / 4;
      for (let i0 = C.loop ? 1 - n : 0; i0 < n; i0++) {
        const i = i0 < 0 ? i0 + n - 1 : i0,
          a = i > 0 && i < n - 1
            ? [0, 1, 2].map(c => (path[i + 1][k][c] - 2 * path[i][k][c] + path[i - 1][k][c]) * fps * fps)
            : z3,
          al = Math.min(1, 3200 / (v3.len(a) + 1)),
          f = v3.add(v3.mul(a, -.30 * al), [0, 0, -120]);
        for (let q = 0; q < 4; q++) S.step(dt, null, f);
        const l = v3.len(S.x), m = amp[k];
        off[i][k] = v3.mul(S.x, g * m * (l > 1e-6 ? Math.tanh(l / 1.6) / l : 0));
      }
    }
    M.cloth[s] = off;
  }
}

export function poseFrame(M, i, pose = M.pose, noCloth) {
  const { rig, A, F } = M, f = F[i], st = stateOf(f);
  P.solveBody(rig, A, st, pose);
  f.grip = f.grip || {};
  for (const s of HANDS) {
    f.grip[s] = P.placeArm(
      rig,
      A,
      st,
      pose,
      s,
      f.hand[s],
      M.phi[s][i],
      f.sh[s],
      { exact: true, ...(noCloth ? {} : { cloth: M.cloth?.[s]?.[i], cuff: M.cuff?.[s]?.[i] }) }
    );
    P.applyFingers(rig, A, pose, s, f.fingers[s]);
    P.placeLeg(rig, A, pose, s, f.foot[s], kneeOf(M, f, s), f.toe?.[s]);
  }
  return pose;
}

export { finishPose };
