// Bounding box tree over triangles, and the exact tests that use it. The tree is built once in the rest pose. For every
// new pose only the boxes are updated ("refit"), which is much faster than building. All positions are double
// precision. F holds three vertex numbers for each triangle; P holds x y z for each vertex.

const LEAF = 4, CLUSTER = 32;

export class Tree {
  /**
   * @param {Uint32Array} F
   * @param {Uint32Array} list triangles to put in the tree
   * @param {Float64Array} P positions used for sorting
   * @param {(triangle: number) => number} [group] triangles of different groups (bones) are kept apart, so that boxes
   * stay small when limbs move
   */
  constructor(F, list, P, group = () => 0) {
    const n = list.length,
      centre = new Float64Array(n * 3),
      order = new Uint32Array(n),
      left = [],
      right = [],
      from = [],
      to = [],
      rank = [],
      groups = new Map();
    let filled = 0;
    for (let i = 0; i < n; i++) {
      const t = list[i] * 3, g = group(list[i]);
      let m = groups.get(g);
      if (!m) groups.set(g, m = { items: [], c: [0, 0, 0] });
      m.items.push(i);
      for (let k = 0; k < 3; k++) m.c[k] += centre[i * 3 + k] = P[F[t] * 3 + k] + P[F[t + 1] * 3 + k] + P[F[t + 2] * 3 + k];
    }
    const node = (s, e) => { left.push(-1); right.push(-1); from.push(s); to.push(e); rank.push(0); return left.length - 1; };
    const build = (s, e, inCluster) => {
      const id = node(s, e);
      if (!inCluster) rank[id] = e - s <= CLUSTER ? 1 : 2;
      if (e - s <= LEAF) return id;
      let axis = 0, wide = -1;
      for (let k = 0; k < 3; k++) {
        let lo = Infinity, hi = -Infinity;
        for (let i = s; i < e; i++) { const v = centre[order[i] * 3 + k]; if (v < lo) lo = v; if (v > hi) hi = v; }
        if (hi - lo > wide) { wide = hi - lo; axis = k; }
      }
      const m = (s + e) >> 1, inside = rank[id] < 2;
      split(order, centre, axis, s, e - 1, m);
      left[id] = build(s, m, inside);
      right[id] = build(m, e, inside);
      return id;
    };
    const join = list => {
      if (list.length === 1) {
        const s = filled;
        order.set(list[0].items, s);
        filled += list[0].items.length;
        return build(s, filled, false);
      }
      let axis = 0, wide = -1;
      for (let k = 0; k < 3; k++) {
        const v = list.map(g => g.c[k]), w = Math.max(...v) - Math.min(...v);
        if (w > wide) { wide = w; axis = k; }
      }
      list = list.slice().sort((a, b) => a.c[axis] - b.c[axis]);
      const id = node(filled, 0), m = list.length >> 1;
      rank[id] = 2;
      left[id] = join(list.slice(0, m));
      right[id] = join(list.slice(m));
      to[id] = filled;
      return id;
    };
    if (n) join([...groups.values()].map(g => ({ items: g.items, c: g.c.map(v => v / g.items.length) })));
    this.F = F;
    this.order = order.map(i => list[i]);
    this.left = Int32Array.from(left);
    this.right = Int32Array.from(right);
    this.from = Int32Array.from(from);
    this.to = Int32Array.from(to);
    this.box = new Float64Array(left.length * 6);
    this.size = n;
    this.rank = Uint8Array.from(rank); // 2: large node, 1: "cluster" of up to 32 neighbouring triangles, 0: inside a cluster
    this.refit(P);
  }

  /** The same tree with its own boxes, so that two poses can be held at the same time. */
  copy(P) {
    const t = Object.create(Tree.prototype);
    Object.assign(t, this);
    t.box = new Float64Array(this.box.length);
    return t.refit(P);
  }

  refit(P) {
    this.P = P;
    const { left, right, from, to, box: B, F, order } = this;
    for (let i = left.length - 1; i >= 0; i--) {
      const o = i * 6;
      if (left[i] < 0) {
        let a = Infinity, b = Infinity, c = Infinity, d = -Infinity, e = -Infinity, f = -Infinity;
        for (let q = from[i]; q < to[i]; q++)
          for (let k = order[q] * 3, end = k + 3; k < end; k++) {
            const v = F[k] * 3, x = P[v], y = P[v + 1], z = P[v + 2];
            if (x < a) a = x;
            if (x > d) d = x;
            if (y < b) b = y;
            if (y > e) e = y;
            if (z < c) c = z;
            if (z > f) f = z;
          }
        B[o] = a;
        B[o + 1] = b;
        B[o + 2] = c;
        B[o + 3] = d;
        B[o + 4] = e;
        B[o + 5] = f;
      } else {
        const l = left[i] * 6, r = right[i] * 6;
        for (let k = 0; k < 3; k++) {
          B[o + k] = B[l + k] < B[r + k] ? B[l + k] : B[r + k];
          B[o + 3 + k] = B[l + 3 + k] > B[r + 3 + k] ? B[l + 3 + k] : B[r + 3 + k];
        }
      }
    }
    return this;
  }
}

// Partial sort: afterwards the smaller half (by position on one axis) stands before m.
function split(order, centre, axis, lo, hi, m) {
  const key = i => centre[order[i] * 3 + axis];
  while (hi > lo) {
    const p = key((lo + hi) >> 1);
    let i = lo, j = hi;
    while (i <= j) {
      while (key(i) < p) i++;
      while (key(j) > p) j--;
      if (i <= j) { const t = order[i]; order[i] = order[j]; order[j] = t; i++; j--; }
    }
    if (m <= j) hi = j; else if (m >= i) lo = i; else return;
  }
}

/**
 * Calls visit(a, b) for every pair of triangles that cross. `weld` gives the point each vertex belongs to: triangles
 * that share a point are neighbours and are skipped.
 * kin(x, y), for a tree against itself, says that all triangles of node x are close to all triangles of node y along
 * the surface; such pairs need no test.
 */
export function crossings(A, B, weld, eps, visit, kin = null) {
  const BA = A.box,
    BB = B.box,
    F = A.F,
    PA = A.P,
    PB = B.P,
    self = A === B,
    { left: LA, right: RA, from: fromA, to: toA, rank } = A,
    { left: LB, right: RB, from: fromB, to: toB } = B;
  if (!A.size || !B.size) return;
  const stack = [0, 0];
  while (stack.length) {
    const b = stack.pop(), a = stack.pop(), i = a * 6, j = b * 6;
    if (BA[i] > BB[j + 3]
      || BB[j] > BA[i + 3]
      || BA[i + 1] > BB[j + 4]
      || BB[j + 1] > BA[i + 4]
      || BA[i + 2] > BB[j + 5]
      || BB[j + 2] > BA[i + 5])
      continue;
    const la = LA[a] < 0, lb = LB[b] < 0;
    if (kin) {
      const ra = rank[a], rb = rank[b];
      if (((ra === 1 && rb === 1) || (la && lb)) && kin(a, b)) continue;
      if (a !== b && ra !== rb && (ra === 2 || rb === 2)) {
        if (ra === 2) stack.push(LA[a], b, RA[a], b); else stack.push(a, LB[b], a, RB[b]);
        continue;
      }
    }
    if (self && a === b && !la) { const l = LA[a], r = RA[a]; stack.push(l, l, r, r, l, r); continue; }
    if (la && lb) {
      const x0 = BB[j], y0 = BB[j + 1], z0 = BB[j + 2], x1 = BB[j + 3], y1 = BB[j + 4], z1 = BB[j + 5];
      for (let p = fromA[a]; p < toA[a]; p++) {
        const ta = A.order[p],
          a0 = F[ta * 3],
          a1 = F[ta * 3 + 1],
          a2 = F[ta * 3 + 2],
          ax = PA[a0 * 3],
          ay = PA[a0 * 3 + 1],
          az = PA[a0 * 3 + 2],
          bx = PA[a1 * 3],
          by = PA[a1 * 3 + 1],
          bz = PA[a1 * 3 + 2],
          cx = PA[a2 * 3],
          cy = PA[a2 * 3 + 1],
          cz = PA[a2 * 3 + 2];
        if ((ax > x1 && bx > x1 && cx > x1)
          || (ax < x0 && bx < x0 && cx < x0)
          || (ay > y1 && by > y1 && cy > y1)
          || (ay < y0 && by < y0 && cy < y0)
          || (az > z1 && bz > z1 && cz > z1)
          || (az < z0 && bz < z0 && cz < z0))
          continue;
        const ux = bx - ax,
          uy = by - ay,
          uz = bz - az,
          vx = cx - ax,
          vy = cy - ay,
          vz = cz - az,
          nx = uy * vz - uz * vy,
          ny = uz * vx - ux * vz,
          nz = ux * vy - uy * vx,
          w0 = weld[a0],
          w1 = weld[a1],
          w2 = weld[a2];
        for (let q = self && a === b ? p + 1 : fromB[b]; q < toB[b]; q++) {
          const tb = B.order[q], b0 = F[tb * 3], b1 = F[tb * 3 + 1], b2 = F[tb * 3 + 2], d0 = b0 * 3, d1 = b1 * 3, d2 = b2 * 3;
          const s0 = nx * (PB[d0] - ax) + ny * (PB[d0 + 1] - ay) + nz * (PB[d0 + 2] - az),
            s1 = nx * (PB[d1] - ax) + ny * (PB[d1 + 1] - ay) + nz * (PB[d1 + 2] - az),
            s2 = nx * (PB[d2] - ax) + ny * (PB[d2 + 1] - ay) + nz * (PB[d2 + 2] - az);
          if ((s0 >= 0 && s1 >= 0 && s2 >= 0) || (s0 <= 0 && s1 <= 0 && s2 <= 0))
            continue; // all on one side: by far the most common case
          const v0 = weld[b0], v1 = weld[b1], v2 = weld[b2];
          if (w0 === v0 || w0 === v1 || w0 === v2 || w1 === v0 || w1 === v1 || w1 === v2 || w2 === v0 || w2 === v1 || w2 === v2)
            continue;
          if (cross(PA, a0 * 3, a1 * 3, a2 * 3, PB, d0, d1, d2, eps)) visit(ta, tb);
        }
      }
    } else if (lb || (!la && toA[a] - fromA[a] >= toB[b] - fromB[b])) stack.push(LA[a], b, RA[a], b);
    else stack.push(a, LB[b], a, RB[b]);
  }
}

let lo = 0, hi = 0;

// Where the line in which two planes meet passes through a triangle, measured along one axis.
function span(v0, v1, v2, d0, d1, d2) {
  if (d0 * d1 > 0) { lo = v2 + (v0 - v2) * d2 / (d2 - d0); hi = v2 + (v1 - v2) * d2 / (d2 - d1); }
  else if (d0 * d2 > 0) { lo = v1 + (v0 - v1) * d1 / (d1 - d0); hi = v1 + (v2 - v1) * d1 / (d1 - d2); }
  else if (d1 * d2 > 0 || d0 !== 0) { lo = v0 + (v1 - v0) * d0 / (d0 - d1); hi = v0 + (v2 - v0) * d0 / (d0 - d2); }
  else if (d1 !== 0) { lo = v1 + (v0 - v1) * d1 / (d1 - d0); hi = v1 + (v2 - v1) * d1 / (d1 - d2); }
  else { lo = v2 + (v0 - v2) * d2 / (d2 - d0); hi = v2 + (v1 - v2) * d2 / (d2 - d1); }
  if (lo > hi) { const t = lo; lo = hi; hi = t; }
}

/**
 * Do two triangles cross? (Moller's interval test.) Touching, and lying flat on each other, is not crossing. `eps` is a
 * length: anything smaller counts as touching.
 */
export function cross(P, a, b, c, Q, d, e, f, eps) {
  const ax = P[a],
    ay = P[a + 1],
    az = P[a + 2],
    bx = P[b],
    by = P[b + 1],
    bz = P[b + 2],
    cx = P[c],
    cy = P[c + 1],
    cz = P[c + 2],
    dx = Q[d],
    dy = Q[d + 1],
    dz = Q[d + 2],
    ex = Q[e],
    ey = Q[e + 1],
    ez = Q[e + 2],
    fx = Q[f],
    fy = Q[f + 1],
    fz = Q[f + 2];
  let ux = ex - dx, uy = ey - dy, uz = ez - dz, vx = fx - dx, vy = fy - dy, vz = fz - dz;
  const mx = uy * vz - uz * vy, my = uz * vx - ux * vz, mz = ux * vy - uy * vx;
  let p0 = mx * (ax - dx) + my * (ay - dy) + mz * (az - dz),
    p1 = mx * (bx - dx) + my * (by - dy) + mz * (bz - dz),
    p2 = mx * (cx - dx) + my * (cy - dy) + mz * (cz - dz);
  const e1 = eps * Math.sqrt(mx * mx + my * my + mz * mz);
  if (p0 < e1 && p0 > -e1) p0 = 0;
  if (p1 < e1 && p1 > -e1) p1 = 0;
  if (p2 < e1 && p2 > -e1) p2 = 0;
  if (p0 >= 0 && p1 >= 0 && p2 >= 0 || p0 <= 0 && p1 <= 0 && p2 <= 0) return false;
  ux = bx - ax;
  uy = by - ay;
  uz = bz - az;
  vx = cx - ax;
  vy = cy - ay;
  vz = cz - az;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  let q0 = nx * (dx - ax) + ny * (dy - ay) + nz * (dz - az),
    q1 = nx * (ex - ax) + ny * (ey - ay) + nz * (ez - az),
    q2 = nx * (fx - ax) + ny * (fy - ay) + nz * (fz - az);
  const e2 = eps * Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (q0 < e2 && q0 > -e2) q0 = 0;
  if (q1 < e2 && q1 > -e2) q1 = 0;
  if (q2 < e2 && q2 > -e2) q2 = 0;
  if (q0 >= 0 && q1 >= 0 && q2 >= 0 || q0 <= 0 && q1 <= 0 && q2 <= 0) return false;
  const X = Math.abs(ny * mz - nz * my), Y = Math.abs(nz * mx - nx * mz), Z = Math.abs(nx * my - ny * mx);
  if (X >= Y && X >= Z)
    span(ax, bx, cx, p0, p1, p2);
  else if (Y >= Z) span(ay, by, cy, p0, p1, p2); else span(az, bz, cz, p0, p1, p2);
  const s = lo, t = hi;
  if (X >= Y && X >= Z)
    span(dx, ex, fx, q0, q1, q2);
  else if (Y >= Z) span(dy, ey, fy, q0, q1, q2); else span(dz, ez, fz, q0, q1, q2);
  return hi > s + eps && t > lo + eps;
}

/** Nearest point of a tree to (x, y, z). accept(t) can leave triangles out. The result object is reused by the next call. */
const near = { d: 0, t: -1, x: 0, y: 0, z: 0, u: 0, v: 0, w: 0 };

export function nearest(tree, x, y, z, max = Infinity, accept = null) {
  const { box: B, left, right, from, to, order, F, P } = tree;
  let best = max * max;
  near.t = -1;
  near.d = max;
  if (!tree.size) return near;
  const away = o => {
    const a = B[o] - x > 0 ? B[o] - x : x - B[o + 3] > 0 ? x - B[o + 3] : 0,
      b = B[o + 1] - y > 0 ? B[o + 1] - y : y - B[o + 4] > 0 ? y - B[o + 4] : 0,
      c = B[o + 2] - z > 0 ? B[o + 2] - z : z - B[o + 5] > 0 ? z - B[o + 5] : 0;
    return a * a + b * b + c * c;
  };
  const stack = [0];
  while (stack.length) {
    const i = stack.pop();
    if (away(i * 6) >= best) continue;
    if (left[i] < 0) {
      for (let q = from[i]; q < to[i]; q++) {
        const t = order[q];
        if (accept && !accept(t)) continue;
        const d = pointTriangle(x, y, z, P, F[t * 3] * 3, F[t * 3 + 1] * 3, F[t * 3 + 2] * 3);
        if (d < best) {
          best = d;
          near.t = t;
          near.x = px;
          near.y = py;
          near.z = pz;
          near.v = pv;
          near.w = pw;
          near.u = 1 - pv - pw;
        }
      }
    }
    else { const l = left[i], r = right[i]; if (away(l * 6) < away(r * 6)) stack.push(r, l); else stack.push(l, r); }
  }
  near.d = Math.sqrt(best);
  return near;
}

let px = 0, py = 0, pz = 0, pv = 0, pw = 0;

function pointTriangle(x, y, z, P, a, b, c) { // squared distance; the point itself goes to px py pz, its weights to pv pw
  const abx = P[b] - P[a],
    aby = P[b + 1] - P[a + 1],
    abz = P[b + 2] - P[a + 2],
    acx = P[c] - P[a],
    acy = P[c + 1] - P[a + 1],
    acz = P[c + 2] - P[a + 2],
    ax = x - P[a],
    ay = y - P[a + 1],
    az = z - P[a + 2];
  const d1 = abx * ax + aby * ay + abz * az, d2 = acx * ax + acy * ay + acz * az;
  let v = 0, w = 0;
  if (d1 > 0 || d2 > 0) {
    const bx = x - P[b],
      by = y - P[b + 1],
      bz = z - P[b + 2],
      d3 = abx * bx + aby * by + abz * bz,
      d4 = acx * bx + acy * by + acz * bz;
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
          const vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4;
          if (vb <= 0 && d2 >= 0 && d6 <= 0)
            w = d2 / (d2 - d6);
          else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
            w = (d4 - d3) / ((d4 - d3) + (d5 - d6));
            v = 1 - w;
          } else {
            const q = 1 / (va + vb + vc || 1e-300);
            v = vb * q;
            w = vc * q;
          }
        }
      }
    }
  }
  pv = v;
  pw = w;
  px = P[a] + abx * v + acx * w;
  py = P[a + 1] + aby * v + acy * w;
  pz = P[a + 2] + abz * v + acz * w;
  return (x - px) ** 2 + (y - py) ** 2 + (z - pz) ** 2;
}

/**
 * Calls hit(distance, triangle, facing) for each triangle that a ray meets. facing > 0: the ray leaves through the
 * front side. When hit returns a number, nothing beyond that distance is looked at any more.
 */
export function ray(tree, x, y, z, dx, dy, dz, max, hit) {
  if (!tree.size) return;
  const { box: B, left, right, from, to, order, F, P } = tree, ix = 1 / dx, iy = 1 / dy, iz = 1 / dz, stack = [0];
  while (stack.length) {
    const i = stack.pop(), o = i * 6;
    let s = 0, e = max;
    let a = (B[o] - x) * ix, b = (B[o + 3] - x) * ix;
    if (a > b) { const t = a; a = b; b = t; }
    if (a > s) s = a;
    if (b < e) e = b;
    a = (B[o + 1] - y) * iy;
    b = (B[o + 4] - y) * iy;
    if (a > b) { const t = a; a = b; b = t; }
    if (a > s) s = a;
    if (b < e) e = b;
    a = (B[o + 2] - z) * iz;
    b = (B[o + 5] - z) * iz;
    if (a > b) { const t = a; a = b; b = t; }
    if (a > s) s = a;
    if (b < e) e = b;
    if (s > e * (1 + 1e-12) + 1e-12) continue;
    if (left[i] >= 0) { stack.push(left[i], right[i]); continue; }
    for (let q = from[i]; q < to[i]; q++) {
      const t = order[q],
        A = F[t * 3] * 3,
        C = F[t * 3 + 1] * 3,
        D = F[t * 3 + 2] * 3,
        ux = P[C] - P[A],
        uy = P[C + 1] - P[A + 1],
        uz = P[C + 2] - P[A + 2],
        vx = P[D] - P[A],
        vy = P[D + 1] - P[A + 1],
        vz = P[D + 2] - P[A + 2];
      const hx = dy * vz - dz * vy, hy = dz * vx - dx * vz, hz = dx * vy - dy * vx, det = ux * hx + uy * hy + uz * hz;
      if (det === 0) continue;
      const n = 1 / det, sx = x - P[A], sy = y - P[A + 1], sz = z - P[A + 2], u = (sx * hx + sy * hy + sz * hz) * n;
      if (u < 0 || u > 1) continue;
      const qx = sy * uz - sz * uy, qy = sz * ux - sx * uz, qz = sx * uy - sy * ux, v = (dx * qx + dy * qy + dz * qz) * n;
      if (v < 0 || u + v > 1) continue;
      const far = (vx * qx + vy * qy + vz * qz) * n;
      if (far >= 0 && far <= max) { const less = hit(far, t, -det); if (less !== undefined) max = less; }
    }
  }
}
