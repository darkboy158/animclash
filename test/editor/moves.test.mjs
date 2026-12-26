// The sample moves are clean, and a mistake put into one of them is found.
import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { report, verifyMove } from '../../engine/verify_all.mjs';
import { clashes, move, samples } from './kit.mjs';

const RATE = +process.env.CLASH_RATE || 30; // CLASH_RATE=240 npm test  for the full check

describe(`clean at ${RATE} tests a second`, { concurrency: 3 }, () => {
  for (const name of samples)
    if (!move(name).draft)
      test(name, async () => {
        const r = report(name, await verifyMove(name, RATE, { cores: 4 }), RATE, { save: false });
        assert.ok(r.clean, r.text);
      });
});

test('the draft with mistakes in it is not clean', () => {
  const found = clashes(move('rough_draft'));
  assert.ok(found['R:pistol_frame x hand_l'] > 20, JSON.stringify(found));
  assert.ok(found['hand_l x hand_r'] > 20, JSON.stringify(found));
});

test('a support hand that slips by 2 mm is found, and by 6 mm it is in the pistol too', () => {
  assert.deepEqual(clashes(move('three_shots'), 60, 12), {});
  const slip = by => {
    const m = move('three_shots');
    for (const k of m.tracks.handL) k.p[1] += by;
    return clashes(m, 60, 12);
  };
  assert.ok(slip(.2)['hand_l x hand_r'] > 0);
  assert.ok(slip(.6)['R:pistol_frame x hand_l'] > 0);
});

test('a fist closed on the flashlight is found', () => {
  const m = move('flashlight');
  for (const k of m.tracks.fingersR) k.pose = 'fist';
  assert.ok(Object.keys(clashes(m, 60, 30)).some(k => k.includes('light_body')));
});
