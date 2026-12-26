// Writes a finished move as one .glb file: skeleton, skinned body, hand textures, props, the player's camera, and one
// key per bone and frame.
// The engine works in centimetres, X ahead, Y right, Z up. glTF wants metres, +Z ahead, +Y up, so every point and turn
// is converted on the way out.
import fs from 'fs';
import path from 'path';
import { T, Q, v3, lerp, clamp } from './math.js';
import { newPose, finishPose } from './rig.js';
import { poseFrame } from './bake.js';
import { propParts, KINDS, slides } from './props.js';
const ID = { p: [0, 0, 0], q: [0, 0, 0, 1] };

// The bones of a move: the performer's own, the eyes, and one for each prop. A prop hangs on whoever holds it longest,
// a hand or another prop:
// engines blend every bone on its own between two keys, so only a child stays rigid on its parent.
export function layout(M) {
  const { rig, C, F } = M,
    extra = ['eyes', ...Object.keys(C.props).map(id => 'prop_' + id)],
    names = [...rig.bones, ...extra],
    ix = Object.fromEntries(names.map((b, i) => [b, i])),
    on = {};
  for (const id of Object.keys(C.props)) {
    const n = {};
    for (const f of F) {
      const x = f.prop[id];
      if (x.hide) continue;
      const at = C.props[id].keys[x.key].at,
        b = { r: 'hand_r', handR: 'hand_r', l: 'hand_l', handL: 'hand_l' }[at] || (C.props[at] ? 'prop_' + at : 'root');
      n[b] = (n[b] || 0) + 1;
    }
    on['prop_' + id] = Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0] || 'root';
  }
  const par = names.map((b, i) => i < rig.n ? rig.parent[i] : ix[on[b] || 'root']), order = names.map((_, i) => i);
  for (let k = 0; k < extra.length; k++) order.sort((a, b) => depth(par, a) - depth(par, b) || a - b);
  return { names, ix, par, order }; // order: parents first
}

const depth = (par, i) => {
  let d = 0;
  while ((i = par[i]) >= 0 && d < 99) d++;
  return d;
};

const LOOK = {
  hand: { c: [.40, .235, .16], r: .5, m: 0 },
  cloth: { c: [.016, .0175, .022], r: .8, m: 0 },
  trouser: { c: [.015, .0155, .019], r: .78, m: 0 },
  leather: { c: [.02, .018, .017], r: .42, m: 0 },
  steel: { c: [.075, .078, .085], r: .34, m: .9 },
  brass: { c: [.55, .38, .14], r: .3, m: 1 },
  anodised: { c: [.03, .032, .036], r: .45, m: .7 },
  rubber: { c: [.02, .02, .02], r: .8, m: 0 },
  lamp: { c: [.9, .9, .85], r: .1, m: 0, e: [1, .95, .85] },
  screen: { c: [.01, .012, .016], r: .08, m: 0, e: [.05, .11, .2] }
};
const point = p => [-p[1] / 100, p[2] / 100, p[0] / 100], turn = q => [q[1], -q[2], -q[0], q[3]], size = s => [s[1], s[2], s[0]];

// A small glTF 2.0 writer. Everything goes into one binary buffer.
class Glb {
  constructor() {
    this.parts = [];
    this.bytes = 0;
    this.json = {
      asset: { version: '2.0', generator: 'animclash' },
      scene: 0,
      scenes: [{ nodes: [] }],
      nodes: [],
      meshes: [],
      accessors: [],
      bufferViews: [],
      materials: []
    };
  }

  view(data, target) {
    const u = Buffer.from(data.buffer, data.byteOffset, data.byteLength), pad = (4 - u.length % 4) % 4;
    this.json.bufferViews.push({ buffer: 0, byteOffset: this.bytes, byteLength: u.length, ...(target ? { target } : {}) });
    this.parts.push(u, Buffer.alloc(pad));
    this.bytes += u.length + pad;
    return this.json.bufferViews.length - 1;
  }

  accessor(data, type, componentType, { target, range } = {}) {
    const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }[type],
      o = { bufferView: this.view(data, target), componentType, count: data.length / n, type };
    if (range) {
      o.min = Array(n).fill(Infinity);
      o.max = Array(n).fill(-Infinity);
      for (let i = 0; i < data.length; i++) {
        o.min[i % n] = Math.min(o.min[i % n], data[i]);
        o.max[i % n] = Math.max(o.max[i % n], data[i]);
      }
    }
    return this.json.accessors.push(o) - 1;
  }

  node(o) { return this.json.nodes.push(o) - 1; }

  child(parent, o) {
    const i = this.node(o);
    (this.json.nodes[parent].children ||= []).push(i);
    return i;
  }

  texture(file) {
    const j = this.json;
    (j.images ||= []).push({
      name: path.basename(file, path.extname(file)), mimeType: 'image/jpeg', bufferView: this.view(fs.readFileSync(file))
    });
    j.samplers ||= [{ magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 }];
    return (j.textures ||= []).push({ sampler: 0, source: j.images.length - 1 }) - 1;
  }

  material(name, texDir) {
    const at = this.json.materials.findIndex(m => m.name === name);
    if (at >= 0) return at;
    const l = LOOK[name] || LOOK.cloth,
      m = {
        name,
        pbrMetallicRoughness: { baseColorFactor: [...l.c, 1], roughnessFactor: l.r, metallicFactor: l.m },
        ...(l.e ? { emissiveFactor: l.e } : {})
      };
    if (name === 'hand' && texDir) {
      const [c, orm, n] = ['BaseColor', 'ORM', 'Normal'].map(k => this.texture(path.join(texDir, `Hand_${k}.jpg`)));
      m.pbrMetallicRoughness = {
        baseColorTexture: { index: c }, baseColorFactor: [.8, .78, .8, 1], metallicRoughnessTexture: { index: orm },
        metallicFactor: 0
      };
      m.occlusionTexture = { index: orm };
      m.normalTexture = { index: n, scale: .5 };
    }
    return this.json.materials.push(m) - 1;
  }

  mesh(m, skinned, texDir) {
    const nv = m.P.length / 3, P = new Float32Array(nv * 3), N = new Float32Array(nv * 3), F = new Uint32Array(m.F);
    for (let i = 0; i < nv * 3; i += 3) {
      P.set(point([m.P[i], m.P[i + 1], m.P[i + 2]]), i);
      const n = v3.norm([m.N[i], m.N[i + 1], m.N[i + 2]]);
      N.set([-n[1], n[2], n[0]], i);
    }
    let side = 0;
    for (let t = 0; t < F.length; t += 3) {
      const [a, b, c] = [F[t] * 3, F[t + 1] * 3, F[t + 2] * 3],
        at = k => [P[k], P[k + 1], P[k + 2]],
        q = v3.cross(v3.sub(at(b), at(a)), v3.sub(at(c), at(a)));
      side += Math.sign(v3.dot(q, [N[a], N[a + 1], N[a + 2]]));
    }
    // counter-clockwise faces look outward
    if (side < 0)
      for (let t = 0; t < F.length; t += 3) [F[t + 1], F[t + 2]] = [F[t + 2], F[t + 1]];
    const attributes = {
      POSITION: this.accessor(P, 'VEC3', 5126, { target: 34962, range: true }),
      NORMAL: this.accessor(N, 'VEC3', 5126, { target: 34962 }),
      TEXCOORD_0: this.accessor(new Float32Array(m.U), 'VEC2', 5126, { target: 34962 })
    };
    if (skinned) {
      const W = new Float32Array(m.BW), J = new Uint16Array(m.BI);
      for (let i = 0; i < W.length; i += 4) {
        const k = W[i] + W[i + 1] + W[i + 2] + W[i + 3] || 1;
        for (let j = i; j < i + 4; j++) {
          W[j] /= k;
          if (!W[j]) J[j] = 0;
        }
      }
      attributes.JOINTS_0 = this.accessor(J, 'VEC4', 5123, { target: 34962 });
      attributes.WEIGHTS_0 = this.accessor(W, 'VEC4', 5126, { target: 34962 });
    }
    return this.json.meshes.push({
      name: m.name,
      primitives: [
        { attributes, indices: this.accessor(F, 'SCALAR', 5125, { target: 34963 }), material: this.material(m.material, texDir) }
      ]
    })
      - 1;
  }

  save(file) {
    this.json.buffers = [{ byteLength: this.bytes }];
    let text = Buffer.from(JSON.stringify(this.json));
    text = Buffer.concat([text, Buffer.alloc((4 - text.length % 4) % 4, 32)]);
    const head = Buffer.alloc(20), bin = Buffer.alloc(8);
    head.write('glTF', 0);
    head.writeUInt32LE(2, 4);
    head.writeUInt32LE(28 + text.length + this.bytes, 8);
    head.writeUInt32LE(text.length, 12);
    head.write('JSON', 16);
    bin.writeUInt32LE(this.bytes, 0);
    bin.writeUInt32LE(0x004E4942, 4);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.concat([head, text, bin, ...this.parts]));
    return 28 + text.length + this.bytes;
  }
}

// bone keys, relative to their parents: what an engine stores
export function keysOf(M) {
  const { rig, N, F, C } = M,
    { names, par, ix, order } = layout(M),
    n = rig.n,
    nb = names.length,
    K = new Float32Array(N * nb * 10),
    pose = newPose(rig),
    slot = Object.fromEntries(Object.keys(C.props).map(id => [id, 'prop_' + id])),
    at = ix,
    later = order.filter(b => b >= n),
    put = (i, b, t, sc) => {
      const o = (i * nb + b) * 10;
      let q = t.q;
      if (i) {
        const p = o - nb * 10;
        if (K[p + 3] * q[0] + K[p + 4] * q[1] + K[p + 5] * q[2] + K[p + 6] * q[3] < 0) q = q.map(x => -x);
      }
      K.set(t.p, o);
      K.set(q, o + 3);
      K.set(sc || [1, 1, 1], o + 7);
    };
  const cur = {};
  for (const [id, p] of Object.entries(C.props)) {
    cur[slot[id] + '_visible'] = [];
    if (KINDS[p.kind].fires) cur[slot[id] + '_trigger'] = [];
    if (slides(p.kind)) cur[slot[id] + '_slide'] = [];
  }
  const fov = [];
  // follow: between these times the root stays under the hips instead of under the author's pivot, so the capsule of the
  // game is where the body is
  const fo = M.move?.follow,
    hip = fo
      && (() => {
        const pi = rig.bones.indexOf('pelvis'), H = [];
        for (let i = 0; i < N; i++) {
          poseFrame(M, i, pose);
          H.push([...pose.g[pi].p]);
        }
        const s = Math.max(1, Math.round(.05 * M.fps));
        return i => {
          let x = 0, y = 0, w = 0;
          for (let j = -3 * s; j <= 3 * s; j++) {
            const g = Math.exp(-j * j / (2 * s * s)), h = H[clamp(i + j, 0, N - 1)];
            x += h[0] * g;
            y += h[1] * g;
            w += g;
          }
          return [x / w, y / w];
        };
      })(),
    under = i => {
      if (!fo) return;
      const t = i / M.fps,
        S = (a, b) => {
          const u = clamp((t - a) / (b - a), 0, 1);
          return u * u * (3 - 2 * u);
        },
        w = S(fo[0], fo[1]) * (1 - S(fo[2], fo[3])),
        h = hip(i),
        p = pose.g[0].p;
      pose.g[0] = { p: [lerp(p[0], h[0], w), lerp(p[1], h[1], w), p[2]], q: pose.g[0].q };
    };
  for (let i = 0; i < N; i++) {
    const f = F[i];
    poseFrame(M, i, pose);
    finishPose(rig, pose);
    under(i);
    const W = pose.g.slice(), rel = b => T.mul(T.inv(W[par[b]]), W[b]);
    for (let b = 0; b < n; b++)
      put(i, b, rig.parent[b] < 0 ? pose.g[b] : T.mul(T.inv(pose.g[rig.parent[b]]), pose.g[b]), pose.scale[b]);
    W[at.eyes] = f.cam;
    for (const [id] of Object.entries(C.props)) W[at[slot[id]]] = f.prop[id];
    for (const b of later) put(i, b, rel(b));
    fov.push(f.cam.fov || 0);
    for (const [id, pr] of Object.entries(C.props)) {
      const x = f.prop[id], s = slot[id], own = pr.keys[x.key].at;
      cur[s + '_visible'].push(x.hide ? 0 : 1);
      if (cur[s + '_trigger']) cur[s + '_trigger'].push(+(f.trigger?.[own] || 0).toFixed(4));
      if (cur[s + '_slide']) cur[s + '_slide'].push(+(x.slide || 0).toFixed(4));
    }
  }
  // engines fill in between keys: a prop or magazine that appears must already be in place one key earlier, and one that
  // disappears must stay in place one key longer
  for (const id of Object.keys(C.props)) {
    const v = cur[slot[id] + '_visible'],
      k = at[slot[id]],
      same = (to, from) => {
        const o = (to * nb + k) * 10, z = (from * nb + k) * 10;
        K.copyWithin(o, z, z + 10);
      };
    for (let i = N - 1; i > 0; i--) if (v[i - 1] > .5 && !(v[i] > .5)) same(i, i - 1);
    for (let i = 1; i < N; i++) if (v[i] > .5 && !(v[i - 1] > .5)) same(i - 1, i);
  }
  return { nb, N, K, cur, fov, slot, at, names, par, order };
}

// what an engine shows between two keys: straight blend of positions, shortest blend of turns, bone by bone
export function player(M, E, fps) {
  // fps: how often to look; gives the checker poses in place of the solver's own
  const { rig } = M,
    { nb, K, par } = E,
    n = rig.n,
    world = (b, i, j, u) => {
      const l = get(b, i, j, u);
      return par[b] < 0 ? { p: l.p, q: l.q } : T.mul(world(par[b], i, j, u), l);
    },
    N = Math.floor((E.N - 1) / M.fps * fps + 1e-6) + 1;
  const get = (b, i, j, u) => {
    const a = (i * nb + b) * 10, c = (j * nb + b) * 10, p = [0, 0, 0], q = [0, 0, 0, 0];
    for (let k = 0; k < 3; k++) p[k] = lerp(K[a + k], K[c + k], u);
    let d = 0;
    for (let k = 3; k < 7; k++) d += K[a + k] * K[c + k];
    const s = d < 0 ? -1 : 1;
    for (let k = 0; k < 4; k++) q[k] = lerp(K[a + 3 + k], K[c + 3 + k] * s, u);
    return { p, q: Q.norm(q), s: [7, 8, 9].map(k => lerp(K[a + k], K[c + k], u)) };
  };
  const F = Array.from({ length: N }, (_, z) => {
    const x = clamp(z / fps * M.fps, 0, E.N - 1),
      i = Math.min(E.N - 1, Math.floor(x + 1e-6)),
      j = Math.min(E.N - 1, i + 1),
      u = Math.max(0, x - i),
      f = M.F[i],
      g = M.F[j],
      prop = {};
    for (const id in f.prop) {
      const s = E.slot[id], c = k => E.cur[s + k] ? lerp(E.cur[s + k][i], E.cur[s + k][j], u) : 0;
      prop[id] = {
        ...f.prop[id],
        ...world(E.at[s], i, j, u),
        slide: c('_slide'),
        hide: !(lerp(E.cur[s + '_visible'][i], E.cur[s + '_visible'][j], u) > .5)
      };
    }
    const tr = {};
    for (const h of ['r', 'l']) tr[h] = lerp(f.trigger?.[h] || 0, g.trigger?.[h] || 0, u);
    return {
      t: z / fps,
      i,
      j,
      u,
      prop,
      trigger: tr,
      R: { p: v3.lerp(f.R.p, g.R.p, u), q: f.R.q },
      cam: { ...world(E.at.eyes, i, j, u), fov: f.cam.fov }
    };
  });
  return {
    ...M,
    fps,
    N,
    F,
    posed: (z, pose) => {
      const { i, j, u } = F[z];
      for (let b = 0; b < n; b++) {
        const l = get(b, i, j, u);
        pose.g[b] = rig.parent[b] < 0 ? { p: l.p, q: l.q } : T.mul(pose.g[rig.parent[b]], l);
        if (l.s[0] !== 1 || l.s[1] !== 1 || l.s[2] !== 1 || pose.scale[b]) pose.scale[b] = l.s;
      }
    }
  };
}

// One file per move. E holds the keys that will be played, so what is checked and what is written are the same
// numbers.
export function writeGlb(M, file, { E = keysOf(M), assets, title = M.move?.name || path.basename(file, '.glb') } = {}) {
  const { rig, C } = M,
    { names, par, order } = E,
    g = new Glb(),
    J = g.json,
    tex = assets && path.join(assets, 'tex'),
    at = {},
    key0 = b => {
      const o = b * 10;
      return { p: [...E.K.slice(o, o + 3)], q: [...E.K.slice(o + 3, o + 7)] };
    };
  // skeleton: at rest it stands in its bind pose
  for (const b of order) {
    const l = b < rig.n ? (par[b] < 0 ? rig.bind[b] : T.mul(T.inv(rig.bind[par[b]]), rig.bind[b])) : key0(b),
      o = { name: names[b], translation: point(l.p), rotation: turn(l.q) };
    at[b] = par[b] < 0 ? g.node(o) : g.child(at[par[b]], o);
  }
  J.scenes[0].nodes.push(at[0]);
  const inverse = new Float32Array(rig.n * 16);
  for (let i = 0; i < rig.n; i++) {
    const t = T.inv({ p: point(rig.bind[i].p), q: turn(rig.bind[i].q) });
    [[1, 0, 0], [0, 1, 0], [0, 0, 1]].forEach((e, c) => inverse.set([...Q.rot(t.q, e), 0], i * 16 + c * 4));
    inverse.set([...t.p, 1], i * 16 + 12);
  }
  J.skins = [
    {
      name: 'performer',
      joints: rig.bones.map((_, i) => at[i]),
      skeleton: at[0],
      inverseBindMatrices: g.accessor(inverse, 'MAT4', 5126)
    }
  ];
  for (const m of rig.meshes) if (!m.prop) J.scenes[0].nodes.push(g.node({ name: m.name, mesh: g.mesh(m, true, tex), skin: 0 }));
  // the player's eyes. A glTF camera looks along -Z, so it is turned half way round
  const cam = names.indexOf('eyes'),
    back = q => {
      const [x, y, z, w] = q;
      return [-z, w, x, -y];
    },
    fov = E.fov[0] || 80;
  J.cameras = [
    {
      type: 'perspective',
      name: 'eyes',
      perspective: { aspectRatio: 16 / 9, yfov: 2 * Math.atan(Math.tan(fov * Math.PI / 360) * 9 / 16), znear: .03, zfar: 200 }
    }
  ];
  J.nodes[at[cam]].camera = 0;
  J.nodes[at[cam]].rotation = back(J.nodes[at[cam]].rotation);
  // props: every part is a mesh under its prop's node; a part that slides gets keys of its own
  const meshes = {}, sliders = [];
  for (const [id, pr] of Object.entries(C.props)) {
    const b = names.indexOf(E.slot[id]);
    for (const q of propParts(pr.kind, ID, 0, 0, pr.left)) {
      meshes[q.mesh] ??= g.mesh(rig.byName[q.mesh], false);
      const n = g.child(at[b], { name: `${q.mesh}_${id}`, mesh: meshes[q.mesh] }), S = KINDS[pr.kind].slide;
      if (S && q.mesh.replace(/_l$/, '') === S.part) sliders.push([n, E.cur[E.slot[id] + '_slide'], S.back]);
    }
  }
  // animation
  const N = E.N,
    times = Float32Array.from({ length: N }, (_, i) => i / M.fps),
    tA = g.accessor(times, 'SCALAR', 5126, { range: true }),
    t0 = g.accessor(new Float32Array(1), 'SCALAR', 5126, { range: true }),
    A = { name: title, channels: [], samplers: [] };
  const add = (node, how, data, n, interpolation = 'LINEAR') => {
    let still = true;
    for (let i = n; i < data.length && still; i++) if (Math.abs(data[i] - data[i % n]) > 1e-6) still = false;
    if (still) data = data.slice(0, n);
    A.samplers.push({
      input: still ? t0 : tA,
      output: g.accessor(data, n === 4 ? 'VEC4' : 'VEC3', 5126),
      interpolation: still ? 'STEP' : interpolation
    });
    A.channels.push({ sampler: A.samplers.length - 1, target: { node, path: how } });
  };
  names.forEach((name, b) => {
    const p = new Float32Array(N * 3), q = new Float32Array(N * 4), s = new Float32Array(N * 3), seen = E.cur[name + '_visible'];
    let scaled = !!seen;
    for (let i = 0; i < N; i++) {
      const o = (i * E.nb + b) * 10,
        K = E.K,
        r = turn([K[o + 3], K[o + 4], K[o + 5], K[o + 6]]),
        k = [K[o + 7], K[o + 8], K[o + 9]];
      p.set(point([K[o], K[o + 1], K[o + 2]]), i * 3);
      q.set(b === cam ? back(r) : r, i * 4);
      s.set(seen ? Array(3).fill(seen[i] > .5 ? 1 : 0) : size(k), i * 3);
      if (k.some(v => Math.abs(v - 1) > 1e-6)) scaled = true;
    }
    add(at[b], 'translation', p, 3);
    add(at[b], 'rotation', q, 4);
    if (scaled) add(at[b], 'scale', s, 3, seen ? 'STEP' : 'LINEAR'); // a prop that is not there yet has no size
  });
  for (const [n, c, far] of sliders) add(n, 'translation', Float32Array.from(c.flatMap(v => point([-far * v, 0, 0]))), 3);
  J.animations = [A];
  J.scenes[0].name = title;
  J.asset.extras = {
    move: title,
    fps: M.fps,
    events: (M.move?.events || []).map(e => ({ t: e.t, type: e.type, ...(e.hand ? { hand: e.hand } : {}) }))
  };
  return { bytes: g.save(file), keys: N, bones: rig.n };
}
