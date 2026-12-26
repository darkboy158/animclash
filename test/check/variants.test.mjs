// The same clip stored in other ways must give the same answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readGltf } from '../../check/gltf.js';
import { checkModel } from '../../check/clash.js';
import { mannequin, poseClip, quat, writeGlb } from '../../check/example.js';
import { judge, look, shortly } from './match.mjs';
import { LOW, SAMPLES } from './make_samples.mjs';

const plain = look('arm through torso', 60);
const same = (clip, limit = 0) => {
  assert.equal(clip.clashes.length, plain.clip.clashes.length, shortly(clip));
  clip.clashes.forEach((c, i) => {
    const p = plain.clip.clashes[i];
    assert.deepEqual([c.a.part, c.b.part, c.from, c.to], [p.a.part, p.b.part, p.from, p.to]);
    assert.ok(Math.abs(c.depthCm - p.depthCm) <= limit + .011, `${c.depthCm} and ${p.depthCm}`);
  });
};

test('every triangle with its own three points, as exporters write hard edges and texture seams', () => {
  const split = model => {
    for (const m of model.meshes)
      for (const p of m.prims) {
        const { F, P, J, W, influences: n } = p,
          k = F.length,
          Q = new Float32Array(k * 3),
          j = J && new Uint16Array(k * n),
          w = W && new Float32Array(k * n);
        for (let i = 0; i < k; i++) {
          for (let c = 0; c < 3; c++) Q[i * 3 + c] = P[F[i] * 3 + c];
          if (J) for (let c = 0; c < n; c++) { j[i * n + c] = J[F[i] * n + c]; w[i * n + c] = W[F[i] * n + c]; }
        }
        Object.assign(p, { P: Q, F: Uint32Array.from({ length: k }, (_, i) => i), J: j, W: w });
      }
    return model;
  };
  same(look('arm through torso', 60, { change: split }).clip);
});

test('bones whose own axes point anywhere', () => {
  const { keys } = SAMPLES['arm through torso'](), scene = mannequin({ ...LOW, torch: false });
  scene.rig.bones.forEach((b, i) => { b.turn = quat([i * 37 % 180, i * 61 % 90, -i * 23 % 90]); });
  same(checkModel(readGltf(writeGlb(scene, [poseClip('turned', scene, keys)])), { rate: 60 }).clips[0], .02);
});

test('a model in centimetres under a node with scale 0.01', () => {
  const small = model => { // all lengths times 100, and a node on top that makes it small again
    for (const m of model.meshes) for (const p of m.prims) p.P = p.P.map(v => v * 100);
    for (const n of model.nodes) n.t = Array.from(n.t, v => v * 100);
    for (const c of model.clips)
      for (const ch of c.channels) if (ch.path === 'translation') ch.values = ch.values.map(v => v * 100);
    for (const s of model.skins)
      for (let i = 0; i < s.inverseBind.length; i += 16) for (let k = 12; k < 15; k++) s.inverseBind[i + k] *= 100;
    const top = model.nodes.length;
    model.nodes.push({
      name: 'Armature',
      index: top,
      parent: -1,
      children: model.nodes.flatMap((n, i) => n.parent < 0 ? [i] : []),
      t: [0, 0, 0],
      r: [0, 0, 0, 1],
      s: [.01, .01, .01],
      mesh: -1,
      skin: -1,
      weights: null,
      shown: true
    });
    for (const c of model.nodes[top].children) model.nodes[c].parent = top;
    model.order.unshift(top);
    return model;
  };
  same(look('arm through torso', 60, { change: small }).clip, .02);
});

test('the whole body as one mesh with several materials', () => {
  const { scene, keys } = SAMPLES['arm through torso'](), [body, hands, jacket] = scene.meshes, size = body.P.length / 3;
  // body and hands become one mesh. An arm through the chest is then a mesh that cuts through itself.
  const joined = {
    name: 'Everything',
    material: 'Clay',
    P: [...body.P, ...hands.P],
    F: [...body.F, ...Array.from(hands.F, i => i + size)],
    J: Uint16Array.from([...body.J, ...hands.J]),
    W: Float32Array.from([...body.W, ...hands.W])
  },
    one = { ...scene, meshes: [joined, jacket] };
  const clip = checkModel(readGltf(writeGlb(one, [poseClip('one', one, keys)])), { rate: 60 }).clips[0];
  const own = clip.clashes.filter(c => c.a.part === 'Everything' && c.b.part === 'Everything');
  assert.ok(own.length, shortly(clip));
  assert.ok(own[0].from >= .7 && own[0].to <= .9);
  assert.ok(own.some(c => [c.a.bone, c.b.bone].some(b => /hand|index|middle|ring|pinky|thumb/.test(b))), shortly(clip));
});

test('the plain version is right', () => judge(plain));
