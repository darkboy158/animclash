// The things a hand can hold: which rigid parts they are made of, how those parts move, and how big they are for the
// solver.
// To add your own: put its mesh in assets (tools/build_props.py), describe it here, then find a grip for it
// (tools/solve_hold.mjs).
import { T, Q, v3 } from './math.js';
// points: x, y, z and radius of balls that fill the prop, in its own space
export const KINDS = {
  pistol: {
    name: 'Pistol',
    parts: ['pistol_frame', 'pistol_slide'],
    slide: { part: 'pistol_slide', back: 3.7 },
    twin: true,
    fires: true,
    points: [[16, 0, 7, 2], [6, 0, 7, 2.2], [-3, 0, 5, 2.2], [1, 0, -4, 2.2]]
  },
  mag: { name: 'Magazine', parts: ['mag'], twin: true, points: [[-4, 0, 0, 1.9], [0, 0, 0, 1.9], [4, 0, 0, 1.9]] },
  case: { name: 'Empty case', parts: ['case'], points: [[0, 0, 0, 1]] },
  light: {
    name: 'Flashlight',
    parts: ['light_body', 'light_switch', 'light_lens'],
    points: [[-6, 0, 0, 1.5], [-2, 0, 0, 1.5], [2, 0, 0, 1.5], [6, 0, 0, 2.1]]
  },
  phone: {
    name: 'Phone',
    parts: ['phone_body', 'phone_screen', 'phone_camera'],
    points: [[0, 2, 5, 1.8], [0, -2, 5, 1.8], [0, 0, 0, 2.4], [0, 2, -5, 1.8], [0, -2, -5, 1.8]]
  }
};
export const slides = kind => !!KINDS[kind]?.slide;

export function propParts(kind, X, slide = 0, trig = 0, left = false) {
  // left: the mirrored twin the left hand carries
  const K = KINDS[kind];
  if (!K) throw Error('unknown prop ' + kind);
  const end = left && K.twin ? '_l' : '';
  return K.parts.map(
    p => ({ mesh: p + end, t: K.slide?.part === p ? { p: v3.add(X.p, Q.rot(X.q, [-K.slide.back * slide, 0, 0])), q: X.q } : X })
  );
}
