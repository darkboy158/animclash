// Keyframe curves. Position and value keys use shape-preserving Hermite splines; rotations are interpolated in log
// space.
import { v3, Q, clamp, minjerk } from './math.js';

// key.ease: auto (default) | through | stop | hit | hold | linear
function slopes(t, y, ease) {
  const n = t.length, m = new Array(n).fill(0), out = new Array(n).fill(0);
  if (n < 2) return [m, out];
  const d = [];
  for (let i = 0; i < n - 1; i++) d.push((y[i + 1] - y[i]) / Math.max(1e-6, t[i + 1] - t[i]));
  for (let i = 0; i < n; i++) {
    const a = i ? d[i - 1] : 0,
      b = i < n - 1 ? d[i] : 0,
      h0 = i ? t[i] - t[i - 1] : 0,
      h1 = i < n - 1 ? t[i + 1] - t[i] : 0,
      e = ease[i];
    let k = 0;
    if (i && i < n - 1) {
      const cr = (a * h1 + b * h0) / (h0 + h1);
      if (e === 'through') k = cr;
      else if (e === 'stop' || e === 'hold') k = 0;
      else if (a * b <= 0) k = 0;
      else {
        const w1 = 2 * h1 + h0, w2 = h1 + 2 * h0;
        k = (w1 + w2) / (w1 / a + w2 / b);
      }
    }
    m[i] = out[i] = k;
    if (e === 'hit') {
      m[i] = a * 1.7;
      out[i] = 0;
    }
    if (e === 'linear') {
      m[i] = a;
      out[i] = b;
    }
  }
  return [m, out];
}

const herm = (u, y0, y1, m0, m1) => {
  const u2 = u * u, u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * y0 + (u3 - 2 * u2 + u) * m0 + (3 * u2 - 2 * u3) * y1 + (u3 - u2) * m1;
};

export function find(ts, t) {
  let a = 0, b = ts.length - 1;
  if (t <= ts[0]) return 0;
  if (t >= ts[b]) return b;
  while (b - a > 1) {
    const m = (a + b) >> 1;
    if (ts[m] <= t) a = m;
    else b = m;
  }
  return a;
}

export class Curve {
  // vector-valued
  constructor(keys, get, dim) {
    this.t = keys.map(k => k.t);
    this.y = keys.map(get);
    this.dim = dim;
    this.ease = keys.map(k => k.ease || 'auto');
    this.m = [];
    this.o = [];
    for (let c = 0; c < dim; c++) {
      const [m, o] = slopes(this.t, this.y.map(v => v[c]), this.ease);
      this.m.push(m);
      this.o.push(o);
    }
  }

  at(t) {
    const n = this.t.length, i = find(this.t, t);
    if (!n) return new Array(this.dim).fill(0);
    if (i >= n - 1 || t <= this.t[0]) return this.y[t <= this.t[0] ? 0 : n - 1].slice();
    if (this.ease[i] === 'hold') return this.y[i].slice();
    const h = this.t[i + 1] - this.t[i], u = (t - this.t[i]) / h, r = new Array(this.dim);
    for (let c = 0; c < this.dim; c++) r[c] = herm(u, this.y[i][c], this.y[i + 1][c], this.o[c][i] * h, this.m[c][i + 1] * h);
    return r;
  }
}

export class RotCurve {
  constructor(keys, get) {
    this.t = keys.map(k => k.t);
    this.q = keys.map(get);
    const n = keys.length;
    this.ease = keys.map(k => k.ease || 'auto');
    for (let i = 1; i < n; i++) {
      const a = this.q[i - 1], b = this.q[i];
      if (a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3] < 0) this.q[i] = b.map(x => -x);
    }
    this.w = [];
    for (let i = 0; i < n - 1; i++) this.w.push(Q.log(Q.mul(Q.inv(this.q[i]), this.q[i + 1])));
    this.m = [[], [], []];
    this.o = [[], [], []];
    for (let c = 0; c < 3; c++) {
      // integrate the segment logs to reuse the scalar slope rules
      const y = [0];
      for (let i = 0; i < n - 1; i++) y.push(y[i] + this.w[i][c]);
      const [m, o] = slopes(this.t, y, this.ease);
      this.m[c] = m;
      this.o[c] = o;
    }
  }

  at(t) {
    const n = this.t.length;
    if (!n) return Q.id();
    const i = find(this.t, t);
    if (t <= this.t[0]) return this.q[0].slice();
    if (i >= n - 1) return this.q[n - 1].slice();
    if (this.ease[i] === 'hold') return this.q[i].slice();
    const h = this.t[i + 1] - this.t[i], u = (t - this.t[i]) / h, H = k => [0, 1, 2].map(c => k(c) * h);
    return Q.herm(this.q[i], this.q[i + 1], H(c => this.o[c][i]), H(c => this.m[c][i + 1]), u);
  }
}

export { herm, slopes, minjerk, clamp };
