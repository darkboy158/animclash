// Signed distance grid of a prop: fast smooth contact queries. Final proof always uses the exact triangle test.
import { nearest, triNormal } from './collide.js';

export class Sdf {
  constructor(o, n, h, d) {
    this.o = o;
    this.n = n;
    this.h = h;
    this.d = d;
  }

  static build(body, lo, hi, h, band = 2.5) {
    const n = [0, 1, 2].map(k => Math.ceil((hi[k] - lo[k]) / h) + 1),
      d = new Float32Array(n[0] * n[1] * n[2]),
      nr = new Map(),
      P = body.P,
      F = body.F;
    // angle-weighted vertex normals give a reliable sign at edges
    const key = i => Math.round(P[i * 3] * 500) + ',' + Math.round(P[i * 3 + 1] * 500) + ',' + Math.round(P[i * 3 + 2] * 500),
      id = new Map(),
      pid = new Uint32Array(P.length / 3);
    for (let i = 0; i < pid.length; i++) {
      const k = key(i);
      let q = id.get(k);
      if (q === undefined) {
        q = id.size;
        id.set(k, q);
      }
      pid[i] = q;
    }
    const VN = new Float64Array(id.size * 3);
    for (let t = 0; t < body.n; t++) {
      const m = triNormal(body, t), v = [F[t * 3], F[t * 3 + 1], F[t * 3 + 2]];
      for (let k = 0; k < 3; k++) {
        const a = v[k] * 3,
          b = v[(k + 1) % 3] * 3,
          c = v[(k + 2) % 3] * 3,
          u = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]],
          w = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]],
          an = Math.acos(
            Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1] + u[2] * w[2]) / (Math.hypot(...u) * Math.hypot(...w) || 1)))
          );
        for (let q = 0; q < 3; q++) VN[pid[v[k]] * 3 + q] += m[q] * an;
      }
    }
    for (let z = 0; z < n[2]; z++)
      for (let y = 0; y < n[1]; y++) {
        let prev = band;
        for (let x = 0; x < n[0]; x++) {
          const p = [lo[0] + x * h, lo[1] + y * h, lo[2] + z * h],
            r = nearest(body, p[0], p[1], p[2], Math.min(band, prev + h * 1.01));
          let v = band;
          if (r.t >= 0) {
            const q = r.p,
              e = [p[0] - q[0], p[1] - q[1], p[2] - q[2]],
              a = F[r.t * 3] * 3,
              b = F[r.t * 3 + 1] * 3,
              c = F[r.t * 3 + 2] * 3,
              w = [a, b, c].map(i => 1 / (1e-3 + (P[i] - q[0]) ** 2 + (P[i + 1] - q[1]) ** 2 + (P[i + 2] - q[2]) ** 2)),
              m = triNormal(body, r.t);
            let s = 0;
            [a, b, c].forEach((i, k) => {
              const g = pid[i / 3] * 3, l = Math.hypot(VN[g], VN[g + 1], VN[g + 2]) || 1;
              s += w[k] * (e[0] * VN[g] + e[1] * VN[g + 1] + e[2] * VN[g + 2]) / l;
            });
            s = s / (w[0] + w[1] + w[2]) + (e[0] * m[0] + e[1] * m[1] + e[2] * m[2]) * .6;
            v = s < 0 ? -r.d : r.d;
            prev = r.d;
          } else prev = band;
          d[(z * n[1] + y) * n[0] + x] = v;
        }
      }
    // solid sign: flood the outside so inner parts, slots and open edges cannot flip it
    const id3 = (x, y, z) => (z * n[1] + y) * n[0] + x, out = new Uint8Array(d.length), st = [0], wall = h * .95;
    out[0] = 1;
    const nb = [1, -1, n[0], -n[0], n[0] * n[1], -n[0] * n[1]];
    while (st.length) {
      const i = st.pop(), x = i % n[0], y = Math.floor(i / n[0]) % n[1], z = Math.floor(i / (n[0] * n[1]));
      for (let k = 0; k < 6; k++) {
        if (
          (k === 0 && x === n[0] - 1)
            || (k === 1 && !x)
            || (k === 2 && y === n[1] - 1)
            || (k === 3 && !y)
            || (k === 4 && z === n[2] - 1)
            || (k === 5 && !z)
        ) continue;
        const j = i + nb[k];
        if (!out[j] && Math.abs(d[j]) > wall) {
          out[j] = 1;
          st.push(j);
        }
      }
    }
    for (let i = 0; i < d.length; i++) {
      if (out[i]) d[i] = Math.abs(d[i]);
      else if (Math.abs(d[i]) > wall) d[i] = -Math.abs(d[i]);
      else {
        let o = false;
        for (const k of nb) if (out[i + k]) o = true;
        if (!o) d[i] = -Math.abs(d[i]);
      }
    }
    return new Sdf(lo, n, h, d);
  }

  at(x, y, z) {
    const { o, n, h, d } = this;
    x = (x - o[0]) / h;
    y = (y - o[1]) / h;
    z = (z - o[2]) / h;
    if (x < 0 || y < 0 || z < 0 || x >= n[0] - 1 || y >= n[1] - 1 || z >= n[2] - 1) return 2.5;
    const i = x | 0, j = y | 0, k = z | 0;
    x -= i;
    y -= j;
    z -= k;
    const a = (k * n[1] + j) * n[0] + i, b = a + n[0], c = a + n[0] * n[1], e = c + n[0];
    return (1 - z) * ((1 - y) * (d[a] * (1 - x) + d[a + 1] * x) + y * (d[b] * (1 - x) + d[b + 1] * x))
      + z * ((1 - y) * (d[c] * (1 - x) + d[c + 1] * x) + y * (d[e] * (1 - x) + d[e + 1] * x));
  }

  pack() {
    const b = Buffer.alloc(28 + this.d.length * 2);
    [...this.o, this.h, ...this.n].forEach((v, i) => b.writeFloatLE(v, i * 4));
    for (let i = 0; i < this.d.length; i++) b.writeInt16LE(Math.round(Math.max(-3, Math.min(3, this.d[i])) * 1e4), 28 + i * 2);
    return b;
  }

  static unpack(ab) {
    const v = new DataView(ab),
      f = i => v.getFloat32(i * 4, true),
      n = [f(4), f(5), f(6)].map(Math.round),
      d = new Float32Array(n[0] * n[1] * n[2]);
    for (let i = 0; i < d.length; i++) d[i] = v.getInt16(28 + i * 2, true) / 1e4;
    return new Sdf([f(0), f(1), f(2)], n, f(3), d);
  }
}
