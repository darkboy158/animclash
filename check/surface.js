// The rest pose as one set of surfaces: which vertices are really the same point, which triangles are connected,
// how far apart two places are when you walk along the surface, and how thick the body is at a place.
import { Tree, nearest, ray } from './tree.js';

export class Surface {
  /**
   * @param {import('./pose.js').Poser} poser
   * @param {Float64Array} world matrices of the rest pose
   */
  constructor(poser, world) {
    const parts = this.parts = poser.parts, nodes = poser.model.nodes, skins = poser.model.skins;
    let nv = 0, nt = 0;
    for (const p of parts) { p.v0 = nv; p.t0 = nt; p.triangles = p.prim.F.length / 3; nv += p.count; nt += p.triangles; }
    this.vertices = nv;
    this.triangles = nt;
    const F = this.F = new Uint32Array(nt * 3), P = this.P = new Float64Array(nv * 3);
    this.partOf = new Uint16Array(nt);
    poser.prepare(world);
    parts.forEach((p, i) => { poser.place(p, P, p.v0 * 3); this.partOf.fill(i, p.t0, p.t0 + p.triangles); });
    parts.forEach(p => { // a mirrored part has its triangles inside out; turn them back
      const M = p.skin < 0 ? world : poser.joints[p.skin],
        o = p.skin < 0 ? p.node * 16 : 0,
        S = p.prim.F,
        turn = M[o] * (M[o + 5] * M[o + 10] - M[o + 6] * M[o + 9]) - M[o + 4] * (M[o + 1] * M[o + 10] - M[o + 2] * M[o + 9])
          + M[o + 8] * (M[o + 1] * M[o + 6] - M[o + 2] * M[o + 5]) < 0;
      for (let t = 0; t < p.triangles; t++) {
        const a = p.t0 * 3 + t * 3;
        F[a] = S[t * 3] + p.v0;
        F[a + 1] = S[t * 3 + (turn ? 2 : 1)] + p.v0;
        F[a + 2] = S[t * 3 + (turn ? 1 : 2)] + p.v0;
      }
    });
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i++) { const k = i % 3; if (P[i] < lo[k]) lo[k] = P[i]; if (P[i] > hi[k]) hi[k] = P[i]; }
    this.lo = lo;
    this.hi = hi;
    this.size = nv ? Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1 : 1;
    this.eps = this.size * 1e-6; // lengths below this are treated as zero: about 2 thousandths of a millimetre for a person

    // ---- bones: for each triangle, the bone that moves it most
    this.bones = nodes.map((n, i) => n.name || `node ${i}`);
    this.boneOf = new Uint32Array(nt);
    const holder = i => { for (let k = i; k >= 0; k = nodes[k].parent) if (poser.isJoint[k]) return k; return i; };
    for (const p of parts) {
      if (p.skin < 0) { this.boneOf.fill(holder(p.node), p.t0, p.t0 + p.triangles); continue; }
      const { J, W, influences: c, F: S } = p.prim, joints = skins[p.skin].joints, sum = new Map();
      for (let t = 0; t < p.triangles; t++) {
        sum.clear();
        for (let k = 0; k < 3; k++) {
          const v = S[t * 3 + k] * c;
          for (let q = v; q < v + c; q++) if (W[q] > 0) sum.set(J[q], (sum.get(J[q]) || 0) + W[q]);
        }
        let best = -1, bone = 0;
        for (const [j, w] of sum) if (w > best + 1e-9) { best = w; bone = j; }
        this.boneOf[p.t0 + t] = joints[bone];
      }
    }

    // ---- points: vertices at the same place are one point (exporters split them where colours or normals change)
    this.point = weld(P, parts, F, this.size * 1e-6);
    const np = nv; // point numbers are vertex numbers of the first vertex at that place
    // ---- the web of edges between points
    const corner = new Uint32Array(nt * 3);
    for (let i = 0; i < corner.length; i++) corner[i] = this.point[F[i]];
    this.corner = corner;
    const start = this.fanStart = new Uint32Array(np + 1);
    for (const c of corner) start[c + 1]++;
    for (let i = 0; i < np; i++) start[i + 1] += start[i];
    const fan = this.fan = new Uint32Array(corner.length), fill = start.slice();
    for (let t = 0; t < nt; t++) for (let k = 0; k < 3; k++) fan[fill[corner[t * 3 + k]]++] = t;
    this.#edges();
    this.#shells();
    const C = this.C = new Float64Array(nt * 3);
    for (let t = 0; t < nt; t++)
      for (let k = 0; k < 3; k++) C[t * 3 + k] = (P[F[t * 3] * 3 + k] + P[F[t * 3 + 1] * 3 + k] + P[F[t * 3 + 2] * 3 + k]) / 3;
    this.trees = parts.map(p =>
      new Tree(F, Uint32Array.from({ length: p.triangles }, (_, i) => p.t0 + i), P, t => this.boneOf[t]));
    this.restTrees = this.trees.map(t => t.copy(P));
    this.reach = new Map();
    this.work = {
      dist: new Float64Array(np).fill(Infinity),
      heap: new Heap(),
      points: [],
      tris: [],
      triDist: new Float32Array(nt).fill(Infinity)
    };
    // clusters: small groups of neighbouring triangles, moved by the same bone
    this.clusterOf = new Uint32Array(nt);
    this.clusters = [];
    this.trees.forEach(tree =>
      tree.rank.forEach((r, id) => {
        if (r !== 1) return;
        const c = this.clusters.length;
        this.clusters.push({ tree, from: tree.from[id], to: tree.to[id] });
        for (let q = tree.from[id]; q < tree.to[id]; q++) this.clusterOf[tree.order[q]] = c;
      }));
    this.thick = new Float32Array(this.clusters.length);
    this.sheet = new Uint8Array(this.clusters.length);
  }

  #edges() { // neighbours of each point with their distance, and the open border
    const { corner, triangles: nt, P, vertices: np } = this, key = new Map(), a = [], b = [], first = [], uses = [];
    for (let t = 0; t < nt; t++)
      for (let k = 0; k < 3; k++) {
        let u = corner[t * 3 + k], v = corner[t * 3 + (k + 1) % 3];
        if (u === v) continue;
        if (u > v) { const x = u; u = v; v = x; }
        const id = u * np + v, e = key.get(id);
        if (e === undefined) {
          key.set(id, a.length);
          a.push(u);
          b.push(v);
          first.push(t * 3 + (k + 2) % 3);
          uses.push(1);
        } else {
          uses[e]++;
          if (uses[e] === 2) this.#across(a, b, first, corner, t, k, e);
        }
      }
    const n = a.length;
    this.border = new Uint8Array(np);
    for (let e = 0; e < n; e++) if (uses[e] === 1) { this.border[a[e]] = 1; this.border[b[e]] = 1; }
    // Shortcut over each pair of neighbouring triangles, laid flat. Without it, walking only along edges makes
    // distances too long.
    const extra = this.shortcuts || [],
      m = n + extra.length / 3,
      deg = this.webStart = new Uint32Array(np + 1),
      len = new Float64Array(m),
      A = Uint32Array.from({ length: m }, (_, i) => i < n ? a[i] : extra[(i - n) * 3]),
      B = Uint32Array.from({ length: m }, (_, i) => i < n ? b[i] : extra[(i - n) * 3 + 1]);
    for (let e = 0; e < m; e++) {
      len[e] = e < n
        ? Math.hypot(P[A[e] * 3] - P[B[e] * 3], P[A[e] * 3 + 1] - P[B[e] * 3 + 1], P[A[e] * 3 + 2] - P[B[e] * 3 + 2])
        : extra[(e - n) * 3 + 2];
      deg[A[e] + 1]++;
      deg[B[e] + 1]++;
    }
    for (let i = 0; i < np; i++) deg[i + 1] += deg[i];
    const to = this.webTo = new Uint32Array(m * 2), d = this.webLength = new Float32Array(m * 2), fill = deg.slice();
    for (let e = 0; e < m; e++) {
      let k = fill[A[e]]++;
      to[k] = B[e];
      d[k] = len[e];
      k = fill[B[e]]++;
      to[k] = A[e];
      d[k] = len[e];
    }
    delete this.shortcuts;
  }

  #across(a, b, first, corner, t, k, e) {
    const { P } = this, p = corner[first[e]], q = corner[t * 3 + (k + 2) % 3], u = a[e] * 3, v = b[e] * 3;
    if (p === q) return;
    const L = Math.hypot(P[v] - P[u], P[v + 1] - P[u + 1], P[v + 2] - P[u + 2]);
    if (L === 0) return;
    const flat = i => {
      const x = P[i * 3] - P[u],
        y = P[i * 3 + 1] - P[u + 1],
        z = P[i * 3 + 2] - P[u + 2],
        s = (x * (P[v] - P[u]) + y * (P[v + 1] - P[u + 1]) + z * (P[v + 2] - P[u + 2])) / L;
      return [s, Math.sqrt(Math.max(0, x * x + y * y + z * z - s * s))];
    };
    const [s1, h1] = flat(p), [s2, h2] = flat(q), s = s1 + (s2 - s1) * h1 / (h1 + h2 || 1);
    if (s < 0 || s > L) return; // the straight line would leave the two triangles
    (this.shortcuts ||= []).push(p, q, Math.hypot(s1 - s2, h1 + h2));
  }

  #shells() { // connected pieces of surface
    const { vertices: np, corner, triangles: nt, P, F, partOf } = this,
      up = new Int32Array(np).map((_, i) => i),
      find = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
    for (let t = 0; t < nt; t++) {
      const a = find(corner[t * 3]);
      up[find(corner[t * 3 + 1])] = a;
      up[find(corner[t * 3 + 2])] = a;
    }
    const id = new Map();
    this.shellOf = new Uint32Array(nt);
    this.shells = [];
    for (let t = 0; t < nt; t++) {
      const r = find(corner[t * 3]);
      let s = id.get(r);
      if (s === undefined) {
        s = this.shells.length;
        id.set(r, s);
        this.shells.push({ id: s, parts: [], triangles: [], sides: 0, open: 0, volume: 0 });
      }
      this.shellOf[t] = s;
      const S = this.shells[s];
      S.triangles.push(t);
      if (S.parts[S.parts.length - 1] !== partOf[t] && !S.parts.includes(partOf[t])) S.parts.push(partOf[t]);
      S.sides += 3;
      const a = F[t * 3] * 3, b = F[t * 3 + 1] * 3, c = F[t * 3 + 2] * 3;
      S.volume += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) + P[a + 1] * (P[b + 2] * P[c] - P[b] * P[c + 2])
        + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
    }
    const seen = new Map();
    for (let t = 0; t < nt; t++)
      for (let k = 0; k < 3; k++) {
        const u = corner[t * 3 + k], v = corner[t * 3 + (k + 1) % 3];
        if (u === v) continue;
        const key = u < v ? u * np + v : v * np + u;
        seen.set(key, (seen.get(key) || 0) + (u < v ? 1 : -1));
      }
    for (let t = 0; t < nt; t++)
      for (let k = 0; k < 3; k++) {
        const u = corner[t * 3 + k], v = corner[t * 3 + (k + 1) % 3];
        if (u === v) continue;
        if (seen.get(u < v ? u * np + v : v * np + u) !== 0) this.shells[this.shellOf[t]].open++;
      }
    for (const S of this.shells) {
      S.closed = S.open === 0 && S.triangles.length >= 4;
      S.inverted = S.volume < 0 && S.open < S.sides * .05;
      const set = new Set();
      for (const t of S.triangles) for (let k = 0; k < 3; k++) set.add(corner[t * 3 + k]);
      S.points = Uint32Array.from(set);
      S.triangles = Uint32Array.from(S.triangles);
    }
  }

  /** Mean length of the three edges of a triangle in the rest pose. */
  edge(t) {
    const { F, P } = this,
      a = F[t * 3] * 3,
      b = F[t * 3 + 1] * 3,
      c = F[t * 3 + 2] * 3,
      d = (i, j) => Math.hypot(P[i] - P[j], P[i + 1] - P[j + 1], P[i + 2] - P[j + 2]);
    return (d(a, b) + d(b, c) + d(c, a)) / 3;
  }

  /**
   * How thick the body is under a triangle in the rest pose. Measured once for each small cluster of triangles: rays go
   * inward from some of them, and the middle value of the distances to the far side is kept. A surface without a far
   * side (a cape, a hair card) counts as three edges thick.
   */
  thickness(t) {
    const id = this.clusterOf[t];
    if (this.thick[id]) return this.thick[id];
    const { F, P, C, eps, shellOf } = this,
      { tree, from, to } = this.clusters[id],
      n = Math.min(9, to - from),
      found = [],
      edges = [];
    for (let i = 0; i < n; i++) {
      const u = tree.order[from + Math.floor((i + .5) * (to - from) / n)],
        shell = this.shells[shellOf[u]],
        a = F[u * 3] * 3,
        b = F[u * 3 + 1] * 3,
        c = F[u * 3 + 2] * 3,
        ux = P[b] - P[a],
        uy = P[b + 1] - P[a + 1],
        uz = P[b + 2] - P[a + 2],
        vx = P[c] - P[a],
        vy = P[c + 1] - P[a + 1],
        vz = P[c + 2] - P[a + 2];
      const x = uy * vz - uz * vy,
        y = uz * vx - ux * vz,
        z = ux * vy - uy * vx,
        l = Math.hypot(x, y, z),
        inward = shell.inverted ? 1 : -1;
      edges.push(this.edge(u));
      if (!l) continue;
      let far = Infinity;
      for (const k of shell.parts)
        ray(this.restTrees[k], C[u * 3], C[u * 3
          + 1], C[u * 3
          + 2], inward * x / l, inward * y / l, inward * z / l, far, (d, q, facing) => {
            if (q !== u && d > eps * 20 && d < far && facing * inward < 0 && shellOf[q] === shell.id) return far = d;
          });
      found.push(far);
    }
    found.sort((p, q) => p - q);
    let r = found[found.length >> 1];
    this.sheet[id] = r < Infinity ? 0 : 1;
    if (this.sheet[id]) r = 3 * edges.reduce((s, e) => s + e, 0) / edges.length;
    return this.thick[id] = r || eps;
  }

  /**
   * Does a shell go around something (a body, a sleeve, a jacket)? The other kind is a sheet, such as a cape: it has a
   * front and a back, but no inside.
   */
  hollow(shell) {
    const S = this.shells[shell];
    if (S.hollow === undefined) {
      let far = 0, n = 0;
      const step = Math.max(1, S.triangles.length >> 6);
      for (let i = 0; i < S.triangles.length; i += step) {
        this.thickness(S.triangles[i]);
        far += 1 - this.sheet[this.clusterOf[S.triangles[i]]];
        n++;
      }
      S.hollow = far > n / 2;
    }
    return S.hollow;
  }

  /**
   * How much of a shell surrounds a point in the rest pose: 1 inside, 0 outside, and in between near an opening (the
   * "winding number").
   */
  around(shell, x, y, z) {
    const { F, P } = this;
    let sum = 0;
    for (const t of this.shells[shell].triangles) {
      const a = F[t * 3] * 3,
        b = F[t * 3 + 1] * 3,
        c = F[t * 3 + 2] * 3,
        ax = P[a] - x,
        ay = P[a + 1] - y,
        az = P[a + 2] - z,
        bx = P[b] - x,
        by = P[b + 1] - y,
        bz = P[b + 2] - z,
        cx = P[c] - x,
        cy = P[c + 1] - y,
        cz = P[c + 2] - z,
        A = Math.sqrt(ax * ax + ay * ay + az * az),
        B = Math.sqrt(bx * bx + by * by + bz * bz),
        C = Math.sqrt(cx * cx + cy * cy + cz * cz);
      sum += Math.atan2(
        ax * (by * cz - bz * cy) + ay * (bz * cx - bx * cz) + az * (bx * cy - by * cx),
        A * B * C + (ax * bx + ay * by + az * bz) * C + (bx * cx + by * cy + bz * cz) * A + (cx * ax + cy * ay + cz * az) * B
      );
    }
    return Math.abs(sum / (2 * Math.PI));
  }

  /**
   * Walks along the surface from one or more triangles to all triangles within `limit`.
   * Returns { tris, dist }: the triangles that were reached, and for each triangle its distance. Both are reused by the
   * next call.
   */
  walk(seeds, limit) {
    const { corner, webStart, webTo, webLength, fanStart, fan, P, C, work } = this,
      { dist, heap, points, tris, triDist } = work;
    for (const t of tris) triDist[t] = Infinity;
    tris.length = 0;
    const reach = (p, d) => {
      const e = dist[p];
      if (d >= e) return;
      if (e === Infinity) points.push(p);
      dist[p] = d;
      heap.push(p, d);
    };
    for (const t of seeds) {
      if (triDist[t] === Infinity) tris.push(t);
      triDist[t] = 0;
      for (let k = 0; k < 3; k++) {
        const p = corner[t * 3 + k];
        reach(p, Math.hypot(P[p * 3] - C[t * 3], P[p * 3 + 1] - C[t * 3 + 1], P[p * 3 + 2] - C[t * 3 + 2]));
      }
    }
    while (heap.size) {
      const d = heap.key(), p = heap.pop();
      if (d > dist[p]) continue;
      if (d > limit) break;
      const x = P[p * 3], y = P[p * 3 + 1], z = P[p * 3 + 2];
      for (let i = fanStart[p]; i < fanStart[p + 1]; i++) {
        const t = fan[i],
          u = x - C[t * 3],
          v = y - C[t * 3 + 1],
          w = z - C[t * 3 + 2],
          e = d + Math.sqrt(u * u + v * v + w * w);
        if (e <= limit && e < triDist[t]) { if (triDist[t] === Infinity) tris.push(t); triDist[t] = e; }
      }
      for (let i = webStart[p]; i < webStart[p + 1]; i++) { const e = d + webLength[i]; if (e <= limit) reach(webTo[i], e); }
    }
    heap.clear();
    for (const p of points) dist[p] = Infinity;
    points.length = 0;
    return { tris, dist: triDist };
  }

  /**
   * Distance along the rest surface between two triangles, or Infinity when it is more than limitOf(a) or when they are
   * not connected.
   */
  apart(a, b, limitOf) {
    if (this.shellOf[a] !== this.shellOf[b]) return Infinity;
    if (!this.reach.has(a) && this.reach.has(b)) { const t = a; a = b; b = t; }
    let r = this.reach.get(a);
    if (!r) {
      const w = this.walk([a], limitOf(a)), ids = Uint32Array.from(w.tris).sort();
      r = { ids, d: Float32Array.from(ids, t => w.dist[t]) };
      if (this.reach.size > 20000) this.reach.clear();
      this.reach.set(a, r);
    }
    let lo = 0, hi = r.ids.length - 1;
    while (lo <= hi) {
      const m = (lo + hi) >> 1;
      if (r.ids[m] === b) return r.d[m];
      if (r.ids[m] < b) lo = m + 1; else hi = m - 1;
    }
    return Infinity;
  }

  /**
   * For testing a part against itself. Returns kin(x, y): are ALL triangles of tree node x a fold with ALL triangles of
   * node y (see clash.js, question 3)?
   * If so the pair can be skipped. Without this, most of the time goes into testing neighbours again and again.
   */
  kin(part, limitOf) {
    const tree = this.restTrees[part],
      N = tree.left.length,
      close = new Set(),
      done = new Uint8Array(N),
      size = i => tree.to[i] - tree.from[i];
    const at = [new Int32Array(this.triangles), new Int32Array(this.triangles)];
    for (let i = 0; i < N; i++)
      for (const [k, yes] of [[0, tree.left[i] < 0], [1, tree.rank[i] === 1]])
        if (yes) for (let q = tree.from[i]; q < tree.to[i]; q++) at[k][tree.order[q]] = i;
    const explore = (x, level) => {
      done[x] = 1;
      const mid = tree.order[(tree.from[x] + tree.to[x]) >> 1], limit = limitOf(mid);
      let edge = 0;
      for (let q = tree.from[x]; q < tree.to[x]; q++) edge += this.edge(tree.order[q]);
      edge /= size(x);
      const { tris, dist } = this.walk([mid], Math.min(limit, edge * (level ? 9 : 4.5))), far = new Map();
      for (const t of tris) {
        const y = at[level][t];
        const f = far.get(y);
        if (f) { f[0]++; if (dist[t] > f[1]) f[1] = dist[t]; } else far.set(y, [1, dist[t]]);
      }
      const own = far.get(x);
      if (!own || own[0] < size(x)) return;
      for (const [y, [n, d]] of far)
        if (n === size(y) && own[1] + d <= Math.min(limit, limitOf(tree.order[tree.from[y]]))) close.add(x * N + y);
    };
    return (x, y) => {
      const level = tree.rank[x] === 1 && tree.rank[y] === 1 ? 1 : 0;
      if (!done[x]) explore(x, level);
      if (close.has(x * N + y)) return true;
      if (!done[y]) explore(y, level);
      return close.has(y * N + x);
    };
  }

  /** The triangle of another shell that lies nearest to triangle t in the rest pose. */
  anchor(t, shell) {
    const x = this.C[t * 3], y = this.C[t * 3 + 1], z = this.C[t * 3 + 2];
    let best = null;
    for (const i of this.shells[shell].parts) {
      const n = nearest(this.restTrees[i], x, y, z, best ? best.d : Infinity, u => this.shellOf[u] === shell);
      if (n.t >= 0) best = { t: n.t, d: n.d };
    }
    return best;
  }
}

class Heap { // smallest first
  constructor() { this.k = []; this.v = []; }
  get size() { return this.k.length; }
  key() { return this.k[0]; }
  clear() { this.k.length = this.v.length = 0; }

  push(v, k) {
    const K = this.k, V = this.v;
    let i = K.length;
    K.push(k);
    V.push(v);
    while (i) { const p = (i - 1) >> 1; if (K[p] <= k) break; K[i] = K[p]; V[i] = V[p]; i = p; }
    K[i] = k;
    V[i] = v;
  }

  pop() {
    const K = this.k, V = this.v, top = V[0], k = K.pop(), v = V.pop(), n = K.length;
    if (n) {
      let i = 0;
      for (; ;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && K[c + 1] < K[c]) c++;
        if (K[c] >= k) break;
        K[i] = K[c];
        V[i] = V[c];
        i = c;
      }
      K[i] = k;
      V[i] = v;
    }
    return top;
  }
}

// Vertices of one part at the same place become one point. Vertices of different parts are joined only where both parts
// have an open border: a head that continues a neck is one surface, but a shirt edge that ends on the skin is not part
// of the skin.
function weld(P, parts, F, tolerance) {
  const n = P.length / 3,
    point = new Uint32Array(n),
    size = 1 << Math.max(8, Math.ceil(Math.log2(n * 2 + 1))),
    mask = size - 1,
    inv = 1 / (tolerance * 4),
    tol2 = tolerance * tolerance;
  const group = (list, add) => {
    const head = new Int32Array(size).fill(-1),
      next = new Int32Array(n).fill(-1),
      hash = (x, y, z) => (Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791)) & mask;
    for (const i of list) {
      const x = P[i * 3] * inv,
        y = P[i * 3 + 1] * inv,
        z = P[i * 3 + 2] * inv,
        X = Math.floor(x),
        Y = Math.floor(y),
        Z = Math.floor(z);
      let hit = -1;
      const x0 = x - X < .5 ? X - 1 : X, y0 = y - Y < .5 ? Y - 1 : Y, z0 = z - Z < .5 ? Z - 1 : Z;
      for (let c = 0; c < 8 && hit < 0; c++)
        for (let j = head[hash(x0 + (c & 1), y0 + (c >> 1 & 1), z0 + (c >> 2))]; j >= 0; j = next[j])
          if ((P[i * 3] - P[j * 3]) ** 2 + (P[i * 3 + 1] - P[j * 3 + 1]) ** 2 + (P[i * 3 + 2] - P[j * 3 + 2]) ** 2 <= tol2) {
            hit = j;
            break;
          }
      if (hit >= 0) add(i, hit); else { add(i, i); const h = hash(X, Y, Z); next[i] = head[h]; head[h] = i; }
    }
  };
  for (const p of parts)
    group({ *[Symbol.iterator]() { for (let i = p.v0; i < p.v0 + p.count; i++) yield i; } }, (i, j) => { point[i] = j; });
  if (parts.length < 2) return point;
  const uses = new Map();
  for (let t = 0; t < F.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = point[F[t + k]], b = point[F[t + (k + 1) % 3]];
      if (a === b) continue;
      const key = a < b ? a * n + b : b * n + a;
      uses.set(key, (uses.get(key) || 0) + 1);
    }
  const open = new Set();
  for (const [key, c] of uses) if (c === 1) { const b = key % n; open.add(b); open.add((key - b) / n); }
  if (!open.size) return point;
  const joined = new Map();
  group([...open].sort((a, b) => a - b), (i, j) => joined.set(i, j));
  for (let i = 0; i < n; i++) { const j = joined.get(point[i]); if (j !== undefined) point[i] = j; }
  return point;
}
