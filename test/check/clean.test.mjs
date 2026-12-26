// Clips without a fault, some of which look like one. Nothing may be reported.
import test from 'node:test';
import assert from 'node:assert/strict';
import { judge, look } from './match.mjs';

test('standing and looking around', () => judge(look('still', 60)));
test('an elbow in a sleeve, bent by 90 degrees', () => judge(look('elbow bend 90', 60)));
test('an elbow in a sleeve, bent by 125 degrees, where the creases overlap', () => judge(look('elbow bend 125', 60)));
test('a deep squat', () => judge(look('squat', 60)));
test('a fist', () => judge(look('fist', 60)));
test('a prop that is shrunk to nothing inside the body, the usual way to hide it', () => judge(look('hidden prop', 60)));
test('a belt that cuts into the body in the rest pose is listed once, and is no fault of the clip', () => {
  const { sample, report, clip } = look('rest overlap', 60);
  assert.deepEqual(clip.clashes, []);
  const always = report.model.always.filter(c => [c.a.part, c.b.part].includes('Belt'));
  assert.equal(always.length, 1);
  assert.ok(sample.always[0].b.test(always[0].b.part));
  assert.ok(always[0].triangles > 0);
});
test('the strictness can be changed: with joint 0.1 the bent elbow is reported', () =>
  assert.ok(look('elbow bend 125', 10, { options: { joint: .1 } }).clip.clashes.length > 0));
