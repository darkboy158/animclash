// Makes every test file by code, and works out the right answers without using the checker.
//
// The answer key: the mannequin is built from round cones on bones. The same cones are moved with the same key poses, and the
// distance between them is calculated directly. This does not use the mesh, the skinning, the glTF reader or the triangle test.
//
//   node test/check/make_samples.mjs out-folder     writes the named samples as .glb files, with answers.json
import { mannequin, poseClip, writeGlb, quat, quatMul, quatTurn, coneDistance, turnedBody, TORCH } from '../../check/example.js';

const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s], sub = (a, b) => add(a, b, -1);

// ---- the answer key
const slerp = (a, b, t) => {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = 1;
  if (d < 0) { d = -d; s = -1; }
  let p = 1 - t, q = t;
  if (d < .99999) { const w = Math.acos(d); p = Math.sin(p * w) / Math.sin(w); q = Math.sin(t * w) / Math.sin(w); }
  const o = a.map((v, i) => p * v + q * s * b[i]), l = Math.hypot(...o);
  return o.map(v => v / l);
};

/** Where all bones are at time t: { q, p } for each bone. `q` is the turn since the rest pose. */
export function poseAt(rig, keys, t) {
  let k = 0;
  while (k < keys.length - 2 && keys[k + 1][0] <= t) k++;
  const [t0, A] = keys[k],
    [t1, B] = keys[Math.min(k + 1, keys.length - 1)],
    u = t1 > t0 ? Math.min(1, Math.max(0, (t - t0) / (t1 - t0))) : 0,
    out = [];
  rig.bones.forEach((b, i) => {
    const own = slerp(quat(A[b.name] || [0, 0, 0]), quat(B[b.name] || [0, 0, 0]), u),
      ma = A[b.name + '.move'] || [0, 0, 0],
      mb = B[b.name + '.move'] || [0, 0, 0],
      move = ma.map((v, c) => v + (mb[c] - v) * u);
    if (b.parent < 0)
      out.push({ q: own, p: add(b.at, move) });
    else {
      const up = out[b.parent];
      out.push({ q: quatMul(up.q, own), p: add(up.p, quatTurn(up.q, add(sub(b.at, rig.bones[b.parent].at), move))) });
    }
  });
  return out;
}

const placed = (rig, pose, c) => {
  const b = pose[c.bone], from = rig.bones[c.bone].at, m = v => add(b.p, quatTurn(b.q, sub(v, from)));
  return { ...c, a: m(c.a), b: m(c.b) };
};

/**
 * How far two round cones overlap (negative: how far apart). It is the depth of the deepest surface point of one inside
 * the other.
 */
export function overlap(A, B, pad = 0) {
  // far apart: a safe lower limit of the distance is enough
  const gap = Math.hypot(
    (A.a[0] + A.b[0] - B.a[0] - B.b[0]) / 2,
    (A.a[1] + A.b[1] - B.a[1] - B.b[1]) / 2,
    (A.a[2] + A.b[2] - B.a[2] - B.b[2]) / 2
  ) - (Math.hypot(...sub(A.a, A.b)) + Math.hypot(...sub(B.a, B.b))) / 2
    - Math.max(A.r, A.s) - Math.max(
      B.r,
      B.s
    ) - pad;
  if (gap > .06) return { d: -gap, at: null };
  const one = (A, B) => {
    let best = -Infinity, at = null;
    for (let i = 0; i <= 24; i++) {
      const u = i / 24, p = A.a.map((v, k) => v + (A.b[k] - v) * u), d = A.r + (A.s - A.r) * u - coneDistance(p, B);
      if (d > best) { best = d; at = p; }
    }
    return { d: best, at };
  },
    x = one(A, B),
    y = one(B, A);
  return x.d > y.d ? { d: x.d + pad, at: x.at } : { d: y.d + pad, at: y.at };
}

// Which parts of the body may never overlap. Neighbours at a joint are left out, and so is the upper half of the upper
// arm and of the thigh.
const half = c => ({ ...c, a: c.a.map((v, k) => v + (c.b[k] - v) * .6), r: c.r + (c.s - c.r) * .6 });

function groups(rig, scene) {
  const loose = scene.meshes.some(m => m.name === 'Jacket') ? (scene.loose ?? .012) : 0,
    name = c => rig.bones[c.bone].name,
    pick = (re, cut) => rig.cones.filter(c => re.test(name(c))).map(c => ({ c, cut })),
    G = {};
  for (const e of ['l', 'r']) {
    G['upperarm_' + e] = pick(new RegExp(`^upperarm_${e}`), true);
    G['arm_' + e] = pick(new RegExp(`^forearm_${e}`));
    G['hand_' + e] = pick(new RegExp(`^(hand|index|middle|ring|pinky|thumb).*_${e}$`));
    G['leg_' + e] = [...pick(new RegExp(`^thigh_${e}`), true), ...pick(new RegExp(`^(shin|foot)_${e}`))];
  }
  G.torso = pick(/^(hips|spine|chest)$/).filter(x => x.c.r > .06 * rig.scale);
  G.head = pick(/^(head|neck)$/);
  G.thighs = pick(/^thigh/);
  const padded = new Set(loose ? ['arm_l', 'arm_r', 'upperarm_l', 'upperarm_r', 'torso'] : []);
  return { G, pad: (a, b) => (padded.has(a) ? loose : 0) + (padded.has(b) ? loose : 0) };
}

const PAIRS = [
  ['upperarm_l', 'torso'],
  ['upperarm_r', 'torso'],
  ['arm_l', 'upperarm_r'],
  ['arm_r', 'upperarm_l'],
  ['hand_l', 'upperarm_r'],
  ['hand_r', 'upperarm_l'],
  ['arm_l', 'torso'],
  ['arm_r', 'torso'],
  ['hand_l', 'torso'],
  ['hand_r', 'torso'],
  ['arm_l', 'arm_r'],
  ['hand_l', 'arm_r'],
  ['hand_r', 'arm_l'],
  ['hand_l', 'hand_r'],
  ['hand_l', 'head'],
  ['hand_r', 'head'],
  ['arm_l', 'head'],
  ['arm_r', 'head'],
  ['hand_l', 'thighs'],
  ['hand_r', 'thighs'],
  ['arm_l', 'thighs'],
  ['arm_r', 'thighs'],
  ['leg_l', 'leg_r'],
  ['hand_l', 'leg_l'],
  ['hand_l', 'leg_r'],
  ['hand_r', 'leg_l'],
  ['hand_r', 'leg_r'],
  ['leg_l', 'torso'],
  ['leg_r', 'torso']
];

/** Overlap of every pair of body parts at one moment. */
export function truthAt(scene, keys, t) {
  const { rig } = scene, { G, pad } = scene.groups ||= groups(rig, scene), pose = poseAt(rig, keys, t), moved = {};
  for (const k in G) moved[k] = G[k].map(({ c, cut }) => { const m = placed(rig, pose, c); return cut ? half(m) : m; });
  if (scene.props.length && scene.torchInHand !== false) {
    const w = scene.rig.bones.findIndex(b => b.name === 'hand_r'),
      p = scene.props[0],
      m = z => add(pose[w].p, quatTurn(pose[w].q, sub(add(p.at, [0, 0, z * rig.scale]), rig.bones[w].at)));
    moved.torch = [{ a: m(-.04), b: m(.08), r: .017 * rig.scale, s: .026 * rig.scale }];
  }
  return [
    ...PAIRS,
    ...(moved.torch
      ? [
        ['torch', 'upperarm_l'],
        ['torch', 'torso'],
        ['torch', 'arm_l'],
        ['torch', 'hand_l'],
        ['torch', 'head'],
        ['torch', 'thighs'],
        ['torch', 'leg_l'],
        ['torch', 'leg_r'],
        ['torch', 'arm_r']
      ]
      : [])
  ].map(([a, b]) => {
    let best = { d: -Infinity };
    for (const x of moved[a]) for (const y of moved[b]) { const o = overlap(x, y, pad(a, b)); if (o.d > best.d) best = o; }
    return { a, b, ...best };
  });
}

/** Goes through a clip and lists when each pair overlaps. `clear`: the smallest distance of all pairs that never overlap. */
export function truth(scene, keys, rate = 240) {
  const end = keys[keys.length - 1][0], found = {};
  let clear = Infinity;
  const n = Math.ceil(end * rate);
  for (let i = 0; i <= n; i++) {
    const t = Math.min(end, i / rate);
    for (const o of truthAt(scene, keys, t)) {
      const key = `${o.a} ${o.b}`, f = found[key] ||= { a: o.a, b: o.b, worst: -Infinity, spans: [] };
      if (o.d > f.worst) { f.worst = o.d; f.at = o.at; f.time = t; }
      if (o.d > 0) {
        const last = f.spans[f.spans.length - 1];
        if (last && t - last[1] < 1.5 / rate) last[1] = t; else f.spans.push([t, t]);
      }
    }
  }
  const all = Object.values(found);
  for (const f of all) if (!f.spans.length) clear = Math.min(clear, -f.worst);
  return { clashes: all.filter(f => f.spans.length), clear };
}

// ---- named samples: one fault each, with its time, place and depth
export const LOW = { bodyCell: .02, handCell: .0055 };
const cache = new Map();
export const figure = (o = {}) => {
  const key = JSON.stringify(o);
  if (!cache.has(key)) cache.set(key, mannequin({ ...LOW, ...o }));
  const s = cache.get(key);
  return { ...s, loose: o.loose ?? .012 };
};

export function ball(name, at, radius, parent) {
  const ring = [];
  for (let i = 1; i < 10; i++) { const a = i / 10 * Math.PI; ring.push([-Math.cos(a) * radius, Math.sin(a) * radius]); }
  ring.unshift([-radius * .9999, radius * .01]);
  ring.push([radius * .9999, radius * .01]);
  return { name, material: 'Torch', ...turnedBody(ring, 1, 16), parent, at };
}

export const curl = (e, angle) => { // all fingers of one hand, bent towards the palm
  const out = {}, axis = [0, 0, e === 'l' ? -1 : 1];
  for (const f of ['index', 'middle', 'ring', 'pinky']) {
    out[`${f}_1_${e}`] = axis.map(v => v * angle);
    out[`${f}_2_${e}`] = axis.map(v => v * angle);
  }
  return out;
};
/** The torch as a loose prop that is not in the hand, or a ball: moved by its own keys. */
const withProp = (scene, prop) => ({ ...scene, props: [prop], torchInHand: false });

/**
 * Each sample: the figure, the key poses, and the planted faults with the names to expect, the time span in seconds and
 * the depth in metres (worked out by hand here, or by truth() above). `faults: []` means that nothing may be reported.
 */
export const SAMPLES = {
  'still': () => ({
    scene: figure(),
    keys: [[0, {}], [1, { spine: [4, 0, 0], head: [0, 20, 0], upperarm_l: [0, 0, 8] }], [2, {}]],
    faults: []
  }),
  'elbow bend 90': () => ({
    scene: figure(),
    keys: [[0, {}], [.5, { forearm_l: [0, -90, 0], forearm_r: [0, 90, 0] }], [1, {}]],
    faults: []
  }),
  'elbow bend 125': () => ({
    scene: figure(),
    keys: [[0, {}], [.5, { forearm_l: [0, -125, 0], forearm_r: [0, 125, 0] }], [1, {}]],
    faults: []
  }),
  'squat': () => ({
    scene: figure(),
    keys: [
      [0, {}],
      [
        .6,
        {
          'hips.move': [0, -.36, -.1],
          hips: [18, 0, 0],
          thigh_l: [-100, 0, 8],
          thigh_r: [-100, 0, -8],
          shin_l: [112, 0, 0],
          shin_r: [112, 0, 0],
          foot_l: [-28, 0, 0],
          foot_r: [-28, 0, 0],
          upperarm_l: [0, -70, 0],
          upperarm_r: [0, 70, 0]
        }
      ],
      [1.2, {}]
    ],
    faults: []
  }),
  'fist': () => ({
    scene: figure({ torch: false }),
    keys: [[0, {}], [.4, { ...curl('l', 75), ...curl('r', 75) }], [.8, {}]],
    faults: []
  }),
  'arm through torso': () => ({
    scene: figure({ torch: false }),
    keys: [
      [0, {}],
      [.4, { upperarm_r: [0, 40, 20] }],
      [.8, { upperarm_r: [0, 48, 20], forearm_r: [0, 136, 0] }],
      [1.2, { upperarm_r: [0, 40, 20] }],
      [1.6, {}]
    ],
    faults: 'truth'
  }),
  'finger through prop': () => ({
    scene: figure(),
    keys: [[0, {}], [.3, {}], [.5, { index_1_r: [0, 0, 80] }], [.7, {}], [1, {}]],
    faults: [{ a: /index/, b: /Torch/, from: .3, to: .7, at: .5 }]
  }),
  // the front of the jacket moves back by 30 mm; it starts 12 mm in front of the skin, so it ends 18 mm deep, and it
  // touches the skin after 40 % of the way
  'cloth through body': () => ({
    scene: figure(),
    keys: [[0, {}], [.4, {}], [.6, { 'jacket_front.move': [0, 0, -.03] }], [.8, {}], [1.1, {}]],
    faults: [{ a: /Jacket|jacket/, b: /Body|spine|chest|hips/, from: .48, to: .72, at: .6, depth: .018 }]
  }),
  // a ball of 10 mm flies through the belly; it needs less than 1/60 s, and no moment of a 60-per-second test falls
  // into that time
  'short clash': () => {
    const k = 30 / 60 + 1 / 120, y = 1.1, d = .13;
    return {
      scene: withProp(figure({ jacket: false }), ball('Ball', [0, y, .5], .01)),
      keys: [
        [0, {}],
        [k - .006, { 'Ball.move': [.3, 0, -.25] }],
        [k, { 'Ball.move': [0, 0, -.5 + .106 + .005] }],
        [k + .006, { 'Ball.move': [-.3, 0, -.25] }],
        [1, {}]
      ],
      faults: [{ a: /Ball/, b: /spine/, from: k - .003, to: k + .003, at: k, depth: .005 }],
      onlyFast: true
    };
  },
  // the ball jumps from the front of the figure to the middle of the belly and back; it never crosses the skin in any
  // tested moment
  'completely inside': () => ({
    scene: withProp(figure({ jacket: false }), ball('Ball', [0, 1.1, .5], .01)),
    keys: [[0, {}], [.4, { 'Ball.move': [0, 0, -.5] }], [.8, {}], [1.2, {}]],
    interpolation: 'STEP',
    faults: [{ a: /Ball/, b: /spine|hips|chest/, from: .4, to: .8, at: .6, depth: .1, kind: 'inside' }]
  }),
  // the same ball, but shrunk to nothing while it is inside: the usual way to hide a prop
  'hidden prop': () => ({
    scene: withProp(figure({ jacket: false }), ball('Ball', [0, 1.1, .5], .01)),
    keys: [[0, {}], [.4, { 'Ball.move': [0, 0, -.5], 'Ball.size': 0 }], [.8, { 'Ball.size': 1 }], [1.2, { 'Ball.size': 1 }]],
    interpolation: 'STEP',
    faults: []
  }),
  // a belt that cuts into the body in every pose, also in the rest pose
  'rest overlap': () => {
    const s = figure({ jacket: false }), ring = turnedBody([[-.02, .165], [.02, .165]], 1, 40);
    return {
      scene: withProp(s, { name: 'Belt', material: 'Torch', ...ring, parent: 'hips', at: [0, .97, 0] }),
      keys: [[0, {}], [.5, { hips: [0, 25, 0], spine: [10, 0, 0], upperarm_l: [0, -30, 0] }], [1, {}]],
      faults: [],
      always: [{ a: /Belt|hips/, b: /Body|Belt/ }]
    };
  },
};

export function build(name) {
  const s = SAMPLES[name](), clip = poseClip(name, s.scene, s.keys, s.interpolation);
  return { ...s, name, glb: writeGlb(s.scene, [clip]) };
}

// ---- random cases, for measuring how often the checker is right
export function random(seed) {
  let a = seed * 2654435761 >>> 0;
  return (lo = 0, hi = 1) => {
    a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return lo + (hi - lo) * ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

export const KINDS =
  ['clean: moves', 'clean: strong bends', 'body through body', 'prop through body', 'cloth through body', 'finger through prop', 'shorter than 1/60 s', 'completely inside'];
const OVER = .005, CLEAR = .01; // a planted overlap is at least 5 mm deep; everything else stays at least 10 mm apart

/**
 * One random case. Figure, pose and timing all depend on the seed. Returns null when no pose was found (then the next
 * seed is used).
 */
export function makeCase(seed, kind) {
  const r = random(seed),
    int = n => Math.floor(r(0, n)),
    scale = r(.6, 1.3),
    jacket = kind === 'cloth through body' || (!/finger|inside/.test(kind) && r() < .55),
    torch = /finger|prop through/.test(kind) || (!/inside|shorter/.test(kind) && r() < .4),
    loose = r(.009, .018);
  const scene = {
    ...mannequin({
      scale,
      down: r(0, 50),
      build: r(.88, 1.12),
      bodyCell: r(.017, .024),
      handCell: r(.005, .006),
      jacket,
      torch,
      loose
    }),
    loose: loose * scale
  };
  if (r() < .5)
    for (const b of scene.rig.bones)
      b.turn = quat([r(-180, 180), r(-90, 90), r(-90, 90)]); // bones whose own axes point anywhere, as in most real files
  const { rig } = scene,
    arm = (e, s = e === 'l'
      ? -1
      : 1) => ({
        [`upperarm_${e}`]: [r(-20, 20), s * r(-25, 105), s * r(-40, 45)],
        [`forearm_${e}`]: [0, s * r(0, 130), s * r(-15, 15)]
      }),
    leg = (e, s = e === 'l'
      ? 1
      : -1) => ({
        [`thigh_${e}`]: [r(-95, 25), r(-15, 15), s * r(-22, 30)],
        [`shin_${e}`]: [r(0, 118), 0, 0]
      });
  const calm = () => ({
    spine: [r(-8, 14), r(-14, 14), r(-6, 6)],
    chest: [r(-6, 8), r(-10, 10), r(-5, 5)],
    head: [r(-15, 15), r(-30, 30), r(-8, 8)]
  }),
    some = p => r() < p,
    step = () => r(.35, .7),
    rest = {};
  const fists = () => ({ ...curl('l', r(0, 75)), ...(torch ? {} : curl('r', r(0, 75))) });
  const judge = (keys, rate) => {
    const t = truth(scene, keys, rate),
      planted = t.clashes.filter(c => c.worst > OVER),
      grey = t.clashes.length - planted.length;
    return { planted, ok: !grey && t.clear > CLEAR };
  };
  if (kind.startsWith('clean')) {
    for (let go = 0; go < 60; go++) {
      const n = 2 + int(2), keys = [[0, rest]];
      for (let i = 0; i < n; i++)
        keys.push([
          keys[keys.length - 1][0] + step(),
          kind === 'clean: moves'
            ? {
              ...calm(),
              ...(some(.8) && arm('l')),
              ...(some(.8) && arm('r')),
              ...(some(.5) && leg('l')),
              ...(some(.5) && leg('r')),
              ...fists()
            }
            : {
              ...calm(),
              forearm_l: [0, -r(80, 132), 0],
              forearm_r: [0, r(80, 132), 0],
              shin_l: [r(60, 125), 0, 0],
              shin_r: [r(60, 125), 0, 0],
              thigh_l: [-r(20, 100), 0, r(2, 14)],
              thigh_r: [-r(20, 100), 0, -r(2, 14)],
              ...fists()
            }
        ]);
      const j = judge(keys, 60);
      if (j.ok && !j.planted.length && judge(keys, 480).ok) return done(keys, []);
    }
    return null;
  }
  if (kind === 'cloth through body') {
    const depth = r(.006, .025) * scale,
      t0 = step(),
      h = r(.08, .3),
      keys = [
        [0, rest],
        [t0, rest],
        [t0 + h, { 'jacket_front.move': [0, 0, -(depth + scene.loose)] }],
        [t0 + 2 * h, rest],
        [t0 + 2 * h + .3, rest]
      ],
      u = scene.loose / (depth + scene.loose);
    return done(
      keys,
      [{
        a: 'jacket',
        b: 'torso',
        worst: depth,
        time: t0 + h,
        spans: [[t0 + h * u, t0 + 2 * h - h * u]],
        at: scene.rig.bones.find(b => b.name === 'jacket_front').at
      }]
    );
  }
  if (kind === 'finger through prop') {
    const f = ['index', 'middle', 'ring'][int(3)],
      w = rig.bones.findIndex(b => b.name === 'hand_r'),
      torchCone = {
        r: .016 * scale,
        s: .016 * scale,
        a: add(scene.props[0].at, [0, 0, -.034 * scale]),
        b: add(scene.props[0].at, [0, 0, .034 * scale])
      },
      deep = a => {
        const pose = poseAt(rig, [[0, { [`${f}_1_r`]: [0, 0, a] }]], 0);
        let best = { d: -Infinity };
        for (const c of rig.cones)
          if (rig.bones[c.bone].name.startsWith(f) && rig.bones[c.bone].name.endsWith('_r')) {
            const o = overlap(placed(rig, pose, c), torchCone);
            if (o.d > best.d) best = o;
          }
        return best;
      };
    if (deep(0).d > -.004 * scale) return null;
    const a = r(72, 98), top = deep(a);
    if (top.d < .004 * scale) return null;
    const t0 = step(), h = r(.1, .35);
    let from = a, to = 0;
    for (let i = 0; i <= 400; i++) {
      const x = a * i / 400;
      if (deep(x).d > 0) { from = Math.min(from, x); to = Math.max(to, x); }
    }
    const others = rig.cones.filter(c =>
      rig.bones[c.bone].name.endsWith('_r')
      && /index|middle|ring|pinky|thumb/.test(rig.bones[c.bone].name)
      && !rig.bones[c.bone].name.startsWith(f)),
      still = poseAt(rig, [[0, {}]], 0);
    if (others.some(c => overlap(placed(rig, still, c), torchCone).d > -.002 * scale)) return null;
    let worst = -1, time = 0;
    for (let i = 0; i <= 100; i++) { const d = deep(a * i / 100).d; if (d > worst) { worst = d; time = t0 + h * i / 100; } }
    return done(
      [[0, rest], [t0, rest], [t0 + h, { [`${f}_1_r`]: [0, 0, a] }], [t0 + 2 * h, rest], [t0 + 2 * h + .3, rest]],
      [{ a: 'finger', b: 'torch', worst, time, spans: [[t0 + h * from / a, t0 + h + h * (a - from) / a]], at: top.at }]
    );
  }
  if (kind === 'completely inside') {
    const radius = r(.006, .02) * scale,
      head = some(.4),
      centre = head ? [0, 1.65 * scale, .012 * scale] : [r(-.03, .03) * scale, r(1.15, 1.32) * scale, 0],
      start = [r(-.2, .2), r(.9, 1.5) * scale, .6 * scale],
      t0 = step(),
      t1 = t0 + r(.02, .5),
      prop = ball('Ball', start, radius),
      move = sub(centre, start);
    const s = withProp(scene, prop),
      host = scene.rig.cones.filter(c => (head ? /head/ : /chest|spine/).test(rig.bones[c.bone].name)),
      depth = Math.max(...host.map(c => -coneDistance(centre, c))) + radius;
    return {
      ...done(
        [[0, rest], [t0, { 'Ball.move': move }], [t1, rest], [t1 + .3, rest]],
        [{ a: 'ball', b: head ? 'head' : 'torso', worst: depth, time: (t0 + t1) / 2, spans: [[t0, t1]], at: centre }],
        s,
        'STEP'
      )
    };
  }
  // the rest: look for a pose in which the wanted parts overlap, and nothing else
  const target = kind === 'prop through body' ? c => c.a === 'torch' : c => c.a !== 'torch' && !c.a.startsWith('upperarm');
  for (let go = 0; go < 900; go++) {
    const pose = {
      ...calm(),
      ...(some(.8) && arm('r')),
      ...(some(.8) && arm('l')),
      ...(some(.35) && leg('l')),
      ...(some(.35) && leg('r'))
    },
      now = truthAt(scene, [[0, pose]], 0),
      hit = now.filter(o => o.d > OVER);
    if (!hit.length
      || !hit.some(target)
      || hit.some(o => o.d > .06 * scale)
      || (kind.startsWith('shorter') && !hit.every(target))
      || now.some(o => o.d > -CLEAR && o.d <= OVER))
      continue;
    const near = Object.fromEntries(Object.entries(pose).map(([k, v]) => [k, v.map(x => x * .72)]));
    const t0 = step(), h = r(.1, .3);
    let keys = [[0, rest], [t0, near], [t0 + h, pose], [t0 + 2 * h, near], [t0 + 2 * h + step(), rest]];
    if (kind === 'shorter than 1/60 s') { // speed up the strike until the overlap lasts 5 to 14 ms
      const probe = judge([[0, near], [.5, pose], [1, near]], 480);
      if (probe.planted.length < 1 || !probe.ok) continue;
      const long = Math.max(...probe.planted.flatMap(c => c.spans.map(s => s[1] - s[0]))),
        want = r(.005, .014),
        k = want / long * .5;
      if (!(long > 0)) continue;
      const T = t0 + r(0, 1 / 60);
      keys = [[0, rest], [T - k, near], [T, pose], [T + k, near], [T + k + .4, rest]];
      const j = judge(keys, 4000);
      if (!j.planted.length || !j.ok || j.planted.some(c => c.spans.length > 1)) continue;
      const from = Math.min(...j.planted.map(c => c.spans[0][0])), to = Math.max(...j.planted.map(c => c.spans[0][1]));
      if (to - from < 1 / 220 || to - from > 1 / 62) continue;
      return done(keys, j.planted);
    }
    const j = judge(keys, 120);
    if (!j.ok || !j.planted.some(target)) continue;
    const fine = judge(keys, 480);
    if (fine.ok && fine.planted.some(target) && fine.planted.every(c => c.spans.length === 1)) return done(keys, fine.planted);
  }
  return null;
  function done(keys, planted, s = scene, interpolation) {
    return { seed, kind, scene: s, keys, planted, glb: writeGlb(s, [poseClip('case', s, keys, interpolation)]) };
  }
}

/** Does a reported side belong to a body part of the answer key? */
export function belongs(side, group) {
  const names = side.bones.join(' '), [what, e] = group.split('_');
  if (/^(Torch|Ball)$/.test(side.part)) return group === side.part.toLowerCase();
  const re = {
    arm: `(upperarm|forearm)_${e}`,
    upperarm: `(upperarm|forearm)_${e}`,
    hand: `(hand|index_.|middle_.|ring_.|pinky_.|thumb_.)_${e}`,
    leg: `(thigh|shin|foot)_${e}`,
    torso: 'hips|spine|chest|jacket_front',
    head: 'head|neck',
    thighs: 'thigh',
    jacket: 'jacket_front|hips|spine|chest',
    finger: '(index|middle|ring)_._r'
  }[what];
  return !!re && new RegExp(re).test(names);
}

if (process.argv[1]?.endsWith('make_samples.mjs')) {
  const { mkdirSync, writeFileSync } = await import('node:fs'), { join } = await import('node:path'), folder = process.argv[2];
  if (!folder) { console.log('Usage: node test/check/make_samples.mjs out-folder'); process.exit(2); }
  mkdirSync(folder, { recursive: true });
  const answers = {};
  for (const name of Object.keys(SAMPLES)) {
    const s = build(name), file = name.replace(/ /g, '-') + '.glb';
    writeFileSync(join(folder, file), s.glb);
    answers[file] = (s.faults === 'truth'
      ? truth(s.scene, s.keys).clashes.map(c => ({
        a: c.a,
        b: c.b,
        from: c.spans[0][0],
        to: c.spans[0][1],
        worst: c.time,
        depthCm: c.worst * 100
      }))
      : s.faults.map(f => ({ ...f, a: f.a.source, b: f.b.source, depth: undefined, depthCm: f.depth && f.depth * 100 })));
    console.log(file);
  }
  writeFileSync(join(folder, 'answers.json'), JSON.stringify(answers, null, 1));
}
