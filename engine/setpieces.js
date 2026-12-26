// Set pieces: solid boxes a move is performed over or around, such as a counter, a press or a door frame.
// In a move file: "set": [{ "name": "counter", "at": [x, y, z], "size": [length, width, height], "yaw": 0, "pitch": 0
// }] pitch: a handrail that runs downhill (it turns about its own middle)
// at is the middle of its foot on the ground, in the move's own space (centimetres; the performer starts at 0,0,0
// looking along x).
import { Body } from './collide.js';
import { v3, Q, T } from './math.js';
const FACES = [0, 1, 3, 0, 3, 2, 4, 6, 7, 4, 7, 5, 0, 4, 5, 0, 5, 1, 2, 3, 7, 2, 7, 6, 0, 2, 6, 0, 6, 4, 1, 5, 7, 1, 7, 3];
export const middle = s => ({ p: [s.at[0], s.at[1], (s.at[2] || 0) + s.size[2] / 2], q: Q.euler(s.pitch || 0, s.yaw || 0, 0) });

export class Solid {
  constructor(s, i) {
    this.name = 'set:' + (s.name || 'block ' + (i + 1));
    this.X = middle(s);
    this.inv = T.inv(this.X);
    this.h = s.size.map(v => v / 2);
    this.bodies = {};
  }

  // the box, smaller by the give a contact is allowed
  body(give) {
    return this.bodies[give] ||= {
      b: new Body(
        this.name,
        new Uint32Array(FACES),
        new Float32Array(
          [0, 1, 2, 3, 4, 5, 6, 7].flatMap(
            k => [k & 4 ? 1 : -1, k & 2 ? 1 : -1, k & 1 ? 1 : -1].map((d, a) => d * (this.h[a] - give))
          )
        )
      )
    };
  }

  // how deep a point in world space sits inside the box; negative outside
  depth(x, y, z) {
    const p = T.pt(this.inv, [x, y, z]);
    return Math.min(this.h[0] - Math.abs(p[0]), this.h[1] - Math.abs(p[1]), this.h[2] - Math.abs(p[2]));
  }

  // points of P that are deeper than the give
  inside(P, give) {
    const { p: o, q } = this.inv, r = [Q.rot(q, [1, 0, 0]), Q.rot(q, [0, 1, 0]), Q.rot(q, [0, 0, 1])], h = this.h;
    let n = 0, deep = 0, at = null;
    for (let k = 0; k < P.length; k += 3) {
      const x = P[k], y = P[k + 1], z = P[k + 2];
      let d = 1e9;
      for (let c = 0; c < 3 && d > give; c++) d = Math.min(d, h[c] - Math.abs(o[c] + r[0][c] * x + r[1][c] * y + r[2][c] * z));
      if (d > give) {
        n++;
        if (d > deep) {
          deep = d;
          at = [x, y, z];
        }
      }
    }
    return { n, deep, at };
  }
}

export const solids = move => (move?.set || []).map((s, i) => new Solid(s, i));
// the same pieces, carried to where a joined take has walked to
export const moveSet = (set, P, yaw) => (set || []).map(s => {
  const p = Q.rot(Q.euler(0, yaw, 0), s.at);
  return { ...s, at: v3.add(P, p).map(v => Math.round(v * 1000) / 1000), yaw: (s.yaw || 0) + yaw };
});
