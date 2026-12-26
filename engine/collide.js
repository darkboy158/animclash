// Exact mesh collision: triangle BVH, refit every frame, triangle-triangle intersection in doubles.
export class Body {
  constructor(name, F, P, opts = {}) {
    // F: triangle indices (Uint32), P: rest positions used to build the tree
    this.name = name;
    const n = F.length / 3;
    this.F = F;
    this.n = n;
    this.P = P;
    const c = new Float32Array(n * 3);
    for (let i = 0; i < n; i++)
      for (let k = 0; k < 3; k++) c[i * 3 + k] = (P[F[i * 3] * 3 + k] + P[F[i * 3 + 1] * 3 + k] + P[F[i * 3 + 2] * 3 + k]) / 3;
    const order = this.order = new Uint32Array(n);
    for (let i = 0; i < n; i++) order[i] = i;
    const L = [], R = [], S = [], E = [], LEAF = opts.leaf || 4;
    const build = (s, e) => {
      const id = L.length;
      L.push(-1);
      R.push(-1);
      S.push(s);
      E.push(e);
      if (e - s <= LEAF) return id;
      const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9];
      for (let i = s; i < e; i++)
        for (let k = 0; k < 3; k++) {
          const v = c[order[i] * 3 + k];
          if (v < lo[k]) lo[k] = v;
          if (v > hi[k]) hi[k] = v;
        }
      const d = [0, 1, 2].map(k => hi[k] - lo[k]),
        a = d[0] > d[1] ? (d[0] > d[2] ? 0 : 2) : (d[1] > d[2] ? 1 : 2),
        sub = order.subarray(s, e);
      sub.sort((x, y) => c[x * 3 + a] - c[y * 3 + a]);
      const m = (s + e) >> 1;
      L[id] = build(s, m);
      R[id] = build(m, e);
      return id;
    };
    build(0, n);
    this.L = Int32Array.from(L);
    this.R = Int32Array.from(R);
    this.S = Int32Array.from(S);
    this.E = Int32Array.from(E);
    this.B = new Float64Array(L.length * 6);
    this.refit(P);
  }

  refit(P, pad = 0) {
    this.P = P;
    const { L, R, S, E, B, F, order } = this;
    for (let i = L.length - 1; i >= 0; i--) {
      const o = i * 6;
      if (L[i] < 0) {
        let a = 1e9, b = 1e9, c = 1e9, d = -1e9, e = -1e9, f = -1e9;
        for (let q = S[i]; q < E[i]; q++) {
          const t = order[q] * 3;
          for (let k = 0; k < 3; k++) {
            const v = F[t + k] * 3, x = P[v], y = P[v + 1], z = P[v + 2];
            if (x < a) a = x;
            if (y < b) b = y;
            if (z < c) c = z;
            if (x > d) d = x;
            if (y > e) e = y;
            if (z > f) f = z;
          }
        }
        B[o] = a - pad;
        B[o + 1] = b - pad;
        B[o + 2] = c - pad;
        B[o + 3] = d + pad;
        B[o + 4] = e + pad;
        B[o + 5] = f + pad;
      } else {
        const l = L[i] * 6, r = R[i] * 6;
        for (let k = 0; k < 3; k++) {
          B[o + k] = Math.min(B[l + k], B[r + k]);
          B[o + 3 + k] = Math.max(B[l + 3 + k], B[r + 3 + k]);
        }
      }
    }
    return this;
  }
}

const ov = (A, a, B, b) => A[a] <= B[b + 3]
  && B[b] <= A[a + 3]
  && A[a + 1] <= B[b + 4]
  && B[b + 1] <= A[a + 4]
  && A[a + 2] <= B[b + 5]
  && B[b + 2] <= A[a + 5];

// visit(ta, tb) for each truly intersecting triangle pair; skip(ta,tb) filters neighbours. Returns count.
export function collide(A, B, visit, skip, max = 1e9) {
  const st = [0, 0], self = A === B;
  let count = 0;
  const PA = A.P, PB = B.P;
  while (st.length) {
    const b = st.pop(), a = st.pop();
    if (!ov(A.B, a * 6, B.B, b * 6)) continue;
    const la = A.L[a] < 0, lb = B.L[b] < 0;
    if (self && a === b) {
      if (!la) {
        st.push(A.L[a], A.L[a], A.R[a], A.R[a], A.L[a], A.R[a]);
        continue;
      }
    }
    if (la && lb) {
      for (let i = A.S[a]; i < A.E[a]; i++)
        for (let j = self && a === b ? i + 1 : B.S[b]; j < B.E[b]; j++) {
          const ta = A.order[i], tb = B.order[j];
          if (skip && skip(ta, tb)) continue;
          if (
            triTri(
              PA, A.F[ta * 3] * 3, A.F[ta * 3 + 1] * 3, A.F[ta * 3 + 2] * 3, PB, B.F[tb * 3] * 3, B.F[tb * 3 + 1] * 3,
              B.F[tb * 3 + 2] * 3
            )
          ) {
            count++;
            if (visit) visit(ta, tb);
            if (count >= max) return count;
          }
        }
      continue;
    }
    if (lb || (!la && A.E[a] - A.S[a] >= B.E[b] - B.S[b])) st.push(A.L[a], b, A.R[a], b);
    else st.push(a, B.L[b], a, B.R[b]);
  }
  return count;
}

const EPS = 1e-9;

export function triTri(P, a, b, c, Q, d, e, f) {
  // Moller interval test; coplanar touching is not an intersection
  const ax = P[a], ay = P[a + 1], az = P[a + 2], bx = P[b], by = P[b + 1], bz = P[b + 2], cx = P[c], cy = P[c + 1], cz = P[c + 2],
    dx = Q[d], dy = Q[d + 1], dz = Q[d + 2], ex = Q[e], ey = Q[e + 1], ez = Q[e + 2], fx = Q[f], fy = Q[f + 1], fz = Q[f + 2];
  let ux = ex - dx, uy = ey - dy, uz = ez - dz, vx = fx - dx, vy = fy - dy, vz = fz - dz;
  const mx = uy * vz - uz * vy, my = uz * vx - ux * vz, mz = ux * vy - uy * vx, md = -(mx * dx + my * dy + mz * dz);
  let p0 = mx * ax + my * ay + mz * az + md, p1 = mx * bx + my * by + mz * bz + md, p2 = mx * cx + my * cy + mz * cz + md;
  const e1 = EPS * (Math.abs(mx) + Math.abs(my) + Math.abs(mz)) * 100;
  if (Math.abs(p0) < e1) p0 = 0;
  if (Math.abs(p1) < e1) p1 = 0;
  if (Math.abs(p2) < e1) p2 = 0;
  if (p0 * p1 > 0 && p0 * p2 > 0) return false;
  ux = bx - ax;
  uy = by - ay;
  uz = bz - az;
  vx = cx - ax;
  vy = cy - ay;
  vz = cz - az;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, nd = -(nx * ax + ny * ay + nz * az);
  let q0 = nx * dx + ny * dy + nz * dz + nd, q1 = nx * ex + ny * ey + nz * ez + nd, q2 = nx * fx + ny * fy + nz * fz + nd;
  const e2 = EPS * (Math.abs(nx) + Math.abs(ny) + Math.abs(nz)) * 100;
  if (Math.abs(q0) < e2) q0 = 0;
  if (Math.abs(q1) < e2) q1 = 0;
  if (Math.abs(q2) < e2) q2 = 0;
  if (q0 * q1 > 0 && q0 * q2 > 0) return false;
  if ((p0 === 0 && p1 === 0 && p2 === 0) || (q0 === 0 && q1 === 0 && q2 === 0)) return false;
  const lx = ny * mz - nz * my, ly = nz * mx - nx * mz, lz = nx * my - ny * mx, X = Math.abs(lx), Y = Math.abs(ly),
    Z = Math.abs(lz);
  let u0, u1, u2, w0, w1, w2;
  if (X >= Y && X >= Z) {
    u0 = ax;
    u1 = bx;
    u2 = cx;
    w0 = dx;
    w1 = ex;
    w2 = fx;
  } else if (Y >= Z) {
    u0 = ay;
    u1 = by;
    u2 = cy;
    w0 = dy;
    w1 = ey;
    w2 = fy;
  } else {
    u0 = az;
    u1 = bz;
    u2 = cz;
    w0 = dz;
    w1 = ez;
    w2 = fz;
  }
  let s0, s1, t0, t1;
  const I = (v0, v1, v2, d0, d1, d2) => {
    if (d0 * d1 > 0) {
      s0 = v2 + (v0 - v2) * d2 / (d2 - d0);
      s1 = v2 + (v1 - v2) * d2 / (d2 - d1);
    } else if (d0 * d2 > 0) {
      s0 = v1 + (v0 - v1) * d1 / (d1 - d0);
      s1 = v1 + (v2 - v1) * d1 / (d1 - d2);
    } else if (d1 * d2 > 0 || d0 !== 0) {
      s0 = v0 + (v1 - v0) * d0 / (d0 - d1);
      s1 = v0 + (v2 - v0) * d0 / (d0 - d2);
    } else if (d1 !== 0) {
      s0 = v1 + (v0 - v1) * d1 / (d1 - d0);
      s1 = v1 + (v2 - v1) * d1 / (d1 - d2);
    } else {
      s0 = v2 + (v0 - v2) * d2 / (d2 - d0);
      s1 = v2 + (v1 - v2) * d2 / (d2 - d1);
    }
    if (s0 > s1) {
      const t = s0;
      s0 = s1;
      s1 = t;
    }
  };
  I(u0, u1, u2, p0, p1, p2);
  t0 = s0;
  t1 = s1;
  I(w0, w1, w2, q0, q1, q2);
  return t1 > s0 + 1e-9 && s1 > t0 + 1e-9;
}

// closest distance from a point to a body, with the sign from the nearest triangle's outward normal
export function nearest(B, x, y, z, max = 1e9) {
  let best = max * max, bt = -1, bp = [0, 0, 0];
  const st = [0], P = B.P, bx = B.B;
  const dd = o => {
    const a = Math.max(bx[o] - x, 0, x - bx[o + 3]),
      b = Math.max(bx[o + 1] - y, 0, y - bx[o + 4]),
      c = Math.max(bx[o + 2] - z, 0, z - bx[o + 5]);
    return a * a + b * b + c * c;
  };
  while (st.length) {
    const i = st.pop();
    if (dd(i * 6) >= best) continue;
    if (B.L[i] < 0) {
      for (let q = B.S[i]; q < B.E[i]; q++) {
        const t = B.order[q] * 3, r = ptTri(x, y, z, P, B.F[t] * 3, B.F[t + 1] * 3, B.F[t + 2] * 3);
        if (r[3] < best) {
          best = r[3];
          bt = B.order[q];
          bp = r;
        }
      }
    } else {
      const l = B.L[i], r = B.R[i], a = dd(l * 6), b = dd(r * 6);
      if (a < b) st.push(r, l);
      else st.push(l, r);
    }
  }
  return { d: Math.sqrt(best), t: bt, p: bp };
}

function ptTri(x, y, z, P, a, b, c) {
  const abx = P[b] - P[a],
    aby = P[b + 1] - P[a + 1],
    abz = P[b + 2] - P[a + 2],
    acx = P[c] - P[a],
    acy = P[c + 1] - P[a + 1],
    acz = P[c + 2] - P[a + 2],
    apx = x - P[a],
    apy = y - P[a + 1],
    apz = z - P[a + 2],
    d1 = abx * apx + aby * apy + abz * apz,
    d2 = acx * apx + acy * apy + acz * apz;
  let v = 0, w = 0;
  if (d1 <= 0 && d2 <= 0) {} else {
    const bpx = x - P[b],
      bpy = y - P[b + 1],
      bpz = z - P[b + 2],
      d3 = abx * bpx + aby * bpy + abz * bpz,
      d4 = acx * bpx + acy * bpy + acz * bpz;
    if (d3 >= 0 && d4 <= d3) v = 1;
    else {
      const vc = d1 * d4 - d3 * d2;
      if (vc <= 0 && d1 >= 0 && d3 <= 0) v = d1 / (d1 - d3);
      else {
        const cx = x - P[c],
          cy = y - P[c + 1],
          cz = z - P[c + 2],
          d5 = abx * cx + aby * cy + abz * cz,
          d6 = acx * cx + acy * cy + acz * cz;
        if (d6 >= 0 && d5 <= d6) w = 1;
        else {
          const vb = d5 * d2 - d1 * d6;
          if (vb <= 0 && d2 >= 0 && d6 <= 0) w = d2 / (d2 - d6);
          else {
            const va = d3 * d6 - d5 * d4;
            if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
              w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
              v = 1 - w;
            } else {
              const q = 1 / (va + vb + vc || 1e-30);
              v = vb * q;
              w = vc * q;
            }
          }
        }
      }
    }
  }
  const px = P[a] + abx * v + acx * w, py = P[a + 1] + aby * v + acy * w, pz = P[a + 2] + abz * v + acz * w;
  return [px, py, pz, (x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2];
}

export function triNormal(B, t) {
  const P = B.P,
    a = B.F[t * 3] * 3,
    b = B.F[t * 3 + 1] * 3,
    c = B.F[t * 3 + 2] * 3,
    ux = P[b] - P[a],
    uy = P[b + 1] - P[a + 1],
    uz = P[b + 2] - P[a + 2],
    vx = P[c] - P[a],
    vy = P[c + 1] - P[a + 1],
    vz = P[c + 2] - P[a + 2],
    n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx],
    l = Math.hypot(...n) || 1;
  return n.map(q => q / l);
}
