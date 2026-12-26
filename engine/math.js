// Small vector and quaternion library. Centimetres, X ahead, Y right, Z up, left handed (the axes of Unreal Engine).
// Quaternions are [x, y, z, w].
export const RAD = Math.PI / 180, DEG = 180 / Math.PI;
export const clamp = (x, a, b) => x < a ? a : x > b ? b : x;
export const lerp = (a, b, t) => a + (b - a) * t;

export const smooth = (a, b, x) => {
  x = clamp((x - a) / (b - a || 1e-9), 0, 1);
  return x * x * (3 - 2 * x);
};

export const minjerk = u => u <= 0 ? 0 : u >= 1 ? 1 : u * u * u * (10 + u * (-15 + 6 * u));
export const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, s) => [a[0] * s, a[1] * s, a[2] * s],
  mad: (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: a => Math.hypot(a[0], a[1], a[2]),
  norm: a => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1e-12;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  lerp: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
  dist: (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
};
export const Q = {
  id: () => [0, 0, 0, 1],
  mul(a, b) {
    return [
      a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
      a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
      a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
      a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
    ];
  },
  inv: q => [-q[0], -q[1], -q[2], q[3]],
  rot(q, v) {
    const x = q[0], y = q[1], z = q[2], w = q[3], tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]),
      tz = 2 * (x * v[1] - y * v[0]);
    return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
  },
  norm: q => {
    const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
    return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
  },
  axis: (a, rad) => {
    const s = Math.sin(rad / 2);
    return [a[0] * s, a[1] * s, a[2] * s, Math.cos(rad / 2)];
  },
  exp: r => {
    const a = Math.hypot(r[0], r[1], r[2]);
    if (a < 1e-9) return [r[0] / 2, r[1] / 2, r[2] / 2, 1];
    const s = Math.sin(a / 2) / a;
    return [r[0] * s, r[1] * s, r[2] * s, Math.cos(a / 2)];
  },
  log: q => {
    let s = q[3] < 0 ? -1 : 1;
    const x = q[0] * s, y = q[1] * s, z = q[2] * s, w = q[3] * s, n = Math.hypot(x, y, z);
    if (n < 1e-9) return [2 * x, 2 * y, 2 * z];
    const k = 2 * Math.atan2(n, w) / n;
    return [x * k, y * k, z * k];
  },
  slerp(a, b, t) {
    let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = 1;
    if (d < 0) {
      d = -d;
      s = -1;
    }
    if (d > .99999)
      return Q.norm([lerp(a[0], b[0] * s, t), lerp(a[1], b[1] * s, t), lerp(a[2], b[2] * s, t), lerp(a[3], b[3] * s, t)]);
    const o = Math.acos(d), k = 1 / Math.sin(o), p = Math.sin((1 - t) * o) * k, q = Math.sin(t * o) * k * s;
    return [a[0] * p + b[0] * q, a[1] * p + b[1] * q, a[2] * p + b[2] * q, a[3] * p + b[3] * q];
  },
  // cubic between two rotations with the given turn rates at both ends (radians per segment, each in the body's own
  // frame); keeps the turn rate exact on any axis
  herm(a, b, m0, m1, u) {
    const w1 = [m0[0] / 3, m0[1] / 3, m0[2] / 3],
      w3 = [m1[0] / 3, m1[1] / 3, m1[2] / 3],
      w2 = Q.log(Q.mul(Q.mul(Q.exp([-w1[0], -w1[1], -w1[2]]), Q.mul(Q.inv(a), b)), Q.exp([-w3[0], -w3[1], -w3[2]]))),
      v = 1 - u,
      k1 = 1 - v * v * v,
      k2 = u * u * (3 - 2 * u),
      k3 = u * u * u;
    return Q.norm(
      Q.mul(
        Q.mul(Q.mul(a, Q.exp([w1[0] * k1, w1[1] * k1, w1[2] * k1])), Q.exp([w2[0] * k2, w2[1] * k2, w2[2] * k2])),
        Q.exp([w3[0] * k3, w3[1] * k3, w3[2] * k3])
      )
    );
  },
  // evenly spaced samples z, a, b, c: smooth through a and b. z or c may be missing at the ends
  cubic(z, a, b, c, u) {
    const d = Q.log(Q.mul(Q.inv(a), b)), p = z ? Q.log(Q.mul(Q.inv(z), a)) : d, n = c ? Q.log(Q.mul(Q.inv(b), c)) : d;
    return Q.herm(
      a,
      b,
      [(p[0] + d[0]) / 2, (p[1] + d[1]) / 2, (p[2] + d[2]) / 2],
      [(d[0] + n[0]) / 2, (d[1] + n[1]) / 2, (d[2] + n[2]) / 2],
      u
    );
  },
  angle: (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]))),
  // degrees: pitch up, yaw right, roll clockwise
  euler(pitch, yaw, roll) {
    const p = pitch * RAD / 2, y = yaw * RAD / 2, r = roll * RAD / 2, sp = Math.sin(p), cp = Math.cos(p), sy = Math.sin(y),
      cy = Math.cos(y), sr = Math.sin(r), cr = Math.cos(r);
    return [cr * sp * sy - sr * cp * cy, -cr * sp * cy - sr * cp * sy, cr * cp * sy - sr * sp * cy, cr * cp * cy + sr * sp * sy];
  },
  toEuler(q) {
    const [x, y, z, w] = q, s = z * x - w * y, yaw = Math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)) * DEG;
    if (s < -.4999995) return [-90, yaw, (-yaw - 2 * Math.atan2(x, w) * DEG)];
    if (s > .4999995) return [90, yaw, (yaw - 2 * Math.atan2(x, w) * DEG)];
    return [Math.asin(2 * s) * DEG, yaw, Math.atan2(-2 * (w * x + y * z), 1 - 2 * (x * x + y * y)) * DEG];
  },
  // shortest rotation taking unit a to unit b
  between(a, b) {
    const d = v3.dot(a, b);
    if (d < -.999999) {
      const o = Math.abs(a[0]) < .9 ? [1, 0, 0] : [0, 1, 0];
      return Q.axis(v3.norm(v3.cross(a, o)), Math.PI);
    }
    const c = v3.cross(a, b);
    return Q.norm([c[0], c[1], c[2], 1 + d]);
  },
  // orientation whose columns are the given orthonormal axes
  basis(X, Y, Z) {
    const t = X[0] + Y[1] + Z[2];
    let q;
    if (t > 0) {
      const s = Math.sqrt(t + 1) * 2;
      q = [(Y[2] - Z[1]) / s, (Z[0] - X[2]) / s, (X[1] - Y[0]) / s, s / 4];
    } else if (X[0] > Y[1] && X[0] > Z[2]) {
      const s = Math.sqrt(1 + X[0] - Y[1] - Z[2]) * 2;
      q = [s / 4, (Y[0] + X[1]) / s, (Z[0] + X[2]) / s, (Y[2] - Z[1]) / s];
    } else if (Y[1] > Z[2]) {
      const s = Math.sqrt(1 + Y[1] - X[0] - Z[2]) * 2;
      q = [(Y[0] + X[1]) / s, s / 4, (Z[1] + Y[2]) / s, (Z[0] - X[2]) / s];
    } else {
      const s = Math.sqrt(1 + Z[2] - X[0] - Y[1]) * 2;
      q = [(Z[0] + X[2]) / s, (Z[1] + Y[2]) / s, s / 4, (X[1] - Y[0]) / s];
    }
    return Q.norm(q);
  },
};
// rigid transform {p,q}
export const T = {
  id: () => ({ p: [0, 0, 0], q: [0, 0, 0, 1] }),
  mul: (a, b) => ({ p: v3.add(a.p, Q.rot(a.q, b.p)), q: Q.mul(a.q, b.q) }),
  inv: a => {
    const q = Q.inv(a.q);
    return { p: Q.rot(q, v3.mul(a.p, -1)), q };
  },
  pt: (a, v) => v3.add(a.p, Q.rot(a.q, v)),
  ipt: (a, v) => Q.rot(Q.inv(a.q), v3.sub(v, a.p)),
  lerp: (a, b, t) => ({ p: v3.lerp(a.p, b.p, t), q: Q.slerp(a.q, b.q, t) }),
};

// 3x4 row-major matrix from rigid transform with optional per-axis scale
export function toMat(t, out, o, s) {
  const [x, y, z, w] = t.q, sx = s ? s[0] : 1, sy = s ? s[1] : 1, sz = s ? s[2] : 1;
  out[o] = (1 - 2 * (y * y + z * z)) * sx;
  out[o + 1] = 2 * (x * y - z * w) * sy;
  out[o + 2] = 2 * (x * z + y * w) * sz;
  out[o + 3] = t.p[0];
  out[o + 4] = 2 * (x * y + z * w) * sx;
  out[o + 5] = (1 - 2 * (x * x + z * z)) * sy;
  out[o + 6] = 2 * (y * z - x * w) * sz;
  out[o + 7] = t.p[1];
  out[o + 8] = 2 * (x * z - y * w) * sx;
  out[o + 9] = 2 * (y * z + x * w) * sy;
  out[o + 10] = (1 - 2 * (x * x + y * y)) * sz;
  out[o + 11] = t.p[2];
}

export function matMul(a, ao, b, bo, out, o) {
  for (let r = 0; r < 3; r++) {
    const a0 = a[ao + r * 4], a1 = a[ao + r * 4 + 1], a2 = a[ao + r * 4 + 2], a3 = a[ao + r * 4 + 3];
    out[o + r * 4] = a0 * b[bo] + a1 * b[bo + 4] + a2 * b[bo + 8];
    out[o + r * 4 + 1] = a0 * b[bo + 1] + a1 * b[bo + 5] + a2 * b[bo + 9];
    out[o + r * 4 + 2] = a0 * b[bo + 2] + a1 * b[bo + 6] + a2 * b[bo + 10];
    out[o + r * 4 + 3] = a0 * b[bo + 3] + a1 * b[bo + 7] + a2 * b[bo + 11] + a3;
  }
}

// deterministic noise so every bake is reproducible
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export function noise1(seed) {
  const h = i => {
    let t = Math.imul((i | 0) ^ seed, 0x27d4eb2d);
    t ^= t >>> 15;
    t = Math.imul(t, 0x85ebca6b);
    t ^= t >>> 13;
    return ((t >>> 0) / 4294967295) * 2 - 1;
  };
  return x => {
    const i = Math.floor(x), f = x - i, a = h(i) * f, b = h(i + 1) * (f - 1), u = f * f * f * (f * (f * 6 - 15) + 10);
    return 2 * (a + (b - a) * u);
  };
}
