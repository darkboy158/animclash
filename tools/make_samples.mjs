// Writes the sample moves in moves/. It also shows how to make a move in code: put the thing where you want it, and
// the hand follows from its hold.
// node tools/make_samples.mjs [name,name]
// View space: X ahead of the eyes, Y right, Z up, centimetres and degrees. Every key: { t, p, e or q, space }.
import fs from 'fs';
import path from 'path';
import { loadRig, loadLib, saveLib, ROOT } from '../engine/node.js';
import { pretty } from '../engine/pretty.js';
import { Q, T, v3 } from '../engine/math.js';
import { HandMesh } from '../engine/handmesh.js';
import { palmTo } from './holds.mjs';
const { rig, A } = loadRig(), lib = loadLib(), only = process.argv[2]?.split(',');
// facts about the props that are not part of a hold: where the shot leaves, the middle they turn about, where a full
// magazine sits in the pistol
Object.assign(lib.muzzle, { pistol: [16.6, 0, 6.95] });
Object.assign(lib.center, { pistol: [5, 0, 2.5], mag: [0, 0, 0], case: [0, 0, 0], light: [0, 0, 0], phone: [0, 0, 0] });
lib.hold.mag.seat = { p: [-.225, 0, -.275], q: [.770279, 0, .637707, 0] };
saveLib(lib);
const r4 = v => v.map(x => +x.toFixed(4)),
  hold = (kind, s) => {
    const h = lib.hold[kind][s];
    return { p: h.p, q: h.q || Q.euler(...h.e) };
  };
// the hand that puts this thing there
const key = (t, X, o = {}) => ({ t, p: r4(X.p), q: r4(X.q), ...o }),
  at = (kind, s, t, p, e, o) => key(
    t,
    T.mul({ p, q: Array.isArray(e) && e.length === 4 ? e : Q.euler(...e) }, T.inv(hold(kind, s))),
    o
  );
// an idle hand below the picture
const low = (s, t = 0, o = {}) => ({
  t,
  p: [24, s === 'r' ? 15 : -15, -34],
  e: [30, s === 'r' ? -8 : 8, s === 'r' ? -34 : 34],
  ...o
});
const SUP = lib.hold.pistol.support,
  both = t => ({ t, space: 'gunR', pin: true, p: SUP.p, q: SUP.q, ease: 'stop', both: .85 }),
  supOff = (t, d, o = {}) => ({ t, space: 'gunR', p: r4(v3.add(SUP.p, d)), q: SUP.q, ease: 'through', ...o });
// the sights in front of the right eye
const AIM = [44, 1.2, -9.4], sight = (t, d = [0, 0, 0], e = [0, 0, 0]) => at('pistol', 'r', t, v3.add(AIM, d), e, { on: 1 });
const opened = [...lib.fingers.open.slice(0, 16), ...lib.fingers.pistol_support.slice(16)];
const M = {};

M.idle = {
  name: 'Idle, empty hands',
  loop: true,
  length: 4,
  seed: 11,
  props: {},
  tracks: {
    handR: [{ t: 0, p: [31, 13, -23], e: [20, -7, -32] }, { t: 1.9, p: [31.6, 12.6, -22.2], e: [22, -8, -30] }],
    handL: [{ t: 0, p: [30.5, -13.4, -23.6], e: [19, 8, 34] }, { t: 2.2, p: [31.2, -13, -22.6], e: [21, 7, 31] }],
    aim: [{ t: 0, e: [0, 0, 0] }, { t: 1.4, e: [-.6, 1.6, 0] }, { t: 2.9, e: [.4, -1.4, 0] }],
    fingersR: [{ t: 0, pose: 'relaxed' }, { t: 2.4, pose: 'relaxed', mix: ['fist', .16] }],
    fingersL: [{ t: 0, pose: 'relaxed', mix: ['fist', .1] }, { t: 1.6, pose: 'relaxed' }]
  }
};

M.flashlight = {
  name: 'Search with a flashlight',
  length: 5,
  seed: 21,
  props: { R: { kind: 'light', hand: 'r' } },
  tracks: {
    handR: [
      at('light', 'r', 0, [18, 19, -38], [34, -8, 0]),
      at('light', 'r', .55, [33, 11, -13], [3, -4, 0], { ease: 'hit' }),
      at('light', 'r', 1.5, [33, 9, -12.6], [1, -13, -3]),
      at('light', 'r', 2.7, [33, 13, -12.4], [4, 10, 4]),
      at('light', 'r', 3.7, [34, 11, -13], [0, -3, 0]),
      at('light', 'r', 5, [33, 11, -13.4], [2, -4, 0])
    ],
    handL: [low('l'), { t: 1.5, p: [27, -14, -27], e: [24, 10, 38] }, low('l', 3), low('l', 5)],
    aim: [
      { t: 0, e: [-4, 0, 0] }, { t: .6, e: [0, -3, 0] }, { t: 1.6, e: [2, -20, -1] }, { t: 2.8, e: [1, 17, 1] },
      { t: 3.8, e: [0, 2, 0] }, { t: 5, e: [0, 0, 0] }
    ],
    chest: [{ t: 0, e: [0, 0, 0] }, { t: 1.6, e: [0, -4, 0] }, { t: 2.8, e: [0, 4, 0] }, { t: 5, e: [0, 0, 0] }],
    fingersR: [{ t: 0, pose: 'light_hold' }],
    fingersL: [{ t: 0, pose: 'relaxed' }]
  },
  events: []
};

{
  // the free hand's first finger stops a hair above the screen
  const H = new HandMesh(rig, A, 'l'), point = [4, 0, 14, 8, 52, 0, 58, 32, 56, 0, 60, 34, 56, 0, 58, 32, 18, 20, 0, 22, 24];
  H.set(point);
  let tip = null, far = -1e9;
  for (let v = 0; v < H.part.length; v++)
    if (H.part[v] === 1 && H.V[v * 3] > far) {
      far = H.V[v * 3];
      tip = [H.V[v * 3], H.V[v * 3 + 1], H.V[v * 3 + 2]];
    }
  const PH = { p: [35, 4.5, -10.5], q: Q.euler(17, -174, 0) },
    tap = (t, y, z, gap, o) => {
      const q = Q.basis(
          ...(() => {
            const X = v3.norm([.80, .46, .38]), n = v3.norm([.35, .25, -.9]), Y = v3.norm(v3.mad(n, X, -v3.dot(n, X)));
            return [X, Y, v3.cross(X, Y)];
          })()
        ),
        g = T.pt(PH, [.44 + gap, y, z]);
      return key(t, { p: v3.sub(g, Q.rot(q, tip)), q }, o);
    };
  M.phone = {
    name: 'Check the phone',
    length: 4.6,
    seed: 31,
    props: { R: { kind: 'phone', hand: 'r' } },
    tracks: {
      handR: [
        at('phone', 'r', 0, [20, 15, -42], [55, -165, 12]),
        at('phone', 'r', .7, PH.p, PH.q),
        at('phone', 'r', 3.7, v3.add(PH.p, [.4, 0, .3]), PH.q),
        at('phone', 'r', 4.6, [20, 15, -42], [55, -165, 12])
      ],
      handL: [
        low('l'), low('l', .5), tap(1.2, 1.5, 2.4, 2.4), tap(1.36, 1.5, 2.4, .35, { ease: 'hit' }), tap(1.56, 1.4, 1.8, 2.2),
        tap(1.9, .2, -.8, 2.0), tap(2.04, .2, -.8, .35, { ease: 'hit' }), tap(2.24, .3, -.4, 2.2), tap(2.6, 1.0, -2.6, .9),
        tap(3.0, 1.0, 1.6, .9), tap(3.2, 1.2, 2.2, 3), low('l', 3.8), low('l', 4.6)
      ],
      aim: [{ t: 0, e: [0, 0, 0] }, { t: .8, e: [-7, 2, 0] }, { t: 3.6, e: [-7, 2, 0] }, { t: 4.6, e: [0, 0, 0] }],
      fingersR: [{ t: 0, pose: 'phone_hold' }],
      fingersL: [
        { t: 0, pose: 'relaxed' },
        { t: .5, pose: 'relaxed' },
        { t: 1.1, pose: point.map(v => +v.toFixed(1)) },
        { t: 3.2, pose: point.map(v => +v.toFixed(1)) },
        { t: 3.7, pose: 'relaxed' }
      ]
    },
    events: [{ t: 1.36, type: 'bump', hand: 'l', power: .12 }, { t: 2.04, type: 'bump', hand: 'l', power: .12 }]
  };
}

const HIP = { space: 'chest', p: [1, 23, -27], e: [-64, 0, -16] };
M.draw = {
  name: 'Draw and aim',
  length: 2.2,
  seed: 41,
  props: { R: { kind: 'pistol', hand: 'r', slide: true } },
  tracks: {
    handR: [
      { t: 0, ...HIP },
      { t: .12, ...HIP },
      at('pistol', 'r', .42, [27, 10, -24], [16, -6, 8], { ease: 'through' }),
      at('pistol', 'r', .62, [34, 4, -14], [5, -2, 3], { ease: 'through' }),
      { ...sight(.92), ease: 'hit' },
      sight(1.5, [-.3, 0, -.2]),
      sight(2.2)
    ],
    handL: [
      low('l'),
      { t: .4, p: [22, -9, -27], e: [30, 14, 30], ease: 'through' },
      supOff(.62, [-1.5, -7, -4]),
      supOff(.74, [0, -2, -1.4], { pin: true }),
      both(.84),
      both(2.2)
    ],
    aim: [{ t: 0, e: [0, 0, 0] }, { t: .3, e: [-3, 3, 1] }, { t: .9, e: [0, 0, 0] }, { t: 2.2, e: [0, 0, 0] }],
    chest: [{ t: 0, e: [0, 0, 0] }, { t: .3, e: [0, 7, 0] }, { t: .9, e: [3, 0, 0] }, { t: 2.2, e: [2, 0, 0] }],
    fingersR: [{ t: 0, pose: 'pistol_ready' }, { t: .85, pose: 'pistol_ready' }, { t: 1.2, pose: 'pistol_fire' }],
    fingersL: [
      { t: 0, pose: 'relaxed' },
      { t: .35, pose: 'open' },
      { t: .7, pose: r4(opened), tight: true },
      { t: .84, pose: 'pistol_support', tight: true }
    ]
  },
  events: []
};

const shell = (id, t) => ({
    [id]: {
      kind: 'case',
      of: 'R',
      keys: [
        { t: 0, at: 'R', p: [5.5, 2.5, 7.7], e: [0, 0, 0], hide: true, hold: true },
        { t: +(t + .03).toFixed(3), at: 'drop', v: [-60, 150, 170], w: [6, 22, 9] }
      ]
    }
  }),
  SHOTS = [.6, 1.05, 1.5];
M.three_shots = {
  name: 'Three shots, two hands',
  length: 2.8,
  seed: 51,
  props: {
    R: { kind: 'pistol', hand: 'r', slide: true }, ...shell('C1', SHOTS[0]), ...shell('C2', SHOTS[1]), ...shell('C3', SHOTS[2])
  },
  tracks: {
    handR: [sight(0), sight(1.4, [-.3, .1, -.2]), sight(2.8)],
    handL: [both(0), both(2.8)],
    chest: [{ t: 0, e: [2, 0, 0] }, { t: 1.4, e: [2.6, -1, 0] }, { t: 2.8, e: [2, 0, 0] }],
    fingersR: [{ t: 0, pose: 'pistol_fire' }],
    fingersL: [{ t: 0, pose: 'pistol_support', tight: true }]
  },
  events: SHOTS.map(t => ({ t, type: 'fire', hand: 'r' }))
};

{
  // the magazine goes in with the hand, the palm pushes it home
  const seat = lib.hold.mag.seat,
    ax = Q.rot(seat.q, [1, 0, 0]),
    out = d => ({ p: v3.mad(seat.p, ax, -d), q: seat.q }),
    hl = T.inv(hold('mag', 'l')),
    withMag = (t, d, o) => key(t, T.mul(out(d), hl), { space: 'gunR', pin: true, ...o }),
    D = 8.2;
  const palm = (t, d, gap, o) => {
      const b = T.pt(out(d), [-5.76, 0, 0]), x = palmTo('l', [.86, .5, -.16], ax, v3.mad(b, ax, -gap));
      return key(t, { p: x.slice(0, 3), q: Q.euler(...x.slice(3)) }, { space: 'gunR', pin: true, ...o });
    },
    S = { p: r4(seat.p), q: r4(seat.q) },
    IN = { p: r4(out(D).p), q: r4(seat.q) };
  const PUSH = palm(0, D, .06),
    work = (t, d = [0, 0, 0], e = [0, 0, 0], o) =>
      at('pistol', 'r', t, v3.add([37, 5, -2.5], d), v3.add([20, -14, 26], e), { on: 1, ...o });
  M.reload = {
    name: 'Reload',
    length: 3,
    seed: 61,
    props: {
      R: { kind: 'pistol', hand: 'r', slide: true, lock: [[0, 1.95]] },
      O: {
        kind: 'mag',
        of: 'R',
        part: true,
        keys: [
          { t: 0, at: 'R', ...S, hold: true },
          { t: .16, at: 'R', ...S, ease: 'in' },
          { t: .3, at: 'R', p: r4(out(12.6).p), q: r4(seat.q), hold: true },
          { t: .302, at: 'drop', v: [-140, 0, 0], w: [0, .6, 0], inh: .2 }
        ]
      },
      N: {
        kind: 'mag',
        of: 'R',
        part: true,
        keys: [
          { t: 0, at: 'l', hide: true, hold: true },
          { t: .62, at: 'l', hold: true },
          { t: 1.3, at: 'R', ...IN, hold: true },
          {
            t: 1.6,
            at: 'handL',
            ...(X => ({ p: r4(X.p), q: r4(X.q) }))(T.mul(T.inv({ p: PUSH.p, q: PUSH.q }), out(D))),
            hold: true
          },
          { t: 1.7, at: 'R', ...S }
        ]
      }
    },
    tracks: {
      handR: [
        sight(0),
        work(.3, [0, 0, 0], [0, 0, 0], { ease: 'hit' }),
        work(.9, [-.6, .4, .4], [2, 1, 2]),
        work(1.3),
        work(1.7, [0, 0, .8], [2, 0, 0], { ease: 'hit' }),
        work(1.95),
        { ...sight(2.45), ease: 'hit' },
        sight(3)
      ],
      handL: [
        both(0),
        both(.03),
        supOff(.1, [0, -2.4, -1.6], { pin: true }),
        { t: .34, p: [21, -14, -34], e: [34, 10, 30], ease: 'through' },
        { t: .62, p: [12, -15, -50], e: [-10, 14, -20] },
        withMag(1.02, 17, { ease: 'through' }),
        withMag(1.14, 11.6),
        withMag(1.3, D, { ease: 'stop' }),
        withMag(1.34, D, { ease: 'stop' }),
        palm(1.48, D, 4.5, { ease: 'through' }),
        palm(1.6, D, .06, { ease: 'stop' }),
        palm(1.7, 0, .06, { ease: 'stop' }),
        palm(1.76, 0, .06, { ease: 'stop' }),
        palm(1.88, 0, 4.5, { ease: 'through' }),
        supOff(2.1, [-1, -8, -4]),
        supOff(2.22, [0, -2.2, -1.4], { pin: true }),
        both(2.34),
        both(3)
      ],
      aim: [
        { t: 0, e: [0, 0, 0] }, { t: .3, e: [-3, 2, -1] }, { t: 1.3, e: [-4, 2, 1] }, { t: 1.7, e: [-2, 1, 0] },
        { t: 2.4, e: [0, 0, 0] }, { t: 3, e: [0, 0, 0] }
      ],
      chest: [
        { t: 0, e: [0, 0, 0] }, { t: .6, e: [2, 8, 0] }, { t: 1.6, e: [2, -3, 0] }, { t: 2.4, e: [3, 0, 0] },
        { t: 3, e: [0, 0, 0] }
      ],
      fingersR: [{ t: 0, pose: 'pistol_ready' }],
      fingersL: [
        { t: 0, pose: 'pistol_support', tight: true },
        { t: .03, pose: 'pistol_support', tight: true },
        { t: .12, pose: r4(opened), tight: true },
        { t: .3, pose: 'relaxed' },
        { t: .6, pose: 'mag_hold', tight: true },
        { t: 1.34, pose: 'mag_hold', tight: true },
        { t: 1.46, pose: 'open' },
        { t: 1.58, pose: 'flat' },
        { t: 1.78, pose: 'flat' },
        { t: 1.95, pose: 'open' },
        { t: 2.2, pose: r4(opened), tight: true },
        { t: 2.34, pose: 'pistol_support', tight: true }
      ]
    },
    events: [{ t: 1.7, type: 'bump', hand: 'r', power: .5 }]
  };
}

// body motion from a file (animclash import), hands on top of it
M.walk = {
  name: 'Night walk',
  length: 5,
  seed: 73,
  body: { clips: [{ name: 'walk', look: .25, camera: .6 }] },
  props: { R: { kind: 'light', hand: 'r' } },
  tracks: {
    handR: [
      at('light', 'r', 0, [33, 11, -13], [-4, -4, 0]),
      at('light', 'r', 1.6, [33, 10, -13], [-7, -12, -2]),
      at('light', 'r', 3.2, [33, 12, -13], [-3, 8, 3]),
      at('light', 'r', 5, [33, 11, -13], [-5, -2, 0])
    ],
    handL: [low('l'), low('l', 5)],
    aim: [{ t: 0, e: [-2, 0, 0] }, { t: 1.7, e: [-4, -14, 0] }, { t: 3.3, e: [0, 10, 0] }, { t: 5, e: [-2, 0, 0] }],
    fingersR: [{ t: 0, pose: 'light_hold' }],
    fingersL: [{ t: 0, pose: 'relaxed' }]
  },
  events: []
};

M.light_and_pistol = {
  name: 'Pistol and flashlight',
  loop: true,
  length: 4,
  seed: 71,
  props: { R: { kind: 'pistol', hand: 'r', slide: true }, L: { kind: 'light', hand: 'l' } },
  tracks: {
    handR: [
      at('pistol', 'r', 0, [42, 6, -10], [0, -1, 0], { on: 1 }),
      at('pistol', 'r', 2, [41.6, 6.3, -10.4], [.6, -1, 0], { on: 1 })
    ],
    handL: [
      at('light', 'l', 0, [33, -8, -12], [2, 2, 0]),
      at('light', 'l', 1.2, [33, -9, -12.4], [1, -7, 2]),
      at('light', 'l', 2.8, [33.4, -7.6, -11.8], [3, 7, -2])
    ],
    aim: [{ t: 0, e: [0, 0, 0] }, { t: 1.3, e: [0, -8, 0] }, { t: 2.9, e: [1, 8, 0] }],
    fingersR: [{ t: 0, pose: 'pistol_ready' }],
    fingersL: [{ t: 0, pose: 'light_hold' }]
  },
  events: []
};

// Wrong on purpose: press Clear contacts, or run node cli.mjs solve rough_draft
{
  // the left hand comes in too early, and then sits too deep in the grip
  const deep = (t, d) => ({ ...both(t), p: r4(v3.add(SUP.p, d)) });
  M.rough_draft = {
    name: 'Rough draft with mistakes',
    draft: true,
    length: 2.4,
    seed: 81,
    props: { R: { kind: 'pistol', hand: 'r', slide: true } },
    tracks: {
      handR: [at('pistol', 'r', 0, [38, 5, -14], [4, -4, 4]), { ...sight(.9), ease: 'hit' }, sight(2.4)],
      handL: [
        low('l'), supOff(.55, [-1, -5, -3]), supOff(.72, [0, -1, -.6], { pin: true }), deep(.9, [.1, .5, .3]),
        deep(1.6, [0, .3, .2]), both(2.4)
      ],
      aim: [{ t: 0, e: [-2, 3, 0] }, { t: .9, e: [0, 0, 0] }, { t: 2.4, e: [0, 0, 0] }],
      fingersR: [{ t: 0, pose: 'pistol_ready' }],
      fingersL: [
        { t: 0, pose: 'relaxed' },
        { t: .45, pose: r4(opened), tight: true },
        { t: .85, pose: 'pistol_support', tight: true }
      ]
    },
    events: []
  };
}

// the moment shown in the editor's list
const PICTURE = {
  idle: 1, flashlight: 1.5, phone: 1.36, draw: .7, three_shots: .62, reload: 1.12, walk: 1.6, light_and_pistol: 1.3,
  rough_draft: 1
};
for (const [n, m] of Object.entries(M))
  if (!only || only.includes(n)) {
    m.events ||= [];
    m.hero = PICTURE[n];
    fs.writeFileSync(path.join(ROOT, 'moves', n + '.json'), pretty(m));
    console.log('moves/' + n + '.json', m.length + ' s');
  }
