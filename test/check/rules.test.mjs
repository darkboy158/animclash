// Allowed contacts, settings, and what the browser threads answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readGltf } from '../../check/gltf.js';
import { Checker, checkModel, OptionError, readOptions, readRule, sampleTimes } from '../../check/clash.js';
import { ruleFor } from '../../check/words.js';
import { serve } from '../../check/serve.js';
import { build } from './make_samples.mjs';
import { boxes } from './small.mjs';

const glb = build('finger through prop').glb,
  model = readGltf(glb),
  checker = new Checker(model, {}),
  clip = model.clips[0],
  moment = .5;
const found = allow => {
  checker.setRules(allow);
  const s = checker.sample(clip, moment);
  return { found: s.patches.length, allowed: s.allowed, notes: checker.unmatched };
};

test('names of meshes, materials and bones, in either order, in any case, with * and ?', () => {
  assert.ok(found([]).found > 0);
  for (const rule of ['Hands:Torch', 'torch:HANDS', 'Clay:Torch', 'index_*_r:Torch', 'index_?_r:t*ch', 'hand_r/*:Torch', 'Hands[index*]:Torch', '*:*']) {
    const r = found([rule]);
    assert.equal(r.found, 0, rule);
    assert.ok(r.allowed > 0, rule);
    assert.deepEqual(r.notes, [], rule);
  }
});
test('a rule that is about something else changes nothing', () => {
  const before = found([]).found;
  for (const rule of ['Jacket:Torch', 'middle*:Torch', 'Hands:Body', 'Hands[middle*]:Torch', 'Body[index*]:Torch', 'hand_l/*:Torch'])
    assert.equal(found([rule]).found, before, rule);
});
test('a rule that fits nothing is pointed out, because it is probably a typing mistake', () =>
  assert.match(found(['hnads:Torch']).notes[0], /hnads.*fits nothing.*called hnads\./));
test('a rule can allow a contact up to a depth', () => {
  assert.equal(found(['Hands:Torch@2']).found, 0);
  assert.ok(found(['Hands:Torch@0.1']).found > 0);
  assert.equal(found([{ a: 'Hands', b: ['Torch', 'Body'], depth: 2 }]).found, 0);
});
test('the rule that the page makes from a clash allows exactly that clash', () => {
  const report = checkModel(model, { rate: 60 }), rule = ruleFor(report.clips[0].clashes[0]);
  assert.deepEqual(rule.a.concat(rule.b).filter(n => n === 'Torch'), ['Torch']);
  const again = checkModel(model, { rate: 60, allow: [rule] });
  assert.deepEqual(again.clips[0].clashes, []);
  assert.ok(again.clips[0].allowedSamples > 0);
  assert.deepEqual(readRule(JSON.parse(JSON.stringify(again.settings.allow[0]))), again.settings.allow[0]);
});
test('wrong settings are refused with a reason', () => {
  for (const [bad, pattern] of [
    [{ rate: 0 }, /rate/],
    [{ rate: 'fast' }, /rate/],
    [{ rat: 60 }, /rat/],
    [{ allow: 'a' }, /allow|":"/],
    [{ allow: ['a:b:c'] }, /more than one ":"/],
    [{ allow: ['a'] }, /":"/],
    [{ rest: 'sit' }, /rest/],
    [{ joint: -1 }, /joint/],
    [{ minDepth: 'x' }, /minDepth|min/i]
  ])
    assert.throws(
      () => readOptions(bad),
      e => { assert.ok(e instanceof OptionError, `${e.stack}`); assert.match(e.message, pattern); return true; },
      JSON.stringify(bad)
    );
});
test('the tested moments: both ends, even steps, no doubles', () => {
  const t = sampleTimes({ start: .5, end: 1.51 }, 10);
  assert.equal(t[0], .5);
  assert.equal(t.at(-1), 1.51);
  assert.equal(t.length, 12);
  assert.ok(t.every((x, i) => !i || (x > t[i - 1] && x - t[i - 1] <= .1 + 1e-9)));
  assert.deepEqual(sampleTimes({ start: 0, end: 0 }, 60), [0]);
  assert.equal(sampleTimes({ start: 0, end: 2 }, 60).length, 121);
});
test('the worker answers with the same clashes as the direct way', () => {
  const said = [],
    tell = serve(m => said.push(structuredClone(m))),
    last = () => said.at(-1),
    bytes = boxes([
      { name: 'Wall', half: [.5, .5, .5], at: [0, 0, 0] },
      {
        name: 'Box',
        half: [.05, .05, .05],
        at: [1.05, .01, .02],
        keys: [[0, 1.05, .01, .02], [.5, .49, .01, .02], [1, 1.05, .01, .02]]
      }
    ])
      .glb();
  tell({ type: 'open', bytes, options: {}, job: 1 });
  assert.equal(last().type, 'opened');
  assert.equal(last().describe.parts.length, 2);
  const samples = [];
  for (let from = 0; from < 61; from += 20) {
    tell({ type: 'test', clip: 0, rate: 60, from, to: from + 20, job: 2 });
    assert.equal(last().from, from);
    samples.push(...last().samples);
  }
  tell({ type: 'join', clip: 0, rate: 60, samples, job: 3 });
  assert.deepEqual(last().clip, structuredClone(checkModel(readGltf(bytes), { rate: 60 }).clips[0]));
  assert.equal(last().clip.clashes.length, 1);
  tell({ type: 'options', options: { allow: ['Box:Wall'] }, job: 4 });
  tell({ type: 'test', clip: 0, rate: 60, from: 30, to: 31, job: 5 });
  assert.deepEqual([last().samples[0].patches.length, last().job], [0, 5]);
  tell({ type: 'open', bytes: new Uint8Array(50), job: 6 });
  assert.deepEqual([last().type, last().job, last().name], ['error', 6, 'GltfError']);
});
