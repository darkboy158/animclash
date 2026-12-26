// Makes the example character by code: a plain mannequin with a jacket and a torch in its hand, and a clip with some
// faults in it. The body is described as a set of round cones that are blended together; the skin is the surface of
// that shape. Nothing here comes from a 3D file. The tests build their characters with the same functions.

// ---- small maths
const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s], RAD = Math.PI / 180;
export const quat = ([x, y, z]) => { // from a turn given as axis times angle, in degrees
  const a = Math.hypot(x, y, z) * RAD;
  if (a < 1e-9) return [0, 0, 0, 1];
  const s = Math.sin(a / 2) / a * RAD;
  return [x * s, y * s, z * s, Math.cos(a / 2)];
};
export const quatMul = (a, b) =>
  [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
  ];
export const quatTurn = (q, v) => {
  const [x, y, z, w] = q, a = 2 * (y * v[2] - z * v[1]), b = 2 * (z * v[0] - x * v[2]), c = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * a + y * c - z * b, v[1] + w * b + z * a - x * c, v[2] + w * c + x * b - y * a];
};
const back = q => [-q[0], -q[1], -q[2], q[3]];

/** Distance from a point to a round cone: a tube from a to b whose radius goes from r to s. */
export function coneDistance(p, c) {
  const { a, b, r, s } = c,
    x = b[0] - a[0],
    y = b[1] - a[1],
    z = b[2] - a[2],
    px = p[0] - a[0],
    py = p[1] - a[1],
    pz = p[2] - a[2],
    l = x * x + y * y + z * z,
    t = l > 0 ? Math.max(0, Math.min(1, (px * x + py * y + pz * z) / l)) : 0;
  return Math.hypot(px - x * t, py - y * t, pz - z * t) - (r + (s - r) * t);
}

/**
 * Bones and cones of the mannequin, in metres, standing on y = 0 and looking along +z. `down` is the angle of the arms
 * below the horizontal.
 */
export function skeleton({ scale = 1, down = 35, build = 1 } = {}) {
  const bones = [], cones = [], k = scale, w = build * scale;
  const bone = (name, parent, at) => {
    bones.push({ name, parent: parent ? bones.findIndex(b => b.name === parent) : -1, at: at.map(v => v * k) });
  };
  const cone = (name, a, b, r, s, part = 'body') =>
    cones.push({
      bone: bones.findIndex(b => b.name === name),
      a: a.map(v => v * k),
      b: b.map(v => v * k),
      r: r * w,
      s: s * w,
      part
    });
  bone('hips', null, [0, .96, 0]);
  cone('hips', [-.07, .95, 0], [.07, .95, 0], .105, .105);
  bone('spine', 'hips', [0, 1.05, 0]);
  cone('spine', [-.055, 1.1, 0], [.055, 1.1, 0], .106, .106);
  bone('chest', 'spine', [0, 1.2, 0]);
  cone('chest', [-.085, 1.32, -.005], [.085, 1.32, -.005], .115, .115);
  cone('chest', [-.068, 1.21, 0], [.068, 1.21, 0], .11, .11);
  bone('neck', 'chest', [0, 1.46, -.01]);
  cone('neck', [0, 1.44, -.01], [0, 1.54, 0], .052, .05);
  bone('head', 'neck', [0, 1.55, 0]);
  cone('head', [0, 1.61, .02], [0, 1.68, .008], .08, .095);
  for (const [m, e] of [[1, '_l'], [-1, '_r']]) {
    const d = [m * Math.cos(down * RAD), -Math.sin(down * RAD), 0],
      n = [m * -Math.sin(down * RAD), -Math.cos(down * RAD), 0],
      shoulder = [m * .185, 1.4, -.01],
      elbow = add(shoulder, d, .28),
      wrist = add(elbow, d, .25);
    cone('chest', [m * .06, 1.39, -.01], shoulder, .05, .055);
    bone('upperarm' + e, 'chest', shoulder);
    cone('upperarm' + e, shoulder, elbow, .053, .043);
    bone('forearm' + e, 'upperarm' + e, elbow);
    cone('forearm' + e, elbow, wrist, .043, .029);
    bone('hand' + e, 'forearm' + e, wrist);
    const spot = (along, side, under = 0) => {
      const p = add(add(wrist, d, along), n, under);
      return [p[0], p[1], p[2] + side];
    };
    cone('hand' + e, spot(-.012, 0), spot(.03, 0), .022, .016, 'hands');
    [
      ['index', .033, .098, 0],
      ['middle', .011, .102, .004],
      ['ring', -.011, .097, 0],
      ['pinky', -.033, .088, -.01]
    ].forEach(([name, side, base, longer]) => {
      cone('hand' + e, spot(.02, side * .45), spot(base, side), .0145, .0112, 'hands');
      const mid = base + .04 + longer / 2, tip = mid + .032 + longer / 2;
      bone(name + '_1' + e, 'hand' + e, spot(base, side));
      cone(name + '_1' + e, spot(base, side), spot(mid, side * 1.12), .0095, .0088, 'hands');
      bone(name + '_2' + e, name + '_1' + e, spot(mid, side * 1.12));
      cone(name + '_2' + e, spot(mid, side * 1.12), spot(tip, side * 1.2), .0088, .0072, 'hands');
    });
    bone('thumb_1' + e, 'hand' + e, spot(.028, .028, .004));
    cone('thumb_1' + e, spot(.028, .026, .004), spot(.062, .062, .012), .0125, .0105, 'hands');
    bone('thumb_2' + e, 'thumb_1' + e, spot(.062, .062, .012));
    cone('thumb_2' + e, spot(.062, .062, .012), spot(.09, .08, .016), .0105, .008, 'hands');
    bone('thigh' + e, 'hips', [m * .09, .9, 0]);
    cone('thigh' + e, [m * .09, .88, 0], [m * .1, .5, .01], .082, .053);
    bone('shin' + e, 'thigh' + e, [m * .1, .5, .01]);
    cone('shin' + e, [m * .1, .5, .01], [m * .1, .1, -.015], .053, .036);
    bone('foot' + e, 'shin' + e, [m * .1, .09, -.015]);
    cone('foot' + e, [m * .1, .055, -.03], [m * .108, .036, .13], .042, .031);
  }
  return { bones, cones, scale, down };
}

/**
 * Surface of a shape given by a distance function, as triangles ("surface nets"). keep(p) can cut parts away; the cut
 * stays open.
 */
export function skin(distance, lo, hi, cell) {
  const n = [0, 1, 2].map(k => Math.ceil((hi[k] - lo[k]) / cell) + 1),
    at = (i, j, k) => (k * n[1] + j) * n[0] + i,
    V = new Float32Array(n[0] * n[1] * n[2]),
    p = [0, 0, 0];
  for (let k = 0; k < n[2]; k++)
    for (let j = 0; j < n[1]; j++)
      for (let i = 0; i < n[0]; i++) {
        p[0] = lo[0] + i * cell;
        p[1] = lo[1] + j * cell;
        p[2] = lo[2] + k * cell;
        V[at(i, j, k)] = distance(p) || 1e-9;
      }
  const index = new Int32Array(V.length).fill(-1), P = [], F = [], corner = [];
  for (let c = 0; c < 8; c++) corner.push([c & 1, c >> 1 & 1, c >> 2]);
  for (let k = 0; k < n[2] - 1; k++) for (let j = 0; j < n[1] - 1; j++) for (let i = 0; i < n[0] - 1; i++) {
    let x = 0, y = 0, z = 0, c = 0;
    const v = corner.map(([a, b, e]) => V[at(i + a, j + b, k + e)]);
    if (v.every(q => q > 0) || v.every(q => q < 0)) continue;
    for (let a = 0; a < 8; a++)
      for (const bit of [1, 2, 4]) {
        const b = a | bit;
        if (b === a || v[a] > 0 === v[b] > 0) continue;
        const t = v[a] / (v[a] - v[b]), A = corner[a], B = corner[b];
        x += A[0] + (B[0] - A[0]) * t;
        y += A[1] + (B[1] - A[1]) * t;
        z += A[2] + (B[2] - A[2]) * t;
        c++;
      }
    index[at(i, j, k)] = P.length / 3;
    const q = [lo[0] + (i + x / c) * cell, lo[1] + (j + y / c) * cell, lo[2] + (k + z / c) * cell], h = cell * .02;
    for (let pass = 0; pass < 2; pass++) {
      const d = distance(q),
        g = [0, 1, 2].map(m => { const r = q.slice(); r[m] += h; return (distance(r) - d) / h; }),
        l = g[0] ** 2 + g[1] ** 2 + g[2] ** 2;
      if (l > .1) for (let m = 0; m < 3; m++) q[m] -= Math.max(-cell / 2, Math.min(cell / 2, d * g[m] / l));
    }
    P.push(...q);
  }
  const quad = (a, b, c, d, flip) => {
    const far = (i, j) => Math.hypot(P[i * 3] - P[j * 3], P[i * 3 + 1] - P[j * 3 + 1], P[i * 3 + 2] - P[j * 3 + 2]);
    if (flip) { const t = b; b = d; d = t; }
    if (far(a, c) <= far(b, d)) F.push(a, b, c, a, c, d); else F.push(b, c, d, b, d, a);
  };
  for (let k = 1; k < n[2] - 1; k++) for (let j = 1; j < n[1] - 1; j++) for (let i = 1; i < n[0] - 1; i++) {
    const v = V[at(i, j, k)] > 0, I = (a, b, c) => index[at(i - a, j - b, k - c)];
    if (v !== V[at(i + 1, j, k)] > 0) quad(I(0, 1, 1), I(0, 0, 1), I(0, 0, 0), I(0, 1, 0), v);
    if (v !== V[at(i, j + 1, k)] > 0) quad(I(1, 0, 1), I(1, 0, 0), I(0, 0, 0), I(0, 0, 1), v);
    if (v !== V[at(i, j, k + 1)] > 0) quad(I(1, 1, 0), I(0, 1, 0), I(0, 0, 0), I(1, 0, 0), v);
  }
  return { P, F };
}

/**
 * Cuts a surface with planes: keeps the side where dot(p, n) < d. `only` limits a plane to one region (a sleeve, the
 * collar). The cut edge is straight and stays open.
 */
function cut(mesh, planes) {
  let { P, F } = mesh;
  P = P.slice();
  for (const { n, d, only = () => true } of planes) {
    const out = [],
      made = new Map(),
      past = i => only(P[i * 3], P[i * 3 + 1]) ? P[i * 3] * n[0] + P[i * 3 + 1] * n[1] + P[i * 3 + 2] * n[2] - d : -1;
    const between = (i, j) => {
      const key = i < j ? `${i} ${j}` : `${j} ${i}`;
      let k = made.get(key);
      if (k === undefined) {
        const a = past(i), b = past(j), u = a / (a - b);
        k = P.length / 3;
        for (let c = 0; c < 3; c++) P.push(P[i * 3 + c] + (P[j * 3 + c] - P[i * 3 + c]) * u);
        made.set(key, k);
      }
      return k;
    };
    for (let t = 0; t < F.length; t += 3) {
      const poly = [];
      for (let k = 0; k < 3; k++) {
        const i = F[t + k], j = F[t + (k + 1) % 3], a = past(i) <= 0, b = past(j) <= 0;
        if (a) poly.push(i);
        if (a !== b) poly.push(between(i, j));
      }
      for (let k = 1; k + 1 < poly.length; k++) out.push(poly[0], poly[k], poly[k + 1]);
    }
    F = out;
  }
  const use = new Map(), Q = [];
  return {
    F: F.map(v => {
      let i = use.get(v);
      if (i === undefined) { use.set(v, i = Q.length / 3); Q.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); }
      return i;
    }),
    P: Q
  };
}

/** Bone weights: the nearest bone and the bones it is joined to, faded over `blend` metres. */
function weights(P, bones, cones, blend) {
  const n = P.length / 3, J = new Uint8Array(n * 4), W = new Float32Array(n * 4), used = [...new Set(cones.map(c => c.bone))];
  for (let v = 0; v < n; v++) {
    const p = [P[v * 3], P[v * 3 + 1], P[v * 3 + 2]], d = new Map();
    for (const c of cones) { const e = coneDistance(p, c); if (!(e >= d.get(c.bone))) d.set(c.bone, e); }
    const first = used.reduce((a, b) => d.get(b) < d.get(a) ? b : a),
      near = used.filter(b => b === first || bones[b].parent === first || bones[first].parent === b),
      list = near.map(b => [b, Math.max(0, 1 - (d.get(b) - d.get(first)) / blend) ** 2]).sort((a, b) => b[1] - a[1])
        .slice(0, 4),
      sum = list.reduce((s, x) => s + x[1], 0);
    list.forEach(([b, w], i) => { J[v * 4 + i] = b; W[v * 4 + i] = w / sum; });
  }
  return { J, W };
}

const blendAll = (cones, k) =>
  p => {
    let d = 1;
    for (const c of cones) {
      const e = coneDistance(p, c), h = Math.max(k - Math.abs(d - e), 0) / k;
      d = Math.min(d, e) - h * h * k / 4;
    }
    return d;
  };
const box = (cones, pad) => {
  const lo = [9e9, 9e9, 9e9], hi = [-9e9, -9e9, -9e9];
  for (const c of cones)
    for (const [q, r] of [[c.a, c.r], [c.b, c.s]])
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], q[k] - r - pad); hi[k] = Math.max(hi[k], q[k] + r + pad); }
  return [lo, hi];
};

/** A closed round body from a profile [[distance along the axis, radius], ...]. */
export function turnedBody(profile, axis = 2, sides = 20) {
  const P = [],
    F = [],
    place = (h, r, a) => {
      const q = [0, 0, 0];
      q[axis] = h;
      q[(axis + 1) % 3] = r * Math.cos(a);
      q[(axis + 2) % 3] = r * Math.sin(a);
      P.push(...q);
    };
  place(profile[0][0], 0, 0);
  for (const [h, r] of profile) for (let i = 0; i < sides; i++) place(h, r, i / sides * 2 * Math.PI);
  place(profile[profile.length - 1][0], 0, 0);
  const last = P.length / 3 - 1;
  for (let i = 0; i < sides; i++) {
    const j = (i + 1) % sides;
    F.push(0, 1 + j, 1 + i);
    for (let k = 0; k + 1 < profile.length; k++) {
      const a = 1 + k * sides;
      F.push(a + i, a + j, a + sides + j, a + i, a + sides + j, a + sides + i);
    }
    const a = 1 + (profile.length - 1) * sides;
    F.push(last, a + i, a + j);
  }
  return { P, F };
}

export const TORCH = [[-.055, .0145], [-.05, .016], [.05, .016], [.062, .025], [.092, .026], [.095, .023]];

/**
 * The whole character as a scene for writeGlb().
 * Options: scale, down (arm angle), build (how stout), bodyCell / handCell (mesh size), jacket, torch, loose (gap under
 * the jacket)
 */
export function mannequin(options = {}) {
  const { bodyCell = .0145, handCell = .0042, jacket = true, torch = true, loose = .012 } = options,
    rig = skeleton(options),
    { bones, cones, scale } = rig;
  const body = cones.filter(c => c.part === 'body'),
    meshes = [],
    joints = bones.map((_, i) => i),
    make = (name, material, m, list, blend) =>
      meshes.push({ name, material, P: m.P, F: m.F, ...weights(m.P, bones, list, blend) });
  make(
    'Body',
    'Clay',
    skin(blendAll(body, .035 * scale), ...box(body, bodyCell * 2 * scale), bodyCell * scale),
    body,
    .06 * scale
  );
  const hands = { P: [], F: [] };
  for (const e of ['_l', '_r']) {
    const list = cones.filter(c => c.part === 'hands' && bones[c.bone].name.endsWith(e)),
      m = skin(blendAll(list, .006 * scale), ...box(list, handCell * 2 * scale), handCell * scale),
      first = hands.P.length / 3;
    for (const v of m.P) hands.P.push(v);
    for (const i of m.F) hands.F.push(i + first);
  }
  make('Hands', 'Clay', hands, cones.filter(c => c.part === 'hands'), .01 * scale);
  const extra = [];
  if (jacket) {
    const cloth = body.filter(c => /hips|spine|chest|arm/.test(bones[c.bone].name)),
      field = blendAll(cloth, .035 * scale),
      planes = [{ n: [0, -1, 0], d: -.93 * scale }, { n: [0, 1, 0], d: 1.452 * scale, only: x => Math.abs(x) < .1 * scale }];
    for (const e of ['_l', '_r']) {
      const fore = cones.find(c => bones[c.bone].name === 'forearm' + e),
        l = Math.hypot(...add(fore.b, fore.a, -1)),
        n = add(fore.b, fore.a, -1).map(v => v / l);
      planes.push({ n, d: fore.b[0] * n[0] + fore.b[1] * n[1] + fore.b[2] * n[2] - .025 * scale, only: x => x * n[0] > 0 });
    }
    // the front of the jacket hangs on a bone of its own, so that a clip can push the cloth into the belly
    const m = cut(
      skin(p => field(p) - loose * scale, ...box(cloth, bodyCell * 2 * scale + loose * scale), bodyCell * scale),
      planes
    ),
      chest = bones.findIndex(b => b.name === 'spine'),
      front = [.0, 1.11, .11].map(v => v * scale);
    bones.push({ name: 'jacket_front', parent: chest, at: front });
    joints.push(bones.length - 1);
    make('Jacket', 'Cloth', m, cloth, .06 * scale);
    const mesh = meshes[meshes.length - 1];
    for (let v = 0; v < mesh.P.length / 3; v++) {
      const far = Math.hypot(mesh.P[v * 3] - front[0], mesh.P[v * 3 + 1] - front[1], mesh.P[v * 3 + 2] - front[2]),
        g = Math.max(0, 1 - far / (.085 * scale));
      if (g <= 0) continue;
      const pull = g * g * (3 - 2 * g);
      for (let k = 0; k < 4; k++) mesh.W[v * 4 + k] *= 1 - pull;
      mesh.J[v * 4 + 3] = bones.length - 1;
      mesh.W[v * 4 + 3] = pull;
    }
  }
  if (torch) {
    const m = turnedBody(TORCH.map(q => q.map(v => v * scale)));
    extra.push({ name: 'Torch', material: 'Torch', ...m, parent: 'hand_r', at: gripSpot(rig) });
  }
  return {
    rig,
    meshes,
    joints,
    props: extra,
    materials: { Clay: [.72, .69, .65, 1], Cloth: [.29, .42, .44, 1], Torch: [.86, .62, .2, 1] }
  };
}

/** Where the torch sits: in front of the right palm. */
export function gripSpot({ bones, down, scale }) {
  const w = bones.find(b => b.name === 'hand_r').at,
    a = down * RAD,
    d = [-Math.cos(a), -Math.sin(a), 0],
    n = [Math.sin(a), -Math.cos(a), 0];
  const p = add(add(w, d, .088 * scale), n, .042 * scale);
  p[2] += .035 * scale;
  return p;
}

/**
 * A clip: keys = [[time, { bone: [x, y, z] turn in degrees, "bone.move": [x, y, z] metres, ... }], ...]. A bone that a
 * key does not name is in its rest pose.
 */
export function poseClip(name, scene, keys, interpolation = 'LINEAR') {
  const { bones } = scene.rig,
    names = new Set(keys.flatMap(k => Object.keys(k[1]))),
    times = keys.map(k => k[0]),
    channels = [];
  for (const key of names) {
    const [bone, what] = key.split('.'), prop = scene.props.find(p => p.name === bone), b = bones.find(q => q.name === bone);
    if (!b && !prop) throw new Error(`No bone called ${bone}`);
    const turn = b?.turn || [0, 0, 0, 1];
    if (what === 'move') {
      const up = b ? bones[b.parent] : bones.find(q => q.name === prop.parent),
        from = b?.at || prop.at,
        base = up ? add(from, up.at, -1) : from;
      channels.push({
        target: bone,
        path: 'translation',
        times,
        interpolation,
        values: keys.flatMap(k => quatTurn(back(up?.turn || [0, 0, 0, 1]), add(base, k[1][key] || [0, 0, 0])))
      });
    }
    else if (what === 'size')
      channels.push({
        target: bone,
        path: 'scale',
        times,
        interpolation,
        values: keys.flatMap(k => { const s = k[1][key] ?? 1; return [s, s, s]; })
      });
    else {
      const up = b ? bones[b.parent] : null;
      channels.push({
        target: bone,
        path: 'rotation',
        times,
        interpolation,
        values: keys.flatMap(k => quatMul(back(up?.turn || [0, 0, 0, 1]), quatMul(quat(k[1][key] || [0, 0, 0]), turn)))
      });
    }
  }
  return { name, channels };
}

/** Writes a scene as the bytes of a .glb file. */
export function writeGlb(scene, clips = []) {
  const { rig: { bones }, meshes, joints, props, materials } = scene,
    names = Object.keys(materials),
    json = {
      asset: { version: '2.0', generator: 'animclash example' },
      scene: 0,
      scenes: [{ nodes: [] }],
      nodes: [],
      meshes: [],
      skins: [],
      animations: [],
      accessors: [],
      bufferViews: [],
      buffers: [],
      materials: names.map(name => ({
        name,
        doubleSided: true,
        pbrMetallicRoughness: { baseColorFactor: materials[name], metallicFactor: 0, roughnessFactor: .8 }
      }))
    },
    chunks = [];
  let size = 0;
  const store = (data, type, extra = {}) => {
    const width = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 }[type],
      bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    json.bufferViews.push({ buffer: 0, byteOffset: size, byteLength: bytes.length });
    chunks.push(bytes);
    size += bytes.length;
    const pad = -size & 3;
    if (pad) { chunks.push(new Uint8Array(pad)); size += pad; }
    json.accessors.push({
      bufferView: json.bufferViews.length - 1,
      componentType: data instanceof Float32Array
        ? 5126
        : data instanceof Uint32Array ? 5125 : data instanceof Uint16Array ? 5123 : 5121,
      count: data.length / width,
      type,
      ...extra
    });
    return json.accessors.length - 1;
  };
  const position = P => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i++) {
      lo[i % 3] = Math.min(lo[i % 3], Math.fround(P[i]));
      hi[i % 3] = Math.max(hi[i % 3], Math.fround(P[i]));
    }
    return store(Float32Array.from(P), 'VEC3', { min: lo, max: hi });
  };
  bones.forEach(b => {
    const up = bones[b.parent], turn = b.turn || [0, 0, 0, 1], r = quatMul(back(up?.turn || [0, 0, 0, 1]), turn);
    json.nodes.push({
      name: b.name,
      translation: up ? quatTurn(back(up.turn || [0, 0, 0, 1]), add(b.at, up.at, -1)) : b.at,
      rotation: r
    });
  });
  bones.forEach((b, i) => {
    if (b.parent >= 0) (json.nodes[b.parent].children ||= []).push(i); else json.scenes[0].nodes.push(i);
  });
  const inverse = new Float32Array(joints.length * 16);
  joints.forEach((j, i) => {
    const q = back(bones[j].turn || [0, 0, 0, 1]), t = quatTurn(q, bones[j].at.map(v => -v));
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((e, k) => inverse.set([...quatTurn(q, e), 0], i * 16 + k * 4));
    inverse.set([...t, 1], i * 16 + 12);
  });
  json.skins.push({ name: 'Mannequin', joints, skeleton: 0, inverseBindMatrices: store(inverse, 'MAT4') });
  for (const m of meshes) {
    json.meshes.push({
      name: m.name,
      primitives: [{
        attributes: { POSITION: position(m.P), JOINTS_0: store(m.J, 'VEC4'), WEIGHTS_0: store(m.W, 'VEC4') },
        indices: store(Uint32Array.from(m.F), 'SCALAR'),
        material: names.indexOf(m.material)
      }]
    });
    json.nodes.push({ name: m.name, mesh: json.meshes.length - 1, skin: 0 });
    json.scenes[0].nodes.push(json.nodes.length - 1);
  }
  for (const p of props) {
    json.meshes.push({
      name: p.name,
      primitives: [{
        attributes: { POSITION: position(p.P) },
        indices: store(Uint32Array.from(p.F), 'SCALAR'),
        material: names.indexOf(p.material)
      }]
    });
    const up = bones.findIndex(b => b.name === p.parent), q = back(bones[up]?.turn || [0, 0, 0, 1]);
    json.nodes.push({
      name: p.name,
      mesh: json.meshes.length - 1,
      translation: up >= 0 ? quatTurn(q, add(p.at, bones[up].at, -1)) : p.at,
      rotation: q
    });
    if (up >= 0)
      (json.nodes[up].children ||= []).push(json.nodes.length - 1);
    else
      json.scenes[0].nodes.push(json.nodes.length - 1);
  }
  for (const c of clips) {
    const samplers = [], channels = [], keys = new Map();
    for (const ch of c.channels) {
      let input = keys.get(ch.times);
      if (input === undefined) {
        input = store(Float32Array.from(ch.times), 'SCALAR', { min: [ch.times[0]], max: [ch.times[ch.times.length - 1]] });
        keys.set(ch.times, input);
      }
      samplers.push({
        input,
        output: store(Float32Array.from(ch.values), ch.path === 'rotation' ? 'VEC4' : 'VEC3'),
        interpolation: ch.interpolation
      });
      channels.push({
        sampler: samplers.length - 1,
        target: { node: json.nodes.findIndex(n => n.name === ch.target), path: ch.path }
      });
    }
    json.animations.push({ name: c.name, samplers, channels });
  }
  json.buffers.push({ byteLength: size });
  for (const k of ['skins', 'animations']) if (!json[k].length) delete json[k];
  return packGlb(json, chunks, size);
}

export function packGlb(json, chunks, size) {
  let text = new TextEncoder().encode(JSON.stringify(json));
  if (text.length & 3) { const t = new Uint8Array(text.length + (-text.length & 3)).fill(32); t.set(text); text = t; }
  const total = 12 + 8 + text.length + (size ? 8 + size : 0), out = new Uint8Array(total), v = new DataView(out.buffer);
  v.setUint32(0, 0x46546C67, true);
  v.setUint32(4, 2, true);
  v.setUint32(8, total, true);
  v.setUint32(12, text.length, true);
  v.setUint32(16, 0x4E4F534A, true);
  out.set(text, 20);
  if (!size) return out;
  let at = 20 + text.length;
  v.setUint32(at, size, true);
  v.setUint32(at + 4, 0x004E4942, true);
  at += 8;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

/** The file behind the "Try the example" button: one clip with faults, one without. */
export function exampleGlb() {
  const scene = mannequin({ bodyCell: .0165, handCell: .0048 }), grip = {};
  for (const [f, a, b] of [
    ['index', 60, 60],
    ['middle', 62, 66],
    ['ring', 60, 60],
    ['pinky', 64, 70]
  ]) {
    grip[f + '_1_r'] = [0, 0, a];
    grip[f + '_2_r'] = [0, 0, b];
  }
  const loose = {};
  for (const f of ['index', 'middle', 'ring', 'pinky']) { loose[f + '_1_l'] = [0, 0, -16]; loose[f + '_2_l'] = [0, 0, -20]; }
  const calm = {
    ...grip,
    ...loose,
    upperarm_l: [0, -12, -28],
    forearm_l: [0, -22, 0],
    upperarm_r: [0, 14, 24],
    forearm_r: [0, 30, 0],
    thigh_l: [-3, 0, 0],
    thigh_r: [3, 0, 0]
  };
  const look = {
    ...calm,
    upperarm_r: [0, 40, 12],
    forearm_r: [-20, 82, 0],
    head: [16, -18, 0],
    neck: [6, -6, 0],
    chest: [3, -6, 0]
  };
  const pull = {
    ...calm,
    upperarm_r: [0, 44, 22],
    forearm_r: [0, 128, 0],
    head: [22, 0, 0],
    neck: [8, 0, 0],
    spine: [4, 6, 0]
  };
  const reach = {
    ...calm,
    upperarm_l: [6, -34, -38],
    forearm_l: [0, -34, -6],
    head: [20, 14, 0],
    neck: [6, 6, 0],
    spine: [6, 4, -3]
  };
  const breath = { ...calm, 'jacket_front.move': [0, .004, -.026], spine: [-3, 0, 0], head: [-6, 0, 0] };
  const inspect = poseClip(
    'Look at the torch',
    scene,
    [
      [0, calm],
      [.7, look],
      [1.25, look],
      [1.65, pull],
      [2, look],
      [2.5, calm],
      [2.95, reach],
      [3.35, calm],
      [3.6, calm],
      [3.85, breath],
      [4.1, calm],
      [4.6, calm]
    ]
  );
  const wave = { ...calm, upperarm_l: [0, -10, 52], forearm_l: [0, -30, 70], head: [0, 14, 0] };
  const greet = poseClip(
    'Wave',
    scene,
    [
      [0, calm],
      [.6, wave],
      [.85, { ...wave, forearm_l: [0, -30, 40] }],
      [1.1, wave],
      [1.35, { ...wave, forearm_l: [0, -30, 40] }],
      [1.6, wave],
      [2.3, calm]
    ]
  );
  return writeGlb(scene, [inspect, greet]);
}
