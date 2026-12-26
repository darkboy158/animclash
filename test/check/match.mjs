// Compares a report with the answers of make_samples.mjs.
import assert from 'node:assert/strict';
import { readGltf } from '../../check/gltf.js';
import { checkModel } from '../../check/clash.js';
import { belongs, build, truth } from './make_samples.mjs';

export const nameOf = s => [s.part, ...s.bones].join(' ');
export const shortly = clip =>
  clip.clashes.map(c => `${c.kind} ${c.a.part}/${c.a.bone} x ${c.b.part}/${c.b.bone} ${c.from}-${c.to} s ${c.depthCm} cm`)
    .join('; ')
  || 'nothing';

/** Tests one named sample. `change` may alter the model first (for example cut all triangles apart). */
export function look(name, rate, { change = m => m, options = {} } = {}) {
  const sample = build(name), report = checkModel(change(readGltf(sample.glb)), { rate, ...options });
  return { sample, report, clip: report.clips[0] };
}

/** Every planted fault must be there, at the right time, place and depth, and nothing else may be reported. */
export function judge({ sample, clip }) {
  const step = 1 / clip.rate, text = `${sample.name} at ${clip.rate}: ${shortly(clip)}`;
  if (sample.faults === 'truth') { // body against body: the answers come from the round cones
    const all = truth(sample.scene, sample.keys, 240).clashes, key = all.filter(c => c.worst > .005);
    assert.ok(key.length);
    for (const k of key) {
      const c = clip.clashes.filter(c => (belongs(c.a, k.a) && belongs(c.b, k.b)) || (belongs(c.a, k.b) && belongs(c.b, k.a)));
      assert.ok(c.length, `${k.a} and ${k.b} not found. ${text}`);
    }
    const first = Math.min(...key.map(k => k.spans[0][0])),
      last = Math.max(...key.map(k => k.spans.at(-1)[1])),
      deep = Math.max(...key.map(k => k.worst)) * 100;
    assert.ok(
      Math.abs(clip.clashes[0].from - first) < step + .03 && Math.abs(clip.clashes[0].to - last) < step + .03,
      `answer ${first}-${last}. ${text}`
    );
    assert.ok(Math.abs(clip.clashes[0].depthCm - deep) < Math.max(1.5, deep * .3), `answer ${deep} cm. ${text}`);
    // The mesh is a little fuller at the armpit than the cones, so the upper arm may touch a little earlier. The jacket
    // hangs 1.2 cm outside the body, and the cones do not know it, so its sleeve touches earlier still.
    const start = Math.min(...all.map(k => k.spans[0][0])), end = Math.max(...all.map(k => k.spans.at(-1)[1]));
    for (const c of clip.clashes) {
      const early = [c.a.part, c.b.part].includes('Jacket') ? .12 : .06;
      assert.ok(c.from >= start - early && c.to <= end + early, text);
    }
    return;
  }
  assert.equal(clip.clashes.length > 0, sample.faults.length > 0, text);
  for (const f of sample.faults) {
    const c = clip.clashes.find(c =>
      (f.a.test(nameOf(c.a)) && f.b.test(nameOf(c.b))) || (f.a.test(nameOf(c.b)) && f.b.test(nameOf(c.a))));
    assert.ok(c, text);
    assert.equal(c.kind, f.kind || 'crossing', text);
    assert.ok(c.from >= f.from - 1e-3 && c.to <= f.to + 1e-3, `answer ${f.from}-${f.to}. ${text}`);
    assert.ok(c.worst >= f.from && c.worst <= f.to);
    if (f.at !== undefined && !f.kind) assert.ok(Math.abs(c.worst - f.at) <= Math.max(step, .02), text);
    if (f.depth)
      assert.ok(
        c.depthCm / 100 <= f.depth * 1.2 + 1e-3 && c.depthCm / 100 >= f.depth * .6,
        `answer ${f.depth * 100} cm. ${text}`
      );
  }
  assert.equal(clip.events, sample.faults.length, text);
}
