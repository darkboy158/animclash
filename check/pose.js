// Poses a model from gltf.js: samples a clip at any time and moves the vertices (shape keys, then bones).

const compose = (out, o, t, ti, r, ri, s, si) => {
  const x = r[ri], y = r[ri + 1], z = r[ri + 2], w = r[ri + 3], a = s[si], b = s[si + 1], c = s[si + 2];
  out[o] = (1 - 2 * (y * y + z * z)) * a;
  out[o + 1] = 2 * (x * y + z * w) * a;
  out[o + 2] = 2 * (x * z - y * w) * a;
  out[o + 3] = 0;
  out[o + 4] = 2 * (x * y - z * w) * b;
  out[o + 5] = (1 - 2 * (x * x + z * z)) * b;
  out[o + 6] = 2 * (y * z + x * w) * b;
  out[o + 7] = 0;
  out[o + 8] = 2 * (x * z + y * w) * c;
  out[o + 9] = 2 * (y * z - x * w) * c;
  out[o + 10] = (1 - 2 * (x * x + y * y)) * c;
  out[o + 11] = 0;
  out[o + 12] = t[ti];
  out[o + 13] = t[ti + 1];
  out[o + 14] = t[ti + 2];
  out[o + 15] = 1;
};
/** out = a * b, 4 x 4 matrices stored column by column. `out` may not be `a` or `b`. */
export const multiply = (out, o, a, i, b, j) => {
  for (let c = 0; c < 4; c++) {
    const x = b[j + c * 4], y = b[j + c * 4 + 1], z = b[j + c * 4 + 2], w = b[j + c * 4 + 3];
    for (let r = 0; r < 4; r++) out[o + c * 4 + r] = a[i + r] * x + a[i + 4 + r] * y + a[i + 8 + r] * z + a[i + 12 + r] * w;
  }
};
/** Inverse of a matrix whose last row is 0 0 0 1. Returns null when it has no inverse (scale of zero). */
export const invert = (m, i = 0) => {
  const a = m[i],
    b = m[i + 4],
    c = m[i + 8],
    d = m[i + 1],
    e = m[i + 5],
    f = m[i + 9],
    g = m[i + 2],
    h = m[i + 6],
    k = m[i + 10],
    x = m[i + 12],
    y = m[i + 13],
    z = m[i + 14];
  const A = e * k - f * h, B = f * g - d * k, C = d * h - e * g, det = a * A + b * B + c * C;
  if (!(Math.abs(det) > 1e-30)) return null;
  const n = 1 / det, o = new Float64Array(16);
  o[0] = A * n;
  o[4] = (c * h - b * k) * n;
  o[8] = (b * f - c * e) * n;
  o[1] = B * n;
  o[5] = (a * k - c * g) * n;
  o[9] = (c * d - a * f) * n;
  o[2] = C * n;
  o[6] = (b * g - a * h) * n;
  o[10] = (a * e - b * d) * n;
  o[12] = -(o[0] * x + o[4] * y + o[8] * z);
  o[13] = -(o[1] * x + o[5] * y + o[9] * z);
  o[14] = -(o[2] * x + o[6] * y + o[10] * z);
  o[15] = 1;
  return o;
};

const normalize4 = (v, i) => {
  const l = Math.hypot(v[i], v[i + 1], v[i + 2], v[i + 3]) || 1;
  v[i] /= l;
  v[i + 1] /= l;
  v[i + 2] /= l;
  v[i + 3] /= l;
};

/** Value of one animation channel at time t, written to out[o...]. */
export function sampleChannel(channel, t, out, o) {
  const { times: T, values: V, size: n, interpolation } = channel,
    last = T.length - 1,
    cubic = interpolation === 'CUBICSPLINE',
    step = cubic ? n * 3 : n,
    mid = cubic ? n : 0;
  let k = 0;
  if (t >= T[last])
    k = last;
  else if (t > T[0]) {
    let lo = 0, hi = last;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; }
    k = lo;
  }
  if (k === last || t <= T[0] || interpolation === 'STEP') { for (let c = 0; c < n; c++) out[o + c] = V[k * step + mid + c]; }
  else {
    const h = T[k + 1] - T[k], u = h > 0 ? (t - T[k]) / h : 0, a = k * step + mid, b = a + step;
    if (cubic) {
      const u2 = u * u, u3 = u2 * u, h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = 3 * u2 - 2 * u3, h11 = u3 - u2;
      for (let c = 0; c < n; c++)
        out[o + c] = h00 * V[a + c] + h10 * h * V[a + n + c] + h01 * V[b + c] + h11 * h * V[b - n + c];
    } else if (channel.path === 'rotation') {
      let d = V[a] * V[b] + V[a + 1] * V[b + 1] + V[a + 2] * V[b + 2] + V[a + 3] * V[b + 3], sign = 1, p = 1 - u, q = u;
      if (d < 0) { d = -d; sign = -1; }
      if (d < .9999) { const w = Math.acos(d), s = Math.sin(w); p = Math.sin((1 - u) * w) / s; q = Math.sin(u * w) / s; }
      for (let c = 0; c < 4; c++) out[o + c] = p * V[a + c] + q * sign * V[b + c];
    } else for (let c = 0; c < n; c++) out[o + c] = V[a + c] + (V[b + c] - V[a + c]) * u;
  }
  if (channel.path === 'rotation') normalize4(out, o);
}

export class Poser {
  constructor(model) {
    this.model = model;
    const n = model.nodes.length;
    this.T0 = new Float64Array(n * 3);
    this.R0 = new Float64Array(n * 4);
    this.S0 = new Float64Array(n * 3);
    model.nodes.forEach((node, i) => { this.T0.set(node.t, i * 3); this.R0.set(node.r, i * 4); this.S0.set(node.s, i * 3); });
    this.T = this.T0.slice();
    this.R = this.R0.slice();
    this.S = this.S0.slice();
    this.local = new Float64Array(16);
    /** One entry for every surface in the scene: a mesh part, placed by one node. */
    this.parts = [];
    for (const i of model.order) {
      const node = model.nodes[i];
      if (node.mesh < 0 || !node.shown) continue;
      const mesh = model.meshes[node.mesh];
      for (const prim of mesh.prims)
        this.parts.push({
          node: i,
          prim,
          mesh: node.mesh,
          skin: prim.J && node.skin >= 0 ? node.skin : -1,
          count: prim.P.length / 3,
          label: partName(node, mesh, prim, mesh.prims.length > 1)
        });
    }
    const used = new Map();
    for (const p of this.parts) { const k = used.get(p.label) || 0; used.set(p.label, k + 1); if (k) p.label += ` (${k + 1})`; }
    this.shape = new Map(); // node -> current shape key weights
    this.joints = model.skins.map(s => new Float64Array(s.joints.length * 16));
    this.isJoint = new Uint8Array(n);
    for (const s of model.skins) for (const j of s.joints) this.isJoint[j] = 1;
  }

  /** World matrices of all nodes at time t of a clip. clip = null gives the pose stored in the file. */
  world(clip, t, out = new Float64Array(this.model.nodes.length * 16)) {
    const { nodes, order, meshes } = this.model, { T, R, S, local } = this, moved = new Uint8Array(nodes.length);
    T.set(this.T0);
    R.set(this.R0);
    S.set(this.S0);
    this.shape.clear();
    if (clip) for (const ch of clip.channels) {
      if (ch.path === 'weights') {
        const w = new Float64Array(ch.size);
        sampleChannel(ch, t, w, 0);
        this.shape.set(ch.node, w);
        continue;
      }
      moved[ch.node] = 1;
      if (ch.path === 'rotation')
        sampleChannel(ch, t, R, ch.node * 4);
      else
        sampleChannel(ch, t, ch.path === 'translation' ? T : S, ch.node * 3);
    }
    for (const i of order) {
      const node = nodes[i], o = i * 16;
      let from = local;
      if (node.matrix && !moved[i]) from = node.matrix; else compose(local, 0, T, i * 3, R, i * 4, S, i * 3);
      if (node.parent < 0)
        for (let k = 0; k < 16; k++) out[o + k] = from[k];
      else
        multiply(out, o, out, node.parent * 16, from, 0);
      if (node.mesh >= 0 && !this.shape.has(i)) {
        const w = node.weights || meshes[node.mesh].weights;
        if (w) this.shape.set(i, w);
      }
    }
    return out;
  }

  /**
   * World matrices of the pose in which the character was bound to its bones (often a T or A pose).
   * Bones come from the inverse bind matrices; everything else hangs below its parent as the file stores it.
   */
  bindWorld() {
    const { nodes, order, skins } = this.model,
      stored = this.world(null, 0),
      shape = new Map(this.shape),
      bone = new Map(),
      tmp = new Float64Array(16);
    const bySize = skins.map((s, i) => i).filter(i => this.parts.some(p => p.skin === i))
      .sort((a, b) => skins[b].joints.length - skins[a].joints.length);
    for (const s of bySize) {
      const { joints, inverseBind } = skins[s],
        known = joints.findIndex(j => bone.has(j)),
        k = known >= 0 ? known : 0,
        base = new Float64Array(16);
      // base: the constant placement of the bound mesh. All bones agree on it; it is read from one of them.
      multiply(
        base,
        0,
        known >= 0 ? bone.get(joints[k]) : stored.subarray(joints[k] * 16, joints[k] * 16 + 16),
        0,
        inverseBind,
        k * 16
      );
      joints.forEach((j, i) => {
        if (bone.has(j)) return;
        const inv = invert(inverseBind, i * 16);
        if (!inv) return;
        multiply(tmp, 0, base, 0, inv, 0);
        bone.set(j, tmp.slice());
      });
    }
    const out = new Float64Array(stored.length);
    for (const i of order) {
      const node = nodes[i];
      if (bone.has(i)) { out.set(bone.get(i), i * 16); continue; }
      let from = node.matrix;
      if (!from) { from = this.local; compose(from, 0, this.T0, i * 3, this.R0, i * 4, this.S0, i * 3); }
      if (node.parent < 0) out.set(from, i * 16); else multiply(out, i * 16, out, node.parent * 16, from, 0);
    }
    this.shape = shape;
    return out;
  }

  /** Call once per pose, before place(). */
  prepare(world) {
    this.model.skins.forEach((skin, s) => {
      const M = this.joints[s];
      skin.joints.forEach((j, i) => multiply(M, i * 16, world, j * 16, skin.inverseBind, i * 16));
    });
    this.current = world;
  }

  /** Vertex positions of one part in world space, written to out from index `at`. */
  place(part, out, at = 0) {
    const { prim, skin } = part, weights = prim.targets.length ? this.shape.get(part.node) : null, n = part.count;
    let P = prim.P;
    if (weights) {
      P = part.shaped || (part.shaped = new Float64Array(P.length));
      P.set(prim.P);
      for (let k = 0; k < prim.targets.length && k < weights.length; k++) {
        const w = weights[k], D = prim.targets[k];
        if (w && D) for (let i = 0; i < P.length; i++) P[i] += D[i] * w;
      }
    }
    if (skin < 0) {
      const M = this.current,
        m = part.node * 16,
        a = M[m],
        b = M[m + 1],
        c = M[m + 2],
        d = M[m + 4],
        e = M[m + 5],
        f = M[m + 6],
        g = M[m + 8],
        h = M[m + 9],
        k = M[m + 10],
        x = M[m + 12],
        y = M[m + 13],
        z = M[m + 14];
      for (let i = 0; i < n; i++) {
        const u = P[i * 3], v = P[i * 3 + 1], w = P[i * 3 + 2], o = at + i * 3;
        out[o] = a * u + d * v + g * w + x;
        out[o + 1] = b * u + e * v + h * w + y;
        out[o + 2] = c * u + f * v + k * w + z;
      }
      return out;
    }
    const M = this.joints[skin], { J, W, influences: c } = prim;
    for (let i = 0; i < n; i++) {
      const u = P[i * 3], v = P[i * 3 + 1], w = P[i * 3 + 2];
      let x = 0, y = 0, z = 0;
      for (let k = i * c, end = k + c; k < end; k++) {
        const g = W[k];
        if (g === 0) continue;
        const m = J[k] * 16;
        x += g * (M[m] * u + M[m + 4] * v + M[m + 8] * w + M[m + 12]);
        y += g * (M[m + 1] * u + M[m + 5] * v + M[m + 9] * w + M[m + 13]);
        z += g * (M[m + 2] * u + M[m + 6] * v + M[m + 10] * w + M[m + 14]);
      }
      const o = at + i * 3;
      out[o] = x;
      out[o + 1] = y;
      out[o + 2] = z;
    }
    return out;
  }
}

function partName(node, mesh, prim, several) {
  const name = node.name || mesh.name || `mesh ${node.mesh + 1}`;
  return several ? `${name} / ${prim.material || `part ${prim.index + 1}`}` : name;
}
