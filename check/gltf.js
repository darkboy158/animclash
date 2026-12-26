// Reads .glb and .gltf files. No dependencies, works in Node and in the browser.
//
// readGltf(bytes, resolve) returns a plain "model" object:
//   nodes  [{ name, parent, children, t, r, s, mesh, skin, weights }]   parents come before children in `order`
//   meshes [{ name, weights, prims: [{ name, material, color, P, F, J, W, influences, targets }] }]
//   skins  [{ name, joints, inverseBind }]
//   clips  [{ name, start, end, channels: [{ node, path, times, values, size, interpolation }] }]
//   notes  things in the file that were left out, in plain words
//
// It reads only what is needed to pose the triangles. Textures, cameras and lights are ignored.

export class GltfError extends Error { constructor(message) { super(message); this.name = 'GltfError'; } }

const fail = message => { throw new GltfError(message); };
const COMPONENT = {
  5120: { size: 1, get: 'getInt8', max: 127, Array: Int8Array },
  5121: { size: 1, get: 'getUint8', max: 255, Array: Uint8Array },
  5122: { size: 2, get: 'getInt16', max: 32767, Array: Int16Array },
  5123: { size: 2, get: 'getUint16', max: 65535, Array: Uint16Array },
  5125: { size: 4, get: 'getUint32', max: 4294967295, Array: Uint32Array },
  5126: { size: 4, get: 'getFloat32', max: 1, Array: Float32Array },
};
const WIDTH = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };

// Extensions that change where the vertices are, or how they are stored, in a way this reader does not know.
const PACKED = {
  KHR_draco_mesh_compression: 'Draco', EXT_meshopt_compression: 'meshopt', KHR_meshopt_compression: 'meshopt',
};
const HARMLESS =
  /^(KHR_materials_|KHR_texture_|KHR_lights_|KHR_mesh_quantization|KHR_xmp|KHR_audio|EXT_texture_|MSFT_texture_|EXT_lights_|VRM|MSFT_packing)/;

/**
 * @param {ArrayBuffer|Uint8Array} input the file
 * @param {(uri: string) => Uint8Array} [resolve] returns a neighbouring file, such as "hero.bin"
 */
export function readGltf(input, resolve) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const { json, binary } = unpack(bytes);
  if (!json.asset) fail('This is JSON, but not a glTF file: it has no "asset" entry.');
  if (!/^2(\.|$)/.test(String(json.asset.version)))
    fail(`This file uses glTF version ${json.asset.version}. Only version 2 can be read. Export it again as glTF 2.0.`);
  const notes = [];
  for (const name of json.extensionsRequired || [])
    if (!PACKED[name] && !HARMLESS.test(name))
      notes.push(`The file says that it needs the extension ${name}, which is not read here. Shapes may differ from what you see in other programs.`);

  // ---- buffers and accessors
  const plainName = uri => { try { return decodeURIComponent(uri); } catch { return uri; } };
  const buffers = [];
  const buffer = index => {
    if (buffers[index]) return buffers[index];
    const def = json.buffers?.[index];
    if (!def) fail(`The file points to buffer ${index}, which does not exist.`);
    let data;
    if (def.uri === undefined) data = index === 0 ? binary : null;
    else if (def.uri.startsWith('data:')) data = fromDataUri(def.uri);
    else if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(def.uri))
      fail(`The data of this file is at a web address (${def.uri.slice(0, 80)}). Nothing is downloaded here. Export the file as .glb.`);
    else data = resolve ? resolve(plainName(def.uri)) : null;
    if (!data)
      fail(def.uri
        ? `The file needs "${plainName(def.uri)}", which was not given. Add that file too, or export as .glb.`
        : 'The file has no binary data. It may be cut short.');
    if (data.length < (def.byteLength || 0))
      fail(`The data is cut short: ${def.byteLength} bytes expected, ${data.length} found.`);
    return buffers[index] = data;
  };
  const elements = (viewIndex, byteOffset, componentType, width, count, what) => {
    const type = COMPONENT[componentType] || fail(`${what} uses an unknown number type (${componentType}).`),
      view = json.bufferViews?.[viewIndex];
    if (!view) fail(`${what} points to a buffer view that does not exist.`);
    const packed = Object.keys(view.extensions || {}).find(name => PACKED[name]);
    if (packed
      && ((json.extensionsRequired || []).includes(packed) || json.buffers[view.buffer]?.extensions?.[packed]?.fallback))
      refusePacked(packed);
    const data = buffer(view.buffer),
      tight = type.size * width,
      stride = view.byteStride || tight,
      start = (view.byteOffset || 0) + (byteOffset || 0);
    if (count && start + stride * (count - 1) + tight > data.length)
      fail(`${what} reads past the end of the data. The file may be cut short.`);
    const at = data.byteOffset + start;
    if (stride === tight && at % type.size === 0) return new type.Array(data.buffer, at, count * width);
    const out = new type.Array(count * width), raw = new DataView(data.buffer, data.byteOffset, data.byteLength);
    for (let i = 0, k = 0; i < count; i++)
      for (let c = 0; c < width; c++) out[k++] = raw[type.get](start + i * stride + c * type.size, true);
    return out;
  };
  // Numbers of one accessor. Integers marked "normalized" become fractions, as the format says.
  const accessor = (index, what, keepIntegers = false) => {
    const def = json.accessors?.[index];
    if (!def) fail(`${what} points to accessor ${index}, which does not exist.`);
    const width = WIDTH[def.type] || fail(`${what} has the unknown type "${def.type}".`), { count, componentType } = def;
    let data = def.bufferView === undefined
      ? new (COMPONENT[componentType] || fail(`${what} uses an unknown number type (${componentType}).`)).Array(count * width)
      : elements(def.bufferView, def.byteOffset, componentType, width, count, what);
    if (def.sparse) {
      const { count: n, indices, values } = def.sparse;
      data = data.slice();
      const where = elements(indices.bufferView, indices.byteOffset, indices.componentType, 1, n, what),
        what2 = elements(values.bufferView, values.byteOffset, componentType, width, n, what);
      for (let i = 0; i < n; i++) {
        if (where[i] >= count) fail(`${what} changes an entry that does not exist.`);
        for (let c = 0; c < width; c++) data[where[i] * width + c] = what2[i * width + c];
      }
    }
    if (keepIntegers) return data;
    if (componentType === 5126) return data instanceof Float32Array ? data : Float32Array.from(data);
    const out = new Float32Array(data.length), top = def.normalized ? COMPONENT[componentType].max : 1;
    for (let i = 0; i < out.length; i++) out[i] = def.normalized ? Math.max(data[i] / top, -1) : data[i];
    return out;
  };

  // ---- nodes
  const nodes = (json.nodes || []).map((def, i) => {
    const node = {
      name: def.name ?? '',
      index: i,
      parent: -1,
      children: def.children || [],
      t: [0, 0, 0],
      r: [0, 0, 0, 1],
      s: [1, 1, 1],
      mesh: def.mesh ?? -1,
      skin: def.skin ?? -1,
      weights: def.weights || null
    };
    if (def.matrix)
      Object.assign(node, decompose(def.matrix));
    else {
      if (def.translation) node.t = def.translation;
      if (def.rotation) node.r = unit(def.rotation);
      if (def.scale) node.s = def.scale;
    }
    if (def.extensions?.EXT_mesh_gpu_instancing)
      notes.push(`"${def.name || 'A node'}" is drawn many times by instancing. Only one copy is checked.`);
    return node;
  });
  nodes.forEach((node, i) => {
    for (const c of node.children) {
      if (!nodes[c]) fail(`Node ${i} has a child that does not exist.`);
      if (nodes[c].parent >= 0) fail(`Node "${nodes[c].name || c}" has two parents. The file is not valid.`);
      nodes[c].parent = i;
    }
  });
  const order = [], roots = nodes.flatMap((n, i) => n.parent < 0 ? [i] : []);
  for (const stack = roots.reverse().slice(); stack.length;) {
    const i = stack.pop();
    order.push(i);
    for (let k = nodes[i].children.length - 1; k >= 0; k--) stack.push(nodes[i].children[k]);
  }
  if (order.length !== nodes.length) fail('The node tree goes round in a circle. The file is not valid.');
  const scene = json.scenes?.[json.scene ?? 0]?.nodes, shown = new Uint8Array(nodes.length);
  if (scene) {
    for (const stack = scene.slice(); stack.length;) {
      const i = stack.pop();
      if (!nodes[i]) fail('The scene lists a node that does not exist.');
      shown[i] = 1;
      stack.push(...nodes[i].children);
    }
  } else
    shown.fill(1);
  nodes.forEach((n, i) => { n.shown = !!shown[i]; });

  // ---- meshes
  const meshes = (json.meshes || []).map((def, m) => {
    const label = def.name || `mesh ${m + 1}`, prims = [];
    def.primitives.forEach((p, k) => {
      const mode = p.mode ?? 4, what = `Mesh "${label}"`;
      if (mode < 4) {
        notes.push(`${what} has a part made of points or lines. It has no surface, so it is not checked.`);
        return;
      }
      const draco = p.extensions?.KHR_draco_mesh_compression;
      if (draco
        && ((json.extensionsRequired || []).includes('KHR_draco_mesh_compression')
          || json.accessors?.[p.attributes?.POSITION]?.bufferView === undefined))
        refusePacked('KHR_draco_mesh_compression');
      if (p.attributes?.POSITION === undefined) {
        notes.push(`${what} has a part without positions. It is not checked.`);
        return;
      }
      const P = accessor(p.attributes.POSITION, `${what}, positions`), count = P.length / 3;
      for (let i = 0; i < P.length; i++)
        if (!Number.isFinite(P[i])) fail(`${what} has a vertex without a valid position (vertex ${Math.floor(i / 3)}).`);
      const raw = p.indices === undefined ? null : accessor(p.indices, `${what}, indices`, true),
        F = triangles(raw, count, mode);
      for (let i = 0; i < F.length; i++) if (F[i] >= count) fail(`${what} uses vertex ${F[i]}, but it has only ${count}.`);
      if (!F.length) return;
      let sets = 0;
      while (p.attributes[`JOINTS_${sets}`] !== undefined && p.attributes[`WEIGHTS_${sets}`] !== undefined) sets++;
      let J = null, W = null;
      if (sets) {
        J = new Uint16Array(count * 4 * sets);
        W = new Float32Array(count * 4 * sets);
        for (let s = 0; s < sets; s++) {
          const j = accessor(p.attributes[`JOINTS_${s}`], `${what}, joints`, true),
            w = accessor(p.attributes[`WEIGHTS_${s}`], `${what}, weights`);
          if (j.length !== count * 4 || w.length !== count * 4)
            fail(`${what}: the skin data does not fit the number of vertices.`);
          for (let v = 0; v < count; v++)
            for (let c = 0; c < 4; c++) { J[(v * sets + s) * 4 + c] = j[v * 4 + c]; W[(v * sets + s) * 4 + c] = w[v * 4 + c]; }
        }
        for (let v = 0, n = 4 * sets; v < count; v++) {
          let sum = 0;
          for (let c = 0; c < n; c++) sum += W[v * n + c];
          if (sum > 0) { for (let c = 0; c < n; c++) W[v * n + c] /= sum; } else W[v * n] = 1;
        }
      }
      const targets = (p.targets || []).map(t => t.POSITION === undefined ? null : accessor(t.POSITION, `${what}, shape keys`));
      if (targets.some(t => t && t.length !== P.length)) fail(`${what}: a shape key does not fit the number of vertices.`);
      const material = json.materials?.[p.material];
      prims.push({
        index: k,
        material: material?.name || (p.material !== undefined ? `material ${p.material + 1}` : ''),
        color: (material?.pbrMetallicRoughness?.baseColorFactor || [.8, .8, .8, 1]).slice(0, 4),
        P,
        F,
        J,
        W,
        influences: sets * 4,
        targets
      });
    });
    return { name: def.name || '', weights: def.weights || null, prims };
  });

  // ---- skins
  const skins = (json.skins || []).map((def, i) => {
    for (const j of def.joints) if (!nodes[j]) fail(`Skin ${i + 1} uses a bone that does not exist.`);
    let inverseBind;
    if (def.inverseBindMatrices === undefined) {
      inverseBind = new Float64Array(def.joints.length * 16);
      for (let j = 0; j < def.joints.length; j++) for (let k = 0; k < 4; k++) inverseBind[j * 16 + k * 5] = 1;
    } else
      inverseBind = Float64Array.from(accessor(def.inverseBindMatrices, `Skin ${i + 1}`));
    if (inverseBind.length < def.joints.length * 16) fail(`Skin ${i + 1} has fewer bind matrices than bones.`);
    return { name: def.name || '', joints: def.joints, inverseBind };
  });
  for (const node of nodes) {
    if (node.mesh >= 0 && !meshes[node.mesh]) fail(`"${node.name}" uses a mesh that does not exist.`);
    if (node.skin >= 0) {
      const skin = skins[node.skin] || fail(`"${node.name}" uses a skin that does not exist.`);
      if (node.mesh >= 0)
        for (const p of meshes[node.mesh].prims)
          if (p.J)
            for (let i = 0; i < p.J.length; i++)
              if (p.J[i] >= skin.joints.length) {
                if (p.W[i] > 0)
                  fail(`Mesh "${meshes[node.mesh].name || node.name}" uses bone ${p.J[i]}, but its skin has only ${skin.joints.length}.`);
                p.J[i] = 0;
              }
    }
  }

  // ---- clips
  const SIZE = { translation: 3, rotation: 4, scale: 3 };
  const clips = (json.animations || []).map((def, a) => {
    const channels = [];
    let start = Infinity, end = -Infinity;
    const name = def.name || `clip ${a + 1}`;
    for (const ch of def.channels || []) {
      const { node, path } = ch.target || {};
      if (path === 'pointer') {
        notes.push(`Clip "${name}" animates something other than bones and shapes. That part is not read.`);
        continue;
      }
      if (node === undefined || !nodes[node]) continue;
      const sampler = def.samplers?.[ch.sampler] || fail(`Clip "${name}" points to a sampler that does not exist.`),
        times = accessor(sampler.input, `Clip "${name}"`),
        values = accessor(sampler.output, `Clip "${name}"`),
        interpolation = sampler.interpolation || 'LINEAR';
      if (!times.length) continue;
      const size = SIZE[path] || values.length / times.length / (interpolation === 'CUBICSPLINE' ? 3 : 1);
      if (path !== 'weights' && !SIZE[path]) continue;
      if (!Number.isInteger(size) || values.length < times.length * size * (interpolation === 'CUBICSPLINE' ? 3 : 1))
        fail(`Clip "${name}" has fewer values than keys.`);
      start = Math.min(start, times[0]);
      end = Math.max(end, times[times.length - 1]);
      channels.push({ node, path, times, values, size, interpolation });
    }
    return { name, index: a, start: channels.length ? start : 0, end: channels.length ? end : 0, channels };
  });
  const seen = new Map();
  for (const c of clips) { const n = seen.get(c.name) || 0; seen.set(c.name, n + 1); if (n) c.name += ` (${n + 1})`; }
  return { nodes, order, meshes, skins, clips, notes: [...new Set(notes)], generator: json.asset.generator || '' };
}

function refusePacked(name) {
  const kind = PACKED[name];
  fail(`This file is compressed with ${kind} (${name}), which this tool cannot read. Export it again without ${kind} compression. In Blender: clear "Compression" in the glTF export options.`);
}

function unpack(bytes) {
  if (bytes.length < 12) fail('The file is empty or too short to be a 3D file.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), text = part => new TextDecoder().decode(part);
  if (view.getUint32(0, true) !== 0x46546C67) {
    let i = 0;
    if (bytes[0] === 0xEF && bytes[1] === 0xBB) i = 3;
    while (i < bytes.length && bytes[i] <= 32) i++;
    if (bytes[i] !== 0x7B)
      fail('This is not a .glb or .gltf file.' + (text(bytes.subarray(0, 18)).startsWith('Kaydara FBX')
        ? ' It is an FBX file. Open it in a 3D program and export it as .glb.'
        : ''));
    try {
      return { json: JSON.parse(text(bytes.subarray(i))), binary: null };
    } catch { fail('The .gltf file is not valid JSON. It may be cut short.'); }
  }
  const version = view.getUint32(4, true), length = Math.min(view.getUint32(8, true), bytes.length);
  if (version !== 2) fail(`This .glb uses container version ${version}. Only version 2 can be read.`);
  if (view.getUint32(8, true) > bytes.length)
    fail(`The file is cut short: ${view.getUint32(8, true)} bytes expected, ${bytes.length} found.`);
  let json = null, binary = null;
  for (let at = 12; at + 8 <= length;) {
    const size = view.getUint32(at, true), type = view.getUint32(at + 4, true);
    if (at + 8 + size > bytes.length) fail('The file is cut short.');
    const part = bytes.subarray(at + 8, at + 8 + size);
    if (type === 0x4E4F534A && !json) {
      try { json = JSON.parse(text(part)); } catch { fail('The description inside the .glb is not valid JSON.'); }
    } else if (type === 0x004E4942 && !binary)
      binary = part;
    at += 8 + size + (-size & 3);
  }
  if (!json) fail('The .glb has no description inside. It may be damaged.');
  return { json, binary };
}

function fromDataUri(uri) {
  const comma = uri.indexOf(','), head = uri.slice(0, comma), body = uri.slice(comma + 1);
  if (!/;base64$/i.test(head)) return new TextEncoder().encode(decodeURIComponent(body));
  const raw = atob(body), out = new Uint8Array(raw.length);
  for (let i = 0; i < out.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function triangles(index, count, mode) {
  const n = index ? index.length : count, at = i => index ? index[i] : i;
  if (mode === 4) { const out = new Uint32Array(n - n % 3); for (let i = 0; i < out.length; i++) out[i] = at(i); return out; }
  const out = new Uint32Array(Math.max(0, n - 2) * 3);
  for (let i = 0; i + 2 < n; i++) {
    const o = i * 3;
    if (mode === 5) {
      out[o] = at(i);
      out[o + 1] = at(i + 1 + (i & 1));
      out[o + 2] = at(i + 2 - (i & 1));
    } else {
      out[o] = at(0);
      out[o + 1] = at(i + 1);
      out[o + 2] = at(i + 2);
    }
  }
  return out;
}

const unit = q => { const l = Math.hypot(...q); return l > 0 ? q.map(x => x / l) : [0, 0, 0, 1]; };

function decompose(m) {
  const col = i => [m[i * 4], m[i * 4 + 1], m[i * 4 + 2]],
    [x, y, z] = [col(0), col(1), col(2)],
    s = [Math.hypot(...x), Math.hypot(...y), Math.hypot(...z)];
  if (x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]) < 0)
    s[0] = -s[0];
  const a = x.map(v => v / (s[0] || 1)),
    b = y.map(v => v / (s[1] || 1)),
    c = z.map(v => v / (s[2] || 1)),
    trace = a[0] + b[1] + c[2];
  let r;
  if (trace > 0) { const k = Math.sqrt(trace + 1) * 2; r = [(b[2] - c[1]) / k, (c[0] - a[2]) / k, (a[1] - b[0]) / k, k / 4]; }
  else if (a[0] > b[1] && a[0] > c[2]) {
    const k = Math.sqrt(1 + a[0] - b[1] - c[2]) * 2;
    r = [k / 4, (b[0] + a[1]) / k, (c[0] + a[2]) / k, (b[2] - c[1]) / k];
  }
  else if (b[1] > c[2]) {
    const k = Math.sqrt(1 + b[1] - a[0] - c[2]) * 2;
    r = [(b[0] + a[1]) / k, k / 4, (c[1] + b[2]) / k, (c[0] - a[2]) / k];
  }
  else {
    const k = Math.sqrt(1 + c[2] - a[0] - b[1]) * 2;
    r = [(c[0] + a[2]) / k, (c[1] + b[2]) / k, k / 4, (a[1] - b[0]) / k];
  }
  return { t: [m[12], m[13], m[14]], r: unit(r), s, matrix: Float64Array.from(m) };
}
