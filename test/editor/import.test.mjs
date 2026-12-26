// Body motion from BVH files: other joint names, other axes, and files that are broken.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { convert, matchJoints, readBvh } from '../../tools/import_motion.mjs';
import { T } from '../../engine/math.js';
import { rig, ROOT } from './kit.mjs';

const text = fs.readFileSync(path.join(ROOT, 'sources/motion/walk.bvh'), 'utf8'), base = convert(readBvh(text), { rig });

const apart = (a, b) => {
  let worst = 0;
  assert.equal(a.clip.frames.length, b.clip.frames.length);
  a.clip.frames.forEach(
    (f, i) => f.forEach(
      (l, k) => l.forEach((v, c) => { worst = Math.max(worst, Math.abs(v - b.clip.frames[i][k][c]) / (c < 3 ? 1 : .05)); })
    )
  );
  a.clip.root.forEach((r, i) => r.forEach((v, c) => { worst = Math.max(worst, Math.abs(v - b.clip.root[i][c])); }));
  return worst;
};

// The world place of every bone in one frame.
const place = ({ clip }, i) => {
  const G = {}, at = Object.fromEntries(clip.bones.map((b, k) => [b, k]));
  for (const b of clip.bones) {
    const l = clip.frames[i][at[b]], up = rig.bones[rig.parent[rig.idx[b]]], X = { p: l.slice(0, 3), q: l.slice(3) };
    G[b] = G[up] ? T.mul(G[up], X) : { p: [clip.root[i][0], clip.root[i][1], 0], q: rig.bind[rig.idx.root].q };
  }
  return G;
};

test(
  'the walk goes forward, stands on the ground and does not slide',
  () => {
    assert.ok(Math.abs(base.travel / 100 - 1.32 * 6 * base.scale) < .2, `${base.travel} cm`);
    const F = base.clip.frames.map((_, i) => place(base, i)), low = rig.bind[rig.idx.ball_l].p[2];
    let slide = 0, steps = 0, deepest = 9;
    for (const s of ['ball_l', 'ball_r'])
      F.forEach((f, i) => {
        deepest = Math.min(deepest, f[s].p[2] - low);
        if (!i || f[s].p[2] > low + .1 || F[i - 1][s].p[2] > low + .1) return;
        steps++;
        slide = Math.max(slide, Math.hypot(f[s].p[0] - F[i - 1][s].p[0], f[s].p[1] - F[i - 1][s].p[1]));
      });
    assert.ok(steps > 150, `${steps} frames with a foot on the ground`);
    assert.ok(deepest > -.1, `${deepest} cm below the ground`);
    assert.ok(slide < .5, `${slide} cm in one frame`);
    for (const f of F) assert.ok(f.head.p[2] > 150 && f.head.p[2] < 172);
  }
);

const RENAME = {
  'other programs, side in front': n => (
    { Hips: 'pelvis', Spine: 'spine_01', Spine1: 'spine_02', Spine2: 'spine_03', Neck: 'neck_01', Head: 'head' }[n]
      || n.replace(
        /^(Left|Right)(.*)$/,
        (_, s, b) => ({
          UpLeg: 'thigh', Leg: 'calf', Foot: 'foot', ToeBase: 'ball', Shoulder: 'clavicle', Arm: 'upperarm', ForeArm: 'lowerarm',
          Hand: 'hand', HandMiddle1: 'middle_01'
        })[b]
          + (s === 'Left' ? '_l' : '_r')
      )
  ),
  'a prefix with a colon': n => 'mixamorig:' + n,
  'biped names with spaces': n => 'Bip01 '
    + (
      { Hips: 'Pelvis', Spine: 'Spine', Spine1: 'Spine1', Spine2: 'Spine2', Neck: 'Neck', Head: 'Head' }[n]
        || n.replace(
          /^(Left|Right)(.*)$/,
          (_, s, b) => s[0]
            + ' '
            + {
              UpLeg: 'Thigh', Leg: 'Calf', Foot: 'Foot', ToeBase: 'Toe0', Shoulder: 'Clavicle', Arm: 'UpperArm',
              ForeArm: 'Forearm', Hand: 'Hand', HandMiddle1: 'Finger1'
            }[b]
        )
    ),
  'hip, knee and ankle': n => (
    { Spine: 'Chest', Spine1: 'Chest2', Spine2: 'Chest3' }[n]
      || n.replace(
        /^(Left|Right)(.*)$/,
        (_, s, b) => s
          + {
            UpLeg: 'Hip', Leg: 'Knee', Foot: 'Ankle', ToeBase: 'Toe', Shoulder: 'Collar', Arm: 'Shoulder', ForeArm: 'Elbow',
            Hand: 'Wrist', HandMiddle1: 'HandMiddle1'
          }[b]
      )
  ),
  'the upper leg called hip, the lower one leg': n => n.replace(/^(Left|Right)UpLeg$/, '$1Hip')
};
for (const [name, other] of Object.entries(RENAME))
  test(`joint names: ${name}`, () => {
    const t = text.replace(/(ROOT|JOINT) (\S+)/g, (_, k, n) => `${k} ${other(n)}`);
    assert.notEqual(t, text);
    assert.ok(apart(base, convert(readBvh(t), { rig })) < 1e-6);
  });

test('own names with a map, and a clear message without it', () => {
  const t = text.replace(/LeftUpLeg/g, 'Part_7');
  assert.throws(() => convert(readBvh(t), { rig }), /thigh_l.*[\s\S]*Part_7[\s\S]*--map/);
  assert.ok(apart(base, convert(readBvh(t), { rig, map: { thigh_l: 'Part_7' } })) < 1e-6);
});

// The same motion with other axes: every offset, place and turn goes through the turn of the axes.
function turned(t, axes) {
  // axes: for the new x, y, z which old axis it is, with its sign
  const b = readBvh(t), J = b.joints, put = v => axes.map(([k, s]) => v[k] * s);
  const R = 180 / Math.PI,
    about = (k, d) => {
      const a = d / R,
        c = Math.cos(a),
        s = Math.sin(a),
        [i, j] = [(k + 1) % 3, (k + 2) % 3],
        m = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
      m[k][k] = 1;
      m[i][i] = m[j][j] = c;
      m[i][j] = -s;
      m[j][i] = s;
      return m;
    };
  const mul = (x, y) => x.map((_, i) => [0, 1, 2].map(j => x[i][0] * y[0][j] + x[i][1] * y[1][j] + x[i][2] * y[2][j]));
  const rows = b.rows.map(r => {
    let c = 0;
    const o = [];
    for (const j of J) {
      if (!j.channels.length) continue;
      let m = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], p = null;
      if (j.channels.length === 6) {
        p = put(r.slice(c, c + 3));
        c += 3;
      }
      for (const h of j.channels.slice(-3)) m = mul(m, about('XYZ'.indexOf(h[0]), r[c++]));
      const n = axes.map(([a, s]) => axes.map(([e, z]) => m[a][e] * s * z));
      if (p) o.push(...p);
      o.push(
        Math.atan2(n[1][0], n[0][0]) * R,
        Math.asin(Math.max(-1, Math.min(1, -n[2][0]))) * R,
        Math.atan2(n[2][1], n[2][2]) * R
      );
    }
    return o;
  });
  let i = 0;
  const lines = t.slice(0, t.indexOf('MOTION')).split('\n').map(
    l => l.replace(
      /OFFSET (\S+) (\S+) (\S+)/,
      (_, x, y, z) => `OFFSET ${put([+x, +y, +z]).join(' ')}`
    ).replace(/Zrotation Xrotation Yrotation/, () => {
      i++;
      return 'Zrotation Yrotation Xrotation';
    })
  );
  assert.equal(i, J.filter(j => !j.end).length);
  return `${lines.join('\n')}MOTION\nFrames: ${rows.length}\nFrame Time: ${b.dt}\n${rows.map(r => r.join(' ')).join('\n')}\n`;
}

test(
  'a file with Z up, turns in another order, and one that walks along X',
  () => {
    assert.ok(apart(base, convert(readBvh(turned(text, [[0, 1], [2, -1], [1, 1]])), { rig })) < .02);
    assert.ok(apart(base, convert(readBvh(turned(text, [[2, 1], [1, 1], [0, -1]])), { rig })) < .02);
  }
);

test(
  'a file in metres, or of a much smaller person, gives the same motion',
  () => {
    const b = readBvh(text), s = .01;
    b.joints.forEach(j => { j.offset = j.offset.map(v => v * s); });
    b.rows = b.rows.map(r => r.map((v, i) => i < 3 ? v * s : v));
    assert.ok(apart(base, convert(b, { rig })) < .01);
  }
);

test('30 frames a second and a cut with start and end', () => {
  const b = readBvh(text);
  b.rows = b.rows.filter((_, i) => !(i % 2));
  b.dt *= 2;
  assert.ok(apart(base, convert(b, { rig })) < 1.5, 'half the frames');
  const c = convert(readBvh(text), { rig, start: 1, end: 3 });
  assert.equal(c.clip.frames.length, 121);
});

test('broken files give a message, not a crash', () => {
  assert.throws(() => readBvh('hello'), /not a BVH file/);
  assert.throws(() => readBvh(text.slice(0, text.indexOf('Frame Time'))), /no frames/);
  const lines = text.trim().split('\n');
  lines[lines.length - 3] = '1 2 3';
  assert.throws(() => readBvh(lines.join('\n')), /Frame 359 should hold/);
  lines[lines.length - 3] = lines.at(-1).replace(/^\S+/, 'nan');
  assert.throws(() => readBvh(lines.join('\n')), /Frame 359 should hold/);
  assert.throws(() => convert(readBvh(text), { rig, start: 5.99 }), /Less than three frames/);
});

test('the names of the file are all found', () => {
  const J = matchJoints(readBvh(text).joints), used = Object.values(J).flat().filter(v => v !== undefined);
  assert.equal(new Set(used).size, used.length);
});
