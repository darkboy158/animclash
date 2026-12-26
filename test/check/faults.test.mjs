// Clips with planted faults: is each one found, at the right time, place and depth?
import test from 'node:test';
import assert from 'node:assert/strict';
import { judge, look, shortly } from './match.mjs';

test('an arm that goes through the chest', () => judge(look('arm through torso', 120)));
test('a finger that goes through the torch', () => judge(look('finger through prop', 240)));
test('the front of a jacket that sinks into the belly', () => judge(look('cloth through body', 120)));
test('a small ball that jumps into the belly without crossing the skin', () => judge(look('completely inside', 60)));
test('a clash shorter than one moment at 60 per second: missed at 60, found at 240', () => {
  const slow = look('short clash', 60).clip, fast = look('short clash', 240);
  assert.deepEqual(slow.clashes, [], shortly(slow));
  judge(fast);
  assert.equal(fast.clip.clashes[0].samples, 1);
});
test('a limit for the smallest depth leaves out small clashes only', () => {
  assert.equal(look('cloth through body', 60, { options: { minDepth: 5 } }).clip.clashes.length, 0);
  assert.equal(look('cloth through body', 60, { options: { minDepth: 1 } }).clip.clashes.length, 1);
});
