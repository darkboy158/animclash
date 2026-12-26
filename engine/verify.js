// Independent proof: every body part and prop against every other, exact triangles, every sampled frame.
import { Body, collide, triTri, nearest, triNormal } from './collide.js';
import { skin, newPose } from './rig.js';
import { poseFrame } from './bake.js';
import { propParts } from './props.js';
import { v3, Q, T, toMat, matMul } from './math.js';
import { solids } from './setpieces.js';

export class RigidBody {
  constructor(name, m) {
    this.name = name;
    this.b = new Body(name, m.F, m.P);
  }
}

export function collideRigid(R, X, O, visit, skip, max = 1e9) {
  // R static mesh placed by X, O any body in world
  const B = R.b,
    q = X.q,
    m = [Q.rot(q, [1, 0, 0]), Q.rot(q, [0, 1, 0]), Q.rot(q, [0, 0, 1])],
    a = m.map(c => c.map(Math.abs)),
    st = [0, 0],
    bb = new Float64Array(6),
    P = B.P,
    V = new Float64Array(9),
    OB = O.B;
  let n = 0;
  const box = i => {
    const o = i * 6, cx = (B.B[o] + B.B[o + 3]) / 2, cy = (B.B[o + 1] + B.B[o + 4]) / 2, cz = (B.B[o + 2] + B.B[o + 5]) / 2,
      ex = B.B[o + 3] - cx, ey = B.B[o + 4] - cy, ez = B.B[o + 5] - cz;
    for (let k = 0; k < 3; k++) {
      const c = X.p[k] + m[0][k] * cx + m[1][k] * cy + m[2][k] * cz, e = a[0][k] * ex + a[1][k] * ey + a[2][k] * ez + 1e-6;
      bb[k] = c - e;
      bb[k + 3] = c + e;
    }
  };
  while (st.length) {
    const j = st.pop(), i = st.pop(), o = j * 6;
    box(i);
    if (bb[0] > OB[o + 3] || OB[o] > bb[3] || bb[1] > OB[o + 4] || OB[o + 1] > bb[4] || bb[2] > OB[o + 5] || OB[o + 2] > bb[5])
      continue;
    const la = B.L[i] < 0, lb = O.L[j] < 0;
    if (la && lb) {
      for (let s = B.S[i]; s < B.E[i]; s++) {
        const t = B.order[s];
        for (let k = 0; k < 3; k++) {
          const v = B.F[t * 3 + k] * 3, x = P[v], y = P[v + 1], z = P[v + 2];
          for (let c = 0; c < 3; c++) V[k * 3 + c] = X.p[c] + m[0][c] * x + m[1][c] * y + m[2][c] * z;
        }
        for (let e = O.S[j]; e < O.E[j]; e++) {
          const u = O.order[e];
          if (skip && skip(u)) continue;
          if (triTri(V, 0, 3, 6, O.P, O.F[u * 3] * 3, O.F[u * 3 + 1] * 3, O.F[u * 3 + 2] * 3)) {
            n++;
            if (visit) visit(t, u);
            if (n >= max) return n;
          }
        }
      }
      continue;
    }
    if (lb || (!la && B.E[i] - B.S[i] >= O.E[j] - O.S[j])) st.push(B.L[i], j, B.R[i], j);
    else st.push(i, O.L[j], i, O.R[j]);
  }
  return n;
}

export const PARTS = [
  'hand_r', 'hand_l', 'sleeve_r', 'sleeve_l', 'jacket', 'collar', 'shoulder_r', 'shoulder_l', 'trousers', 'shoes'
];
const TORSO = new Set(['jacket', 'collar', 'shoulder_r', 'shoulder_l']), LENS = 4; // cm
// Skin in full precision, like the guns: rounded to single precision, it sits on a coarser grid the further he has
// run, and a hair's breadth flips.
const one = new Float64Array(12),
  finish = (rig, pose) => {
    for (let i = 0; i < rig.n; i++) {
      toMat(pose.g[i], one, 0, pose.scale[i]);
      matMul(one, 0, rig.inv, i * 12, pose.mats, i * 12);
    }
  };

export class Verifier {
  constructor(M) {
    this.M = M;
    this.solids = solids(M.C?.move || M.move);
    const rig = this.rig = M.rig;
    this.pose = newPose(rig);
    this.pose.mats = new Float64Array(rig.n * 12);
    this.b = {};
    this.V = {};
    for (const n of PARTS) {
      const m = rig.byName[n];
      if (!m) continue;
      this.V[n] = new Float64Array(m.P.length);
      this.b[n] = new Body(n, m.F, m.P);
    }
    this.rigid = {};
    for (const m of rig.meshes) if (m.prop) this.rigid[m.name] = new RigidBody(m.name, m);
    // rest-space centroids: neighbours that already touch in the sculpt are not collisions
    const cen = n => {
        const m = rig.byName[n], c = new Float32Array(m.F.length);
        for (let t = 0; t < m.F.length; t += 3)
          for (let k = 0; k < 3; k++) c[t + k] = (m.P[m.F[t] * 3 + k] + m.P[m.F[t + 1] * 3 + k] + m.P[m.F[t + 2] * 3 + k]) / 3;
        return c;
      },
      near = (c, d) => (a, b) => (c[a * 3] - c[b * 3]) ** 2
        + (c[a * 3 + 1] - c[b * 3 + 1]) ** 2
        + (c[a * 3 + 2] - c[b * 3 + 2]) ** 2
        < d * d;
    this.self = {};
    const share = n => {
      const m = rig.byName[n], F = m.F, I = m.PID;
      return (a, b) => {
        a *= 3;
        b *= 3;
        for (let i = 0; i < 3; i++)
          for (let j = 0; j < 3; j++) if (I[F[a + i]] === I[F[b + j]]) return true;
        return false;
      };
    };
    for (const s of ['r', 'l'])
      for (const [k, d] of [['hand_', 1.0], ['sleeve_', 2.2]]) {
        const c = near(cen(k + s), d), q = share(k + s);
        this.self[k + s] = (a, b) => c(a, b) || q(a, b);
      }
    // sewn seams: the top of the sleeve belongs to the jacket shoulder
    const ringOf = {};
    rig.bones.forEach((b, i) => {
      const m = /^sleeve_(\d+)/.exec(b);
      if (m) ringOf[i] = rig.ringS[+m[1]];
    });
    this.seam = {};
    for (const s of ['r', 'l']) {
      const m = rig.byName['sleeve_' + s], u = new Uint8Array(m.F.length / 3);
      for (let t = 0; t < u.length; t++) {
        let x = 0;
        for (let k = 0; k < 3; k++) {
          const v = m.F[t * 3 + k] * 4;
          for (let j = 0; j < 4; j++) x += (ringOf[m.BI[v + j]] || 0) * m.BW[v + j] / 3;
        }
        u[t] = x > 41 ? 1 : 0;
      }
      this.seam[s] = u;
    }
    // legs: which limb each triangle belongs to; cloth within FOLD cm of itself in the sculpt may crease at a joint
    const FOLD = 6, CREASE = 7;
    this.limb = {};
    this.legs = {};
    const LB = rig.bones.map(b => /^(calf|foot|ball|ik_foot|leg_0[0-8])/.test(b) ? 2 : /^(thigh_[^h]|leg_)/.test(b) ? 1 : 0),
      SB = rig.bones.map(b => b.endsWith('_r') ? 1 : b.endsWith('_l') ? 2 : 0),
      CC = {};
    for (const n of ['trousers', 'shoes', 'jacket']) {
      const m = rig.byName[n];
      if (!m) continue;
      CC[n] = cen(n);
      const u = this.limb[n] = new Uint8Array(m.F.length / 3);
      for (let t = 0; t < u.length; t++) {
        const v = m.F[t * 3] * 4;
        let b = 0, w = -1;
        for (let j = 0; j < 4; j++)
          if (m.BW[v + j] > w) {
            w = m.BW[v + j];
            b = m.BI[v + j];
          }
        u[t] = LB[b] ? LB[b] * 10 + SB[b] : 0;
      }
    }
    const pair = (a, b, d) => near2(CC[a], CC[b], d),
      near2 = (c, d, r) => (x, y) => (c[x * 3] - d[y * 3]) ** 2
        + (c[x * 3 + 1] - d[y * 3 + 1]) ** 2
        + (c[x * 3 + 2] - d[y * 3 + 2]) ** 2
        < r * r;
    for (const [a, b] of [['trousers', 'trousers'], ['shoes', 'trousers'], ['trousers', 'jacket'], ['shoes', 'jacket']])
      this.legs[a + " " + b] = pair(a, b, a === b ? CREASE : FOLD);
    this.legs['shoes shoes'] = (x, y) => this.limb.shoes[x] === this.limb.shoes[y];
  }

  // a magazine may only share space with its gun while it sits on the insertion line; anywhere else it is tested like
  // any prop
  // sliding along the grip
  inWell(m, g) {
    const S = this.M.lib.hold.mag?.seat;
    if (!m.mesh.startsWith('mag') || !S) return false;
    const q = T.mul(T.inv(S), T.mul(T.inv(this.gunOf(g)), m.t));
    return Math.hypot(q.p[1], q.p[2]) < .15 && q.p[0] > -12.8 && q.p[0] < .3 && Math.abs(q.q[3]) > .9997;
  }

  gunOf(g) {
    const x = this.M.F[this.fi].prop[g.id];
    return x;
  }

  // a joint that jumps: it turns or travels far more in this one step than in the steps before and after. Every single
  // picture can be clean and the motion still broken
  joints(i) {
    if (this.JM !== this.M) {
      this.JM = this.M;
      this.J = new Map();
      this.jp = newPose(this.rig);
    }
    let a = this.J.get(i);
    if (a) return a;
    const { M, rig, jp } = this;
    if (M.posed) M.posed(i, jp);
    else poseFrame(M, i, jp);
    a = new Float32Array(rig.n * 7 + 7);
    const e = M.F[i].cam.p;
    a.set(M.F[i].cam.q, rig.n * 7); // the last entry is the camera's own turn
    for (let k = 0; k < rig.n; k++) {
      const g = jp.g[k], p = rig.parent[k], q = p < 0 ? g.q : Q.mul(Q.inv(jp.g[p].q), g.q), x = v3.sub(g.p, e);
      a.set(q, k * 7);
      a.set(x, k * 7 + 4);
    }
    this.J.set(i, a);
    if (this.J.size > 12) this.J.delete(this.J.keys().next().value);
    return a;
  }

  jumps(i) {
    const { M, rig } = this, h = Math.max(1, Math.round(M.fps / 240));
    if (i < 2 * h || i + h >= M.N) return [];
    // at 60 a hard blow is over in a frame or two, so only real flips count there; the proof runs at 240
    const a = [i - 2 * h, i - h, i, i + h].map(x => this.joints(x)),
      fine = M.fps >= 200,
      slow = Math.max(1, 60 / M.fps),
      LT = fine ? 4 : 35 * slow,
      LC = fine ? 1.2 : 22 * slow,
      best = {};
    for (let k = 0; k <= rig.n; k++) {
      const o = k * 7,
        turn = (p, q) => 2
          * Math.acos(Math.min(1, Math.abs(p[o] * q[o] + p[o + 1] * q[o + 1] + p[o + 2] * q[o + 2] + p[o + 3] * q[o + 3])))
          * 57.2958,
        go = (p, q) => Math.hypot(p[o + 4] - q[o + 4], p[o + 5] - q[o + 5], p[o + 6] - q[o + 6]),
        d = [0, 1, 2].map(j => turn(a[j], a[j + 1])),
        m = [0, 1, 2].map(j => go(a[j], a[j + 1])),
        t = d[1] - Math.max(d[0], d[2]),
        c = m[1] - Math.max(m[0], m[2]),
        w = Math.max(t / LT, c / LC);
      if (w > 1) {
        const bn = rig.bones[k] || 'camera', s = bn.slice(-2);
        if (!best[s] || w > best[s].w)
          best[s] = { w, a: bn, b: 'jump', n: Math.round(w * 40), k, turn: +d[1].toFixed(1), cm: +m[1].toFixed(1) };
      }
    }
    return Object.values(best).map(({ w, k, ...x }) => ({ ...x, at: (this.jp.g[k]?.p || M.F[i].cam.p).map(v => +v.toFixed(1)) }));
  }

  frame(i, opt = {}) {
    this.fi = i;
    const { M, rig, pose, b, V, rigid } = this, f = M.F[i], out = opt.arms ? [] : this.jumps(i);
    if (M.posed) M.posed(i, pose);
    else poseFrame(M, i, pose);
    finish(rig, pose);
    for (const n in b) {
      skin(rig.byName[n], pose.mats, V[n]);
      b[n].refit(V[n]);
    }
    // a hand that sits further out than its arm is long: nothing touches, and it is still wrong. Counted in tenths of a
    // millimetre
    for (const s of ['r', 'l']) {
      const k = rig.idx['hand_' + s],
        e = rig.idx['lowerarm_' + s],
        w = pose.g[k].p,
        gap = v3.dist(w, pose.g[e].p) - v3.dist(rig.bind[k].p, rig.bind[e].p);
      if (gap > .15) out.push({ a: 'hand_' + s, b: 'arm too short', n: Math.round(gap * 100), at: w.map(v => +v.toFixed(1)) });
    }
    const add = (A, B, n, body, tris) => {
      if (!n) return;
      let c = [0, 0, 0], k = 0;
      for (const t of tris.slice(0, 400)) {
        const v = body.F[t * 3] * 3;
        c[0] += body.P[v];
        c[1] += body.P[v + 1];
        c[2] += body.P[v + 2];
        k++;
      }
      out.push({ a: A, b: B, n, at: c.map(x => +(x / k).toFixed(1)) });
    };
    const test = (A, B, skip) => {
      if (!b[A] || !b[B]) return;
      const h = [];
      const n = collide(b[A], b[B], (x, y) => h.push(x), skip);
      add(A, B, n, b[A], h);
    };
    test('hand_r', 'hand_l');
    // opt.arms: a quick look for ranking trial changes, never for a verdict
    for (const [s, o] of [['r', 'l'], ['l', 'r']]) {
      test('hand_' + s, 'sleeve_' + o);
      test('hand_' + s, 'sleeve_' + s);
      for (const n of ['jacket', 'collar', 'shoulder_r', 'shoulder_l']) test('hand_' + s, n);
      test('hand_' + s, 'trousers');
      test('hand_' + s, 'shoes');
      const sm = this.seam[s];
      test('sleeve_' + s, 'jacket', x => sm[x]);
      test('sleeve_' + s, 'collar', x => sm[x]);
      test('sleeve_' + s, 'shoulder_' + o);
      test('sleeve_' + s, 'trousers');
      if (!opt.arms) {
        test('hand_' + s, 'hand_' + s, this.self['hand_' + s]);
        test('sleeve_' + s, 'sleeve_' + s, this.self['sleeve_' + s]);
      }
    }
    test('sleeve_r', 'sleeve_l');
    for (const s of ['r', 'l']) test('sleeve_' + s, 'shoes');
    if (!opt.arms)
      for (const k in this.legs) {
        const [A, B] = k.split(' ');
        test(A, B, this.legs[k]);
      }
    const parts = [];
    for (const [id, x] of Object.entries(f.prop || {})) {
      if (x.hide) continue;
      const pr = M.C.props[id], at = pr.keys[x.key].at;
      for (const q of propParts(pr.kind, x, x.slide || 0, f.trigger?.[at] || 0, pr.left))
        parts.push({ id, mesh: q.mesh, t: q.t, own: pr.of || null, seated: at });
    }
    for (const p of parts)
      for (const n in b) {
        const h = [], c = collideRigid(rigid[p.mesh], p.t, b[n], (x, y) => h.push(y));
        add(p.id + ':' + p.mesh, n, c, b[n], h);
      }
    for (let x = 0; x < parts.length; x++)
      for (let y = x + 1; y < parts.length; y++) {
        const p = parts[x], q = parts[y];
        if (p.id === q.id || (p.own === q.id && this.inWell(p, q)) || (q.own === p.id && this.inWell(q, p))) continue;
        const rel = T.mul(T.inv(q.t), p.t), c = collideRigid(rigid[p.mesh], rel, rigid[q.mesh].b, null, null, 500);
        if (c) out.push({ a: p.id + ':' + p.mesh, b: q.id + ':' + q.mesh, n: c, at: p.t.p.map(v => +v.toFixed(1)) });
      }
    if (opt.arms) return { i, t: f.t, hits: out };
    // the ground: nothing but the soles may press into it (3 mm of sole give)
    if (!M.C.nofloor) {
      const fl = f.floor;
      for (const n in b) {
        const P = V[n], tol = n === 'shoes' ? .3 : .05;
        let lo = 0, c = 0, at = null;
        for (let k = 2; k < P.length; k += 3) {
          const d = fl - P[k];
          if (d > tol) {
            c++;
            if (d > lo) {
              lo = d;
              at = [P[k - 2], P[k - 1], P[k]];
            }
          }
        }
        if (c) out.push({ a: n, b: 'floor', n: c, at: at.map(x => +x.toFixed(1)), deep: +lo.toFixed(2) });
      }
    }
    // set pieces: nothing goes into a counter or a wall, and a gun or a hand can not hide completely inside one either
    for (const S of this.solids) {
      for (const n in b) {
        const give = n === 'shoes' ? .3 : .05,
          w = S.inside(V[n], give),
          h = [],
          c = collideRigid(S.body(give), S.X, b[n], (x, y) => h.push(y));
        if (w.n) out.push({ a: n, b: S.name, n: w.n + c, at: w.at.map(x => +x.toFixed(1)), deep: +w.deep.toFixed(2) });
        else add(n, S.name, c, b[n], h);
      }
      for (const p of parts) {
        const B = S.body(.05),
          c = collideRigid(rigid[p.mesh], T.mul(S.inv, p.t), B.b, null, null, 500),
          P = rigid[p.mesh].b.P,
          d = S.depth(...T.pt(p.t, [P[0], P[1], P[2]]));
        if (c || d > .05) out.push({ a: p.id + ':' + p.mesh, b: S.name, n: c || 1, at: p.t.p.map(v => +v.toFixed(1)) });
      }
    }
    // the camera: the performer's own torso never rises into the frame, and no part of the body comes inside the lens
    // f.view: the eye as the running game really had it, and how far the coat has stepped out of the picture there
    // (tools/from_copy.mjs)
    const e = f.cam.p;
    {
      for (const n in b) {
        // the game does not draw it without the jacket
        if (n === 'belt' && f.view && (f.view.belt === false || Math.hypot(...f.view.give) > 3)) continue;
        // the arms hang on the view and keep the eye of the clip
        const own = f.view && !/^(hand|sleeve|shoulder)_/.test(n),
          eye = own ? f.view : f.cam,
          e = eye.p,
          X = Q.rot(eye.q, [1, 0, 0]),
          Y = Q.rot(eye.q, [0, 1, 0]),
          Z = Q.rot(eye.q, [0, 0, 1]),
          tx = Math.tan((eye.fov || M.move.fov || 76) * Math.PI / 360),
          ty = tx * 9 / 16;
        // looking down at your own chest is fine
        const P = V[n],
          torso = TORSO.has(n) && X[2] > -.5,
          give = own && (n === 'jacket' || n === 'collar') ? f.view.give : [0, 0, 0];
        let c = 0, at = null, up = -9;
        for (let k = 0; k < P.length; k += 3) {
          const x = P[k] - e[0] + give[0], y = P[k + 1] - e[1] + give[1], z = P[k + 2] - e[2] + give[2],
            dd = x * x + y * y + z * z;
          if (dd > (torso ? 2500 : LENS * LENS)) continue;
          const w = x * X[0] + y * X[1] + z * X[2];
          if (torso && own && w < 0) continue; // cloth behind the eye is not drawn
          const u = x * Y[0] + y * Y[1] + z * Y[2], v = x * Z[0] + y * Z[1] + z * Z[2];
          // what steps out of the picture is judged by the picture alone
          if ((dd < LENS * LENS && !(torso && own)) || (torso && w > .5 && Math.abs(u) < w * tx && v > -.8 * w * ty)) {
            c++;
            if (w > .5 && v / w / ty > up || !at) {
              up = Math.max(up, w > .5 ? v / w / ty : -9);
              at = [P[k], P[k + 1], P[k + 2]];
            }
          }
        }
        if (c) out.push({ a: n, b: 'camera', n: c, at: at.map(x => +x.toFixed(1)) });
      }
    }
    let near = 1e9, who = '';
    for (const n of ['hand_r', 'hand_l', 'sleeve_r', 'sleeve_l']) {
      const P = V[n];
      for (let k = 0; k < P.length; k += 9) {
        const d = (P[k] - e[0]) ** 2 + (P[k + 1] - e[1]) ** 2 + (P[k + 2] - e[2]) ** 2;
        if (d < near) {
          near = d;
          who = n;
        }
      }
    }
    return { i, t: f.t, hits: out, eye: Math.sqrt(near), who };
  }
}
