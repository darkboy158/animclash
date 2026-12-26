// What each hold is made of. Object space: X forward (muzzle, beam, screen side), Y right, Z up, centimetres.
// side the hand that is placed (its mirror image is saved for the other one) save the name the fingers are saved under
// solids what must not be touched; a second hand can be one of them. fat: a skin of air around it, cm, because a bent
// wrist moves the palm a little x where to start: position, then pitch yaw roll
// f fingers to start from: [knuckle, spread, middle, tip] x 4, thumb [bend, away, twist, middle, tip]
import { Q, T, v3 } from '../engine/math.js';

// the hand turned so that its fingers point along x and its palm faces n, with the middle of the palm on a spot
export const palmTo = (s, x, n, at) => {
  const X = v3.norm(x),
    N = v3.norm(v3.mad(n, X, -v3.dot(n, X))),
    Y = v3.mul(N, s === 'r' ? -1 : 1),
    q = Q.basis(X, Y, v3.cross(X, Y));
  return [...v3.sub(at, Q.rot(q, [-1.2, s === 'r' ? -1.6 : 1.6, -.6])), ...Q.toEuler(q)];
};

const AROUND = [48, 0, 52, 30, 50, 0, 54, 30, 52, 0, 54, 30, 52, 0, 50, 28, 14, 18, 0, 20, 22];
export const CONFIGS = (rig, lib) => ({
  // the empty hand closed, thumb over the first two fingers
  fist: {
    save: 'fist',
    side: 'r',
    solids: [],
    x: [0, 0, 0, 0, 0, 0],
    span: [.001, .001, .001, .001, .001, .001],
    f: [60, 0, 84, 48, 64, 0, 82, 48, 66, 0, 80, 46, 66, 0, 78, 40, 16, 46, 10, 40, 44],
    w: { palm: 0, d2: 0, d3: 0, t3: 0, t2: 0 },
    curl: { mid: 82, tip: 44, k: .2 },
    knuckle: { at: 62, k: .15 },
    thumbOver: 1.2
  },
  // a flashlight pointed ahead: it lies across the palm, thumb on top, so the wrist can stay nearly straight
  light: {
    kind: 'light',
    save: 'light_hold',
    side: 'r',
    solids: [{ mesh: ['light_body', 'light_switch', 'light_lens'], key: 'light_air', h: .12, m: .02, fat: .03 }],
    x: palmTo('r', [.77, 0, -.64], [0, -1, 0], [-2.6, 1.5, .2]),
    span: [1.6, 1.2, 1.6, 12, 12, 26],
    f: [46, 0, 52, 28, 50, 0, 54, 28, 52, 0, 54, 28, 54, 0, 50, 26, 10, 26, 0, 14, 16],
    w: { palm: 1.2, d2: 1, d3: 1.2, t3: 1.2, t2: .5 },
    palmAt: { at: [-2.6, 1.75, .3], n: [0, -1, 0], k: .4 },
    curl: { mid: 40, tip: 20, k: .05 },
    close: { w: 1.8, k: 1 },
    aim: [
      { d: 0, at: [1.0, -1.35, -.2], k: .4 }, { d: 1, at: [-1.0, -1.35, -.2], k: .4 }, { d: 2, at: [-2.9, -1.35, -.2], k: .4 },
      { d: 3, at: [-4.6, -1.3, -.1], k: .3 }, { d: 4, at: [2.6, -.5, 1.4], k: .35 }
    ]
  },
  // a phone in the open hand: its back on the palm, fingers on one long edge, thumb on the other
  phone: {
    kind: 'phone',
    save: 'phone_hold',
    side: 'r',
    solids: [{ mesh: ['phone_body', 'phone_screen', 'phone_camera'], key: 'phone_air', h: .12, m: .02, fat: .03 }],
    x: palmTo('r', [0, .8, .6], [1, 0, 0], [-.6, -1.4, -3]),
    span: [1.4, 2, 2.2, 18, 20, 22],
    f: [22, 0, 34, 22, 24, 0, 36, 24, 26, 0, 36, 24, 26, 0, 36, 24, 0, 46, 10, 22, 24],
    w: { palm: .8, d2: .35, d3: 1, t3: 1.2, t2: .3 },
    palmAt: { at: [-.75, -1.5, -3], n: [1, 0, 0], k: .8 },
    close: { w: 2.1, k: .5 },
    aim: [
      { d: 0, at: [.1, 3.9, 1.6], k: .3 }, { d: 1, at: [.1, 3.9, -.4], k: .3 }, { d: 2, at: [.1, 3.9, -2.2], k: .3 },
      { d: 3, at: [0, 3.8, -4.2], k: .2 }, { d: 4, at: [.5, -1.9, 1.0], k: 1 }
    ],
    fore: [[[-.5, .35, .78], .4]]
  },
  // a loaded magazine in the off hand: base on the palm, first finger up the front, thumb and second finger on the sides
  mag: {
    kind: 'mag',
    save: 'mag_hold',
    side: 'l',
    solids: [{ mesh: ['mag'], key: 'mag_air', h: .1, m: .02, fat: .03 }],
    x: palmTo('l', [.5, 0, .85], [.85, 0, -.5], [-6.7, 0, .5]),
    span: [1.8, 1.4, 1.8, 24, 24, 24],
    f: [40, 0, 30, 16, 48, 0, 46, 26, 52, 0, 56, 32, 56, 0, 62, 34, 10, 24, 0, 14, 16],
    fw: [1, 1, .6, .15],
    even: .2,
    w: { palm: .5, d2: .5, d3: 1.1, t3: 1.2, t2: .3 },
    palmAt: { at: [-6.8, 0, .6], n: [.85, 0, -.5], k: .5 },
    close: { w: 2.2, k: .3 },
    aim: [
      { d: 0, at: [.8, .1, 2.0], k: .45 }, { d: 1, at: [-1.6, -1.25, .7], k: .4 }, { d: 2, at: [-3.6, -1.25, .3], k: .25 },
      { d: 4, at: [-2, 1.25, -.1], k: .45 }
    ],
    fore: [[[.7, -.3, .5], .4]]
  },
  // the second hand around the first on a pistol: palm on the open side of the grip, fingers over the other fingers
  // under the trigger guard
  support: !lib.hold.pistol
    ? null
    : {
      kind: 'pistol',
      as: 'support',
      save: 'pistol_support',
      side: 'l',
      solids: [
        { mesh: ['pistol_frame', 'pistol_slide'], key: 'pistol_air', h: .14, m: .02, fat: .04 },
        {
          hand: 'r',
          hold: lib.hold.pistol.r,
          poses: ['pistol_fire', 'pistol_ready', 'pistol_pull'],
          key: 'pistol_right_air',
          h: .14,
          m: .02,
          fat: .04
        }
      ],
      x: [.6, -4.6, -2.2, -16, 18, -18],
      span: [3.4, 2.4, 2.4, 26, 26, 28],
      f: [48, 0, 42, 26, 52, 0, 46, 28, 54, 0, 46, 28, 54, 0, 42, 26, -5, -4, 5, 10, -3],
      w: { palm: 1.5, d2: .8, d3: 1, t3: .6 },
      curl: { mid: 34, tip: 18, k: .1 },
      close: { w: 1.75, k: 1.6 },
      fore: [[[23, 19, 19], .8], [[26, 16, 14], .4]],
      aim: [{ d: 0, at: [3.8, 2.6, -.8], k: .25 }, { d: 1, at: [3, 2.8, -2.8], k: .2 }, { d: 4, at: [5.4, -2.0, 2.4], k: .2 }]
    },
});
