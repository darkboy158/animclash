// Small hand-made glTF files for the tests: every accessor is written out, so that rare parts of the format can be tried.
import { packGlb } from '../../check/example.js';

const COMPONENTS = new Map([
  [Int8Array, 5120],
  [Uint8Array, 5121],
  [Int16Array, 5122],
  [Uint16Array, 5123],
  [Uint32Array, 5125],
  [Float32Array, 5126]
]);

/** Collects numbers and descriptions, and writes them as .glb or as .gltf with a separate .bin. */
export class Small {
  constructor(json = {}) {
    this.json = {
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [],
      meshes: [],
      accessors: [],
      bufferViews: [],
      ...json
    };
    this.chunks = [];
    this.size = 0;
  }

  view(data, extra = {}) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength).slice();
    this.json.bufferViews.push({ buffer: 0, byteOffset: this.size, byteLength: bytes.length, ...extra });
    this.chunks.push(bytes, new Uint8Array(-bytes.length & 3));
    this.size += bytes.length + (-bytes.length & 3);
    return this.json.bufferViews.length - 1;
  }

  /** @param {ArrayLike<number>} data a typed array, or plain numbers for 32-bit floats */
  add(data, type = 'SCALAR', extra = {}) {
    if (Array.isArray(data)) data = Float32Array.from(data);
    const width = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    this.json.accessors.push({
      bufferView: this.view(data),
      componentType: COMPONENTS.get(data.constructor),
      type,
      count: data.length / width,
      ...extra
    });
    return this.json.accessors.length - 1;
  }

  get binary() {
    const out = new Uint8Array(this.size);
    let at = 0;
    for (const c of this.chunks) { out.set(c, at); at += c.length; }
    return out;
  }

  glb() {
    this.json.buffers = [{ byteLength: this.size }];
    return packGlb(this.json, this.chunks, this.size);
  }

  /** The same file as text, with the numbers at `uri`. */
  gltf(uri) {
    this.json.buffers = [{ byteLength: this.size, uri }];
    return new TextEncoder().encode(JSON.stringify(this.json));
  }
}

/** A closed box. Half sizes in metres. The corners are shared, so it is one piece. */
export function box(x, y = x, z = x) {
  const P = [];
  for (let i = 0; i < 8; i++) P.push(i & 1 ? x : -x, i & 2 ? y : -y, i & 4 ? z : -z);
  return { P, F: [0, 2, 1, 1, 2, 3, 4, 5, 6, 5, 7, 6, 0, 1, 4, 1, 5, 4, 2, 6, 3, 3, 6, 7, 0, 4, 2, 2, 4, 6, 1, 3, 5, 3, 7, 5] };
}

/**
 * Boxes without bones that move along straight lines: [{ name, material, half: [x, y, z], at: [x, y, z], keys: [[time,
 * x, y, z], ...] }]
 */
export function boxes(list, interpolation = 'LINEAR') {
  const file = new Small({ animations: [{ name: 'move', samplers: [], channels: [] }], materials: [] }), { json } = file;
  json.scenes[0].nodes = list.map((_, i) => i);
  list.forEach((b, i) => {
    const shape = box(...b.half);
    json.materials.push({ name: b.material || `${b.name} material` });
    json.meshes.push({
      name: b.name,
      primitives: [{
        attributes: { POSITION: file.add(shape.P, 'VEC3') },
        indices: file.add(Uint16Array.from(shape.F)),
        material: i
      }]
    });
    json.nodes.push({ name: b.name, mesh: i, translation: b.at });
    if (!b.keys) return;
    const [clip] = json.animations;
    clip.samplers.push({
      input: file.add(b.keys.map(k => k[0])),
      output: file.add(b.keys.flatMap(k => k.slice(1)), 'VEC3'),
      interpolation
    });
    clip.channels.push({ sampler: clip.samplers.length - 1, target: { node: i, path: 'translation' } });
  });
  return file;
}
