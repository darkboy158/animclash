// The geometry under the checker, compared with slow and simple versions of the same questions, and with boxes whose
// answer is known by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Tree, cross, crossings, nearest } from '../../check/tree.js';
import { readGltf } from '../../check/gltf.js';
import { Checker, checkModel } from '../../check/clash.js';
import { boxes } from './small.mjs';
import { build, random } from './make_samples.mjs';

/** A different way to ask the same: does an edge of one triangle pass through the inside of the other? */
function edgesPass(P, A, B) {
  const v = i => [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]],
    minus = (a, b) => a.map((x, k) => x - b[k]),
    dot = (a, b) => a.reduce((s, x, k) => s + x * b[k], 0),
    times = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const volume = (a, b, c, d) => dot(minus(a, d), times(minus(b, d), minus(c, d))),
    through = (p, q, [a, b, c]) => {
      const s = volume(a, b, c, p), t = volume(a, b, c, q);
      if (s * t >= 0) return false;
      const x = volume(p, q, a, b), y = volume(p, q, b, c), z = volume(p, q, c, a);
      return (x > 0 && y > 0 && z > 0) || (x < 0 && y < 0 && z < 0);
    };
  const a = A.map(v), b = B.map(v);
  return [0, 1, 2].some(k => through(a[k], a[(k + 1) % 3], b) || through(b[k], b[(k + 1) % 3], a));
}

test('the triangle test agrees with a different method on 20,000 random pairs', () => {
  const r = random(7), P = new Float64Array(18);
  let yes = 0;
  for (let i = 0; i < 20000; i++) {
    for (let k = 0; k < 18; k++) P[k] = r(-1, 1);
    const a = cross(P, 0, 3, 6, P, 9, 12, 15, 1e-12), b = edgesPass(P, [0, 1, 2], [3, 4, 5]);
    assert.equal(a, b, `pair ${i}`);
    yes += a;
  }
  assert.ok(yes > 1500 && yes < 18500, `${yes} crossing pairs`);
});

test('touching and lying flat is not crossing', () => {
  const P =
    Float64Array.from([0, 0, 0, 2, 0, 0, 0, 2, 0, /* flat on it */ .2, .2, 0, 1, .2, 0, .2, 1, 0, /* stands on it */ .3, .3, 0, .8, .3, 0, .3, .3, 1, /* goes through */ .3, .3, -.1, .8, .3, -.1, .3, .3, 1]);
  assert.equal(cross(P, 0, 3, 6, P, 9, 12, 15, 1e-9), false);
  assert.equal(cross(P, 0, 3, 6, P, 18, 21, 24, 1e-9), false);
  assert.equal(cross(P, 0, 3, 6, P, 27, 30, 33, 1e-9), true);
});

test('the tree finds exactly the pairs that a test of all pairs finds, also after the points have moved', () => {
  const r = random(3),
    n = 500,
    P = new Float64Array(n * 9),
    F = Uint32Array.from({ length: n * 3 }, (_, i) => i),
    fill = () => {
      for (let t = 0; t < n; t++) {
        const c = [r(-1, 1), r(-1, 1), r(-1, 1)];
        for (let k = 0; k < 9; k++) P[t * 9 + k] = c[k % 3] + r(-.25, .25);
      }
    };
  fill();
  const half = n / 2,
    list = (a, b) => Uint32Array.from({ length: b - a }, (_, i) => a + i),
    A = new Tree(F, list(0, half), P, t => t % 5),
    B = new Tree(F, list(half, n), P),
    own = Uint32Array.from(F);
  for (let round = 0; round < 3; round++) {
    if (round) fill();
    A.refit(P);
    B.refit(P);
    const found = [], all = [];
    crossings(A, B, own, 1e-9, (a, b) => found.push(`${a} ${b}`));
    crossings(A, A, own, 1e-9, (a, b) => found.push(`${Math.min(a, b)} ${Math.max(a, b)}`));
    for (let a = 0; a < half; a++)
      for (let b = a + 1; b < n; b++)
        if (cross(P, a * 9, a * 9 + 3, a * 9 + 6, P, b * 9, b * 9 + 3, b * 9 + 6, 1e-9)) all.push(`${a} ${b}`);
    assert.ok(all.length > 50);
    assert.deepEqual(found.sort(), all.sort());
    const p = [r(-1, 1), r(-1, 1), r(-1, 1)], hit = nearest(A, ...p), q = [hit.x, hit.y, hit.z];
    let best = Infinity;
    for (let a = 0; a < half; a++)
      for (let i = 0; i <= 40; i++)
        for (let j = 0; j + i <= 40; j++) {
          const u = i / 40, v = j / 40, w = 1 - u - v;
          best = Math.min(
            best,
            Math.hypot(...p.map((x, k) => x - w * P[a * 9 + k] - u * P[a * 9 + 3 + k] - v * P[a * 9 + 6 + k]))
          );
        }
    assert.ok(hit.d <= best + 1e-9 && hit.d > best - .02);
    assert.ok(Math.abs(Math.hypot(...p.map((x, k) => x - q[k])) - hit.d) < 1e-9);
  }
});

// Times in the report are rounded to 0.0001 s.
const find = (list, options, interpolation) => checkModel(readGltf(boxes(list, interpolation).glb()), options).clips[0];
// A small box flies along x with 1 m/s towards a large one. Their faces meet after 0.5 s. Then it goes 6 cm in, and back out.
const small = [.05, .05, .05], big = [.5, .5, .5], flight = [[0, 1.05, .01, .02], [.56, .49, .01, .02], [1.12, 1.05, .01, .02]];
const pair = keys => [{ name: 'Wall', half: big, at: [0, 0, 0] }, { name: 'Box', half: small, at: [1.05, .01, .02], keys }];

test('two boxes: time, place and depth are right', () => {
  const clip = find(pair(flight), { rate: 240 });
  assert.equal(clip.clashes.length, 1);
  const [c] = clip.clashes;
  assert.ok(c.from > .5 && c.from <= .5 + 1 / 240 + 1e-4, `from ${c.from}`);
  assert.ok(c.to < .62 && c.to >= .62 - 1 / 240 - 1e-4, `to ${c.to}`);
  assert.ok(Math.abs(c.worst - .56) <= 1 / 240, `worst ${c.worst}`);
  assert.ok(Math.abs(c.depthCm - 6) <= 100 / 240 + 1e-6, `depth ${c.depthCm}`);
  assert.ok(Math.hypot(c.at[0] - .5, c.at[1] - .01, c.at[2] - .02) < .08, `place ${c.at}`);
  assert.deepEqual([c.a.part, c.b.part].sort(), ['Box', 'Wall']);
  assert.equal(c.kind, 'crossing');
});

test('boxes that only come close, or only touch, are not reported', () => {
  assert.deepEqual(find(pair([[0, 1.05, 0, 0], [.5, .5501, 0, 0], [1, 1.05, 0, 0]]), { rate: 240 }).clashes, []);
  assert.deepEqual(
    find(
      [
        { name: 'Wall', half: big, at: [0, 0, 0] },
        {
          name: 'Box',
          half: [.0625, .0625, .0625],
          at: [1.0625, .015625, .03125],
          keys: [[0, 1.0625, .015625, .03125], [.5, .5625, .015625, .03125], [1, 1.0625, .015625, .03125]]
        }
      ],
      { rate: 240 }
    ).clashes,
    []
  );
});

test('a small box that is completely inside is found, although no surfaces cross', () => {
  const clip = find(pair([[0, 1.05, 0, 0], [.4, .1, .01, .02], [.8, 1.05, 0, 0], [1, 1.05, 0, 0]]), { rate: 60 }, 'STEP');
  assert.equal(clip.clashes.length, 1);
  const [c] = clip.clashes;
  assert.equal(c.kind, 'inside');
  assert.ok(c.from >= .4 && c.from < .4 + 1 / 60 + 1e-4 && c.to <= .8 && c.to > .8 - 2 / 60);
  assert.ok(c.depthCm > 30 && c.depthCm <= 45.1, `${c.depthCm}`);
});

test('the box that is around everything in the rest pose (a room) is reported once and is not a fault', () => {
  const report = checkModel(
    readGltf(boxes([
      { name: 'Room', half: [2, 2, 2], at: [0, 0, 0] },
      { name: 'Box', half: small, at: [.5, 0, 0], keys: [[0, .5, 0, 0], [1, -.5, 0, 0]] }
    ])
      .glb()),
    {}
  );
  assert.deepEqual(report.clips[0].clashes, []);
  assert.equal(report.model.always.length, 1);
  assert.equal(report.model.always[0].kind, 'inside');
});

test('leaving out triangles that are neighbours along the surface does not change the result', () => {
  for (const name of ['squat', 'arm through torso']) {
    const { glb, keys } = build(name),
      checker = new Checker(readGltf(glb)),
      clip = checker.model.clips[0],
      look = t => checker.sample(clip, t).patches.map(p => [p.kind, p.a, p.b, [...p.A].sort(), [...p.B].sort()]);
    const t = keys[keys.length >> 1][0], fast = look(t);
    checker.kin = checker.kin.map(() => null);
    assert.deepEqual(look(t), fast, name);
    if (name !== 'squat') assert.ok(fast.length);
  }
});
