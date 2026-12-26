// The .glb file is read back with the reader of the checker, which shares no code with the writer.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { checkFile, openFile } from '../../check/node.mjs';
import { Poser } from '../../check/pose.js';
import { poseFrame } from '../../engine/bake.js';
import { keysOf, writeGlb } from '../../engine/export.js';
import { finishPose, newPose, skin } from '../../engine/rig.js';
import { baked, folder, move, rig, ROOT } from './kit.mjs';

const dir = folder(), assets = path.join(ROOT, 'assets');
test.after(() => fs.rmSync(dir, { recursive: true }));

const write = (name, M = baked(move(name))) => {
  const file = path.join(dir, name + '.glb');
  writeGlb(M, file, { assets });
  return { file, M, model: openFile(file).model };
};

// centimetres, X ahead, Y right, Z up -> metres, X left, Y up, Z ahead
const there = (x, y, z) => [-y / 100, z / 100, x / 100];

for (const name of ['reload', 'walk'])
  test(
    `${name}: every point of the body is where the engine puts it`,
    () => {
      const { M, model } = write(name), poser = new Poser(model), pose = newPose(rig);
      let worst = 0, points = 0;
      for (const i of [0, 37, 96, 101, M.N - 1]) {
        const W = poser.world(model.clips[0], i / M.fps);
        poseFrame(M, i, pose);
        finishPose(rig, pose);
        for (const part of poser.parts) {
          if (part.skin < 0) continue;
          const mesh = rig.byName[part.label], P = part.prim.P, own = new Float32Array(mesh.P.length), S = model.skins[part.skin];
          assert.equal(P.length, mesh.P.length, part.label);
          skin(mesh, pose.mats, own);
          for (let v = 0; v < P.length / 3; v += 7) {
            const got = [0, 0, 0];
            for (let j = 0; j < part.prim.J.length / (P.length / 3); j++) {
              const n = part.prim.J.length / (P.length / 3), w = part.prim.W[v * n + j], k = part.prim.J[v * n + j];
              if (!w) continue;
              const b = [0, 1, 2].map(
                  r => [0, 1, 2].reduce(
                    (s, c) => s + S.inverseBind[k * 16 + c * 4 + r] * P[v * 3 + c],
                    S.inverseBind[k * 16 + 12 + r]
                  )
                ),
                o = S.joints[k] * 16;
              for (let r = 0; r < 3; r++)
                got[r] += w * (W[o + r] * b[0] + W[o + 4 + r] * b[1] + W[o + 8 + r] * b[2] + W[o + 12 + r]);
            }
            const want = there(own[v * 3], own[v * 3 + 1], own[v * 3 + 2]);
            worst = Math.max(worst, Math.hypot(...got.map((x, c) => x - want[c])));
            points++;
          }
        }
      }
      assert.ok(points > 5000, `${points} points compared`);
      assert.ok(worst < 1e-4, `the furthest point is ${(worst * 1000).toFixed(3)} mm away`);
    }
  );

test(
  'the file has the eyes as a camera, the props, the events and one clip',
  () => {
    const { file, model } = write('three_shots');
    const bytes = fs.readFileSync(file), json = JSON.parse(bytes.subarray(20, 20 + bytes.readUInt32LE(12)));
    assert.equal(bytes.readUInt32LE(8), bytes.length);
    assert.equal(json.animations.length, 1);
    assert.equal(json.nodes.filter(n => n.camera === 0).length, 1);
    assert.ok(json.nodes.some(n => n.name === 'prop_R') && json.nodes.some(n => n.name === 'pistol_slide_R'));
    assert.deepEqual(json.asset.extras.events.map(e => e.t), [.6, 1.05, 1.5]);
    assert.ok(Math.abs(Math.max(...model.clips[0].channels.map(c => c.times.at(-1))) - 2.8) < 1e-5);
  }
);

test(
  'a prop is a child of the hand that holds it, and moves with it between keys',
  () => {
    const M = baked(move('flashlight')), E = keysOf(M), b = E.names.indexOf('prop_R');
    assert.equal(E.names[E.par[b]], 'hand_r');
    for (let i = 1; i < E.N; i++)
      for (let k = 0; k < 7; k++) assert.ok(Math.abs(E.K[(i * E.nb + b) * 10 + k] - E.K[b * 10 + k]) < 1e-4);
  }
);

test(
  'the checker for any GLB agrees: the clean move is clean, the draft is not',
  async () => {
    const good = await checkFile(write('three_shots').file, { rate: 20 }),
      bad = await checkFile(write('rough_draft').file, { rate: 20 });
    const pairs = r => r.clips
      .flatMap(c => c.clashes)
      .filter(c => /hand_/.test(c.a.part + c.b.part))
      .map(c => [c.a.part, c.b.part].sort().join(' x '));
    assert.deepEqual(pairs(good), []);
    assert.ok(pairs(bad).some(p => p.includes('hand_l') && p.includes('pistol')), pairs(bad).join());
  }
);
