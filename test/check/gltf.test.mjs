// Does the reader give the right numbers for all the ways in which a glTF file may store them?
import test from 'node:test';
import assert from 'node:assert/strict';
import { readGltf, GltfError } from '../../check/gltf.js';
import { Poser, sampleChannel } from '../../check/pose.js';
import { Small, box, boxes } from './small.mjs';
import { build } from './make_samples.mjs';

const near = (a, b, limit = 1e-6, what = '') => {
  assert.equal(a.length, b.length, what);
  a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= limit, `${what} entry ${i}: ${v} is not ${b[i]}`));
};
/** Positions of the first part at a time in the first clip. */
const shape = (model, t = 0) => {
  const poser = new Poser(model);
  poser.prepare(poser.world(model.clips[0] || null, t));
  const out = new Float64Array(poser.parts[0].count * 3);
  poser.place(poser.parts[0], out);
  return [...out];
};
const TRIANGLE = [0, 0, 0, 1, 0, 0, 0, 1, 0];
const one = (attributes, extra = {}) => ({
  meshes: [{ name: 'M', primitives: [{ attributes, ...extra }] }],
  nodes: [{ name: 'N', mesh: 0 }]
});

test('a plain triangle in a .glb', () => {
  const f = new Small();
  Object.assign(f.json, one({ POSITION: f.add(TRIANGLE, 'VEC3') }));
  const model = readGltf(f.glb());
  near(shape(model), TRIANGLE);
  assert.deepEqual([...model.meshes[0].prims[0].F], [0, 1, 2]);
});

test('numbers in a neighbouring file, and inside the text', () => {
  const f = new Small();
  Object.assign(f.json, one({ POSITION: f.add(TRIANGLE, 'VEC3') }));
  let asked;
  near(shape(readGltf(f.gltf('my%20data.bin'), uri => { asked = uri; return f.binary; })), TRIANGLE);
  assert.equal(asked, 'my data.bin');
  near(shape(readGltf(f.gltf('data:application/octet-stream;base64,' + Buffer.from(f.binary).toString('base64')))), TRIANGLE);
});

test('sparse accessors, on top of numbers and on top of zeros', () => {
  const f = new Small(),
    a = f.add(TRIANGLE, 'VEC3'),
    where = f.view(Uint16Array.of(1)),
    values = f.view(Float32Array.of(5, 6, 7));
  f.json.accessors[a].sparse = {
    count: 1,
    indices: { bufferView: where, componentType: 5123 },
    values: { bufferView: values }
  };
  f.json.accessors.push({ ...f.json.accessors[a], bufferView: undefined });
  Object.assign(f.json, one({ POSITION: a }));
  near(shape(readGltf(f.glb())), [0, 0, 0, 5, 6, 7, 0, 1, 0]);
  f.json.meshes[0].primitives[0].attributes.POSITION = a + 1;
  near(shape(readGltf(f.glb())), [0, 0, 0, 5, 6, 7, 0, 0, 0]);
});

test('whole numbers, normalized and not', () => {
  const f = new Small(),
    a = f.add(Int16Array.of(0, 0, 0, 32767, 0, 0, 0, -32768, 0), 'VEC3', { normalized: true }),
    b = f.add(Int16Array.of(0, 0, 0, 300, 0, 0, 0, -200, 0), 'VEC3');
  Object.assign(f.json, one({ POSITION: a }));
  near(shape(readGltf(f.glb())), [0, 0, 0, 1, 0, 0, 0, -1, 0]);
  f.json.meshes[0].primitives[0].attributes.POSITION = b;
  near(shape(readGltf(f.glb())), [0, 0, 0, 300, 0, 0, 0, -200, 0]);
});

test('interleaved numbers (byteStride)', () => {
  const f = new Small(), mixed = Float32Array.from([0, 1, 2].flatMap(i => [...TRIANGLE.slice(i * 3, i * 3 + 3), 9, 9, 9]));
  f.json.accessors.push({ bufferView: f.view(mixed, { byteStride: 24 }), componentType: 5126, type: 'VEC3', count: 3 });
  Object.assign(f.json, one({ POSITION: 0 }));
  near(shape(readGltf(f.glb())), TRIANGLE);
});

test('triangle strips and fans keep the same side in front', () => {
  const f = new Small(),
    P = f.add([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0], 'VEC3'),
    up = F => {
      const p = [[0, 0], [1, 0], [0, 1], [1, 1]];
      for (let i = 0; i < F.length; i += 3) {
        const [a, b, c] = [p[F[i]], p[F[i + 1]], p[F[i + 2]]];
        assert.ok((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]) > 0);
      }
    };
  Object.assign(f.json, one({ POSITION: P }, { mode: 5 }));
  const strip = readGltf(f.glb()).meshes[0].prims[0].F;
  assert.equal(strip.length, 6);
  up(strip);
  f.json.meshes[0].primitives[0] = { attributes: { POSITION: P }, mode: 6, indices: f.add(Uint8Array.of(0, 1, 3, 2)) };
  const fan = readGltf(f.glb()).meshes[0].prims[0].F;
  assert.equal(fan.length, 6);
  up(fan);
});

test('shape keys (morph targets) move the surface, and their weights can be animated', () => {
  const f = new Small();
  Object.assign(
    f.json,
    one({ POSITION: f.add(TRIANGLE, 'VEC3') }, {
      targets: [
        { POSITION: f.add([0, 0, 1, 0, 0, 0, 0, 0, 0], 'VEC3') },
        { POSITION: f.add([0, 0, 0, 0, 2, 0, 0, 0, 0], 'VEC3') }
      ]
    })
  );
  f.json.meshes[0].weights = [.5, 0];
  near(shape(readGltf(f.glb())), [0, 0, .5, 1, 0, 0, 0, 1, 0]);
  f.json.animations = [{
    samplers: [{ input: f.add([0, 1]), output: f.add([0, 0, 1, .5]) }],
    channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }]
  }];
  near(shape(readGltf(f.glb()), .5), [0, 0, .5, 1, .5, 0, 0, 1, 0]);
});

test('STEP, LINEAR and CUBICSPLINE keys', () => {
  const at = (interpolation, values, t, path = 'translation', size = 3) => {
    const out = new Float64Array(size);
    sampleChannel({ times: Float32Array.of(0, 2), values: Float32Array.from(values), interpolation, path, size }, t, out, 0);
    return [...out];
  };
  near(at('STEP', [1, 0, 0, 5, 0, 0], 1.9), [1, 0, 0]);
  near(at('STEP', [1, 0, 0, 5, 0, 0], 2), [5, 0, 0]);
  near(at('LINEAR', [1, 0, 0, 5, 0, 0], .5), [2, 0, 0]);
  // cubic: in-tangent, value, out-tangent. Slope 1 at the start and 0 at the end, 2 seconds apart: at the middle 1/2 (1
  // + 5) + 2 x 1/8 x 1
  near(at('CUBICSPLINE', [0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 0, 5, 0, 0, 0, 0, 0], 1), [3.25, 0, 0]);
  near(at('LINEAR', [1, 0, 0, 5, 0, 0], -3), [1, 0, 0]);
  near(at('LINEAR', [1, 0, 0, 5, 0, 0], 9), [5, 0, 0]);
  // a turn of 90 degrees, given with the opposite sign: it must still go the short way
  const h = Math.SQRT1_2,
    half = at('LINEAR', [0, 0, 0, 1, 0, 0, -h, -h], 1, 'rotation', 4),
    s = Math.sin(Math.PI / 8),
    c = Math.cos(Math.PI / 8);
  near(half.map(v => v * Math.sign(half[3])), [0, 0, s, c]);
});

test('a skin with eight influences for each point (JOINTS_1), weights that do not add up to one, and an unusual bind pose', () => {
  // two bones along x; the point is held half by each. Bone 2 moves up by 2, so the point must move up by 1.
  const f = new Small(),
    P = f.add([1, 0, 0, 1, 1, 0, 1, 0, 1], 'VEC3'),
    J = f.add(new Uint8Array(12), 'VEC4'),
    W = f.add([.4, 0, 0, 0, .4, 0, 0, 0, .4, 0, 0, 0], 'VEC4'),
    J1 = f.add(Uint8Array.from([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 'VEC4'),
    W1 = f.add([.4, 0, 0, 0, .4, 0, 0, 0, .4, 0, 0, 0], 'VEC4');
  const ibm = f.add([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -2, 0, 0, 1], 'MAT4');
  Object.assign(f.json, {
    meshes: [{ primitives: [{ attributes: { POSITION: P, JOINTS_0: J, WEIGHTS_0: W, JOINTS_1: J1, WEIGHTS_1: W1 } }] }],
    nodes: [{ name: 'a', children: [1] }, { name: 'b', translation: [2, 0, 0] }, { mesh: 0, skin: 0, translation: [50, 0, 0] }],
    skins: [{ joints: [0, 1], inverseBindMatrices: ibm }],
    animations: [{
      samplers: [{ input: f.add([0, 1]), output: f.add([2, 0, 0, 2, 2, 0], 'VEC3') }],
      channels: [{ sampler: 0, target: { node: 1, path: 'translation' } }]
    }]
  });
  f.json.scenes[0].nodes = [0, 2];
  const model = readGltf(f.glb());
  near(shape(model, 0), [1, 0, 0, 1, 1, 0, 1, 0, 1]);
  near(shape(model, 1), [1, 1, 0, 1, 2, 0, 1, 1, 1]);
});

test('a node given as a matrix, with a mirrored parent', () => {
  const f = new Small();
  Object.assign(f.json, one({ POSITION: f.add(TRIANGLE, 'VEC3') }));
  f.json.nodes = [{ scale: [-1, 1, 1], children: [1] }, { mesh: 0, matrix: [0, 2, 0, 0, -2, 0, 0, 0, 0, 0, 2, 0, 3, 0, 0, 1] }];
  near(shape(readGltf(f.glb())), [-3, 0, 0, -3, 2, 0, -1, 0, 0]);
});

test('what cannot be read is refused with a reason', () => {
  const f = boxes([{ name: 'A', half: [1], at: [0, 0, 0] }]),
    whole = f.glb(),
    says = (data, pattern, resolve) =>
      assert.throws(() =>
        readGltf(data, resolve), e => {
          assert.ok(e instanceof GltfError, `${e.stack}`);
          assert.match(e.message, pattern);
          return true;
        });
  says(whole.subarray(0, whole.length - 40), /cut short/);
  says(whole.subarray(0, 6), /too short/);
  says(new Uint8Array(0), /empty/);
  says(new TextEncoder().encode('Kaydara FBX Binary  '), /FBX/);
  says(new TextEncoder().encode('hello world, this is text'), /not a \.glb/);
  says(new TextEncoder().encode('{ "asset": { "version": '), /not valid JSON/);
  const packed = (name, where) => {
    const g = boxes([{ name: 'A', half: [1], at: [0, 0, 0] }]);
    g.json.extensionsRequired = g.json.extensionsUsed = [name];
    where(g.json, { [name]: { bufferView: 0, buffer: 0 } });
    return g.glb();
  };
  says(packed('KHR_draco_mesh_compression', (j, e) => { j.meshes[0].primitives[0].extensions = e; }), /Draco.*without Draco/);
  says(packed('EXT_meshopt_compression', (j, e) => { j.bufferViews[0].extensions = e; }), /meshopt/);
  says(f.gltf('missing.bin'), /"missing\.bin"/, () => null);
  says(f.gltf('https://example.com/a.bin'), /web address/);
  const wrong = change => { const g = boxes([{ name: 'A', half: [1], at: [0, 0, 0] }]); change(g.json, g); return g.glb(); };
  says(wrong(j => { j.accessors[1].count = 9999; }), /past the end/);
  says(wrong(j => { j.accessors[0].count = 4; }), /uses vertex/);
  says(wrong(j => { j.nodes[0].children = [0]; }), /circle|parent/);
  says(wrong(j => { j.asset.version = '1.0'; }), /version/i);
  says(wrong((j, g) => { new Float32Array(g.chunks[0].buffer)[4] = NaN; }), /without a valid position/);
});

test('points and lines are left out, and said so', () => {
  const f = new Small(), P = f.add(TRIANGLE, 'VEC3');
  Object.assign(f.json, one({ POSITION: P }));
  f.json.meshes[0].primitives.push({ attributes: { POSITION: P }, mode: 1 });
  const model = readGltf(f.glb());
  assert.equal(model.meshes[0].prims.length, 1);
  assert.match(model.notes.join(), /points or lines/);
});

test('damaged files never crash the reader in an unclear way', () => {
  const whole = build('still').glb,
    { json } = boxes([{ name: 'A', half: [1], at: [0, 0, 0], keys: [[0, 0, 0, 0], [1, 1, 0, 0]] }]);
  let a = 12345;
  const next = n => (a = (a * 1103515245 + 12345) % 2147483648) % n;
  let refused = 0;
  const small = boxes([{ name: 'A', half: [1], at: [0, 0, 0], keys: [[0, 0, 0, 0], [1, 1, 0, 0]] }]).glb();
  for (let i = 0; i < 400; i++) {
    const copy = small.slice();
    for (let k = 0; k < 3; k++) copy[12 + next(copy.length - 12)] = next(256);
    try { readGltf(copy); } catch (e) { refused++; assert.equal(e.name, 'GltfError', `round ${i}: ${e.stack}`); }
  }
  assert.ok(refused > 50);
  assert.ok(json && whole.length);
});
