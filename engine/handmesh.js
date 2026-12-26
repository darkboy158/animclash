// A single hand evaluated in its own grip space, split into palm and digits, for grip solving and contact tests.
import { T, Q, v3 } from './math.js';
import { newPose, finishPose, skin, FINGERS } from './rig.js';
import { applyFingers } from './performer.js';
import { Body } from './collide.js';

export class HandMesh {
  constructor(rig, A, s) {
    this.rig = rig;
    this.A = A;
    this.s = s;
    const m = this.m = rig.byName['hand_' + s];
    this.pose = newPose(rig);
    this.V = new Float32Array(m.P.length);
    this.N = new Float32Array(m.P.length);
    this.I = new Float32Array(m.P.length);
    // 0 palm, 1..5 digits
    const nv = m.P.length / 3, part = this.part = new Uint8Array(nv), unit = this.unit = new Uint8Array(nv);
    for (let v = 0; v < nv; v++) {
      const w = new Float32Array(24);
      for (let k = 0; k < 4; k++) {
        const b = rig.bones[m.BI[v * 4 + k]], x = m.BW[v * 4 + k];
        if (!x) continue;
        const d = FINGERS.findIndex(f => b.startsWith(f)), u = /_0(\d)(_half)?_/.exec(b);
        if (d < 0 || !u) w[0] += x;
        else w[1 + d * 4 + (u[2] ? +u[1] - 1 : +u[1])] += x;
      }
      let b = 0;
      for (let k = 1; k < 24; k++) if (w[k] > w[b]) b = k;
      if (b) {
        const d = (b - 1) >> 2, u = (b - 1) & 3;
        if (u) {
          part[v] = d + 1;
          unit[v] = u;
        }
      }
    }
    const T3 = m.F.length / 3, sets = [[], [], [], [], [], []];
    this.tpart = new Uint8Array(T3);
    this.tunit = new Uint8Array(T3);
    for (let t = 0; t < T3; t++) {
      const a = m.F[t * 3], b = m.F[t * 3 + 1], c = m.F[t * 3 + 2], p = Math.max(part[a], part[b], part[c]);
      this.tpart[t] = p;
      this.tunit[t] = Math.max(unit[a], unit[b], unit[c]);
      sets[p].push(a, b, c);
    }
    this.sets = sets.map(x => Uint32Array.from(x));
    this.set([...Array(21)].fill(0));
    this.bodies = this.sets.map((F, k) => new Body(k ? FINGERS[k - 1] : 'palm', F, this.I));
    this.bunit = this.sets.map(
      F => Uint8Array.from({ length: F.length / 3 }, (_, t) => Math.max(unit[F[t * 3]], unit[F[t * 3 + 1]], unit[F[t * 3 + 2]]))
    );
  }

  set(f, inflate = 0, off = null, bend = null) {
    // bend: wrist [palm-ward, thumb-ward, roll] degrees // off: rigid transform applied to the hand
    const { rig, A, s, pose, m } = this,
      h = rig.idx['hand_' + s],
      H = off ? T.mul(off, rig.hand[s].boneFromGrip) : rig.hand[s].boneFromGrip;
    pose.g[h] = H;
    const tw = rig.idx['lowerarm_twist_01_' + s];
    pose.g[tw] = T.mul(H, T.mul(T.inv(rig.bind[h]), rig.bind[tw]));
    if (bend) {
      const sd = s === 'r' ? 1 : -1,
        q = Q.mul(
          Q.axis([0, 0, 1], -bend[0] * sd / 57.2958),
          Q.mul(Q.axis([0, 1, 0], bend[1] / 57.2958), Q.axis([1, 0, 0], bend[2] * sd / 57.2958))
        ),
        w = off ? T.pt(off, rig.hand[s].wrist) : rig.hand[s].wrist,
        g = pose.g[tw];
      pose.g[tw] = { p: v3.add(w, Q.rot(q, v3.sub(g.p, w))), q: Q.mul(q, g.q) };
    }
    applyFingers(rig, A, pose, s, f);
    finishPose(rig, pose);
    skin(m, pose.mats, this.V, this.N);
    const { V, N, I } = this;
    for (let i = 0; i < V.length; i += 3) {
      const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
      for (let k = 0; k < 3; k++) I[i + k] = V[i + k] + N[i + k] / l * inflate;
    }
    this.f = f;
    return this;
  }

  joint(name) { return this.pose.g[this.rig.idx[name + '_' + this.s]].p; }
}

export function propBody(rig, names, t) {
  let nv = 0, nf = 0;
  const M = [].concat(names).map(n => rig.byName[n]);
  M.forEach(m => {
    nv += m.P.length;
    nf += m.F.length;
  });
  const P = new Float32Array(nv), F = new Uint32Array(nf);
  let a = 0, b = 0;
  for (const m of M) {
    for (let i = 0; i < m.P.length; i += 3) {
      const p = t ? T.pt(t, [m.P[i], m.P[i + 1], m.P[i + 2]]) : [m.P[i], m.P[i + 1], m.P[i + 2]];
      P[a + i] = p[0];
      P[a + i + 1] = p[1];
      P[a + i + 2] = p[2];
    }
    for (let i = 0; i < m.F.length; i++) F[b + i] = m.F[i] + a / 3;
    a += m.P.length;
    b += m.F.length;
  }
  return new Body(names + '', F, P);
}
