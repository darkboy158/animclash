// Two sets: a wet street at night for judging shots, and a neutral stage for judging form.
class Geo {
  constructor() {
    this.P = [];
    this.N = [];
    this.U = [];
    this.F = [];
  }

  quad(a, b, c, d, n, uv) {
    const i = this.P.length / 3;
    for (const [k, p] of [a, b, c, d].entries()) {
      this.P.push(...p);
      this.N.push(...n);
      this.U.push(...(Array.isArray(uv[0]) ? uv[k] : uv));
    }
    this.F.push(i, i + 1, i + 2, i, i + 2, i + 3);
  }

  box(c, s, kind) {
    const [x, y, z] = c, [a, b, d] = s.map(v => v / 2), u = [kind, 0];
    for (
      const [n, q] of [
        [[1, 0, 0], [[a, -b, -d], [a, b, -d], [a, b, d], [a, -b, d]]],
        [[-1, 0, 0], [[-a, b, -d], [-a, -b, -d], [-a, -b, d], [-a, b, d]]],
        [[0, 1, 0], [[a, b, -d], [-a, b, -d], [-a, b, d], [a, b, d]]],
        [[0, -1, 0], [[-a, -b, -d], [a, -b, -d], [a, -b, d], [-a, -b, d]]],
        [[0, 0, 1], [[-a, -b, d], [a, -b, d], [a, b, d], [-a, b, d]]],
        [[0, 0, -1], [[-a, b, -d], [a, b, -d], [a, -b, -d], [-a, -b, -d]]]
      ]
    ) this.quad(...q.map(p => [x + p[0], y + p[1], z + p[2]]), n, u);
  }

  done(o) {
    return {
      P: new Float32Array(this.P), N: new Float32Array(this.N), U: new Float32Array(this.U), F: new Uint32Array(this.F), ...o
    };
  }
}

function signs() {
  // light shapes, drawn here
  const c = document.createElement('canvas');
  c.width = c.height = 1024;
  const g = c.getContext('2d');
  g.fillStyle = '#000';
  g.fillRect(0, 0, 1024, 1024);
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineCap = g.lineJoin = 'round';
  const cell = (x, y, w, h, bg, draw) => {
    g.save();
    g.beginPath();
    g.rect(x, y, w, h);
    g.clip();
    g.fillStyle = bg;
    g.fillRect(x, y, w, h);
    g.translate(x, y);
    draw(w, h);
    g.restore();
  };
  const tube = (col, core, path, w = 13) => {
    g.shadowColor = col;
    g.shadowBlur = 26;
    g.strokeStyle = col;
    g.lineWidth = w;
    for (let k = 0; k < 2; k++) {
      g.beginPath();
      path();
      g.stroke();
    }
    g.shadowBlur = 0;
    g.strokeStyle = core;
    g.lineWidth = w * .42;
    g.beginPath();
    path();
    g.stroke();
  };
  cell(0, 0, 192, 640, '#07090a', (w, h) => {
    tube('#e2432a', '#ffb59a', () => g.rect(16, 16, w - 32, h - 32), 9);
    for (let i = 0; i < 6; i++)
      tube('#e2432a', '#ffd0be', () => {
        const y = 96 + i * 90;
        g.moveTo(52, y);
        g.lineTo(w / 2, y + 40);
        g.lineTo(w - 52, y);
      });
  });
  cell(192, 0, 192, 640, '#050808', (w, h) => {
    tube('#1f9c86', '#a8f5e4', () => g.rect(16, 16, w - 32, h - 32), 7);
    for (let i = 0; i < 4; i++) tube('#23b89b', '#c8fff2', () => g.arc(w / 2, 104 + i * 144, 26 + (i % 2) * 22, 0, 7));
  });
  cell(384, 0, 640, 192, '#5f6a62', (w, h) => {
    g.fillStyle = '#0c1a18';
    for (let i = 0; i < 7; i++) g.fillRect(44 + i * 80, 46, 46 - i * 5, 100);
    g.fillStyle = '#a3261b';
    g.fillRect(44, 160, w - 88, 10);
  });
  cell(384, 192, 640, 192, '#0a0605', (w, h) => {
    const t = (col, blur) => {
      g.font = '700 92px "Segoe UI",Arial,sans-serif';
      g.shadowColor = '#d98a1e';
      g.shadowBlur = blur;
      g.fillStyle = col;
      g.fillText('animclash', w / 2, h / 2);
    };
    t('#d98a1e', 26);
    t('#d98a1e', 26);
    t('#ffe9b8', 0);
  });
  cell(384, 384, 320, 256, '#000', (w, h) => {
    tube('#f04a2c', '#ffd2c0', () => g.arc(w / 2, h / 2, 96, 0, 7));
    tube('#f04a2c', '#ffd2c0', () => {
      g.moveTo(w / 2 - 34, h / 2 - 44);
      g.lineTo(w / 2 + 44, h / 2);
      g.lineTo(w / 2 - 34, h / 2 + 44);
      g.closePath();
    });
  });
  cell(704, 384, 320, 256, '#fff', () => {});
  return c;
}

const U = (x, y, w, h) => [
  [x / 1024, (y + h) / 1024], [(x + w) / 1024, (y + h) / 1024], [(x + w) / 1024, y / 1024], [x / 1024, y / 1024]
];
// one block of the street is 2520 cm long; it repeats so a long take never runs out of street, and every second block
// is flipped left to right
const BLOCK = 2520, BLOCKS = 6, END = BLOCK * BLOCKS + 700;

export function street(W = 330) {
  // a wider one for whoever throws himself sideways
  const wide = W - 330, out = y => Math.abs(y) > 120 ? y + Math.sign(y) * wide : y;
  const g = new Geo(), X = END / 2 - 450;
  g.quad([-900, -W - 200, 0], [END, -W - 200, 0], [END, W + 200, 0], [-900, W + 200, 0], [0, 0, 1], [0, 0]);
  const b = new Geo(), s = new Geo(), n = new Geo(), lights = [];
  for (const sd of [-1, 1]) {
    b.box([X, sd * (W + 60), 420], [END + 900, 100, 260], 3);
    for (let k = -2; k < 6 * BLOCKS + 1; k++) {
      const x = k * 420 + (sd > 0 ? 130 : 0);
      b.box([x, sd * (W + 5), 160], [64, 60, 320], 2);
      b.box([x + 210, sd * (W + 34), 135], [330, 8, 270], (k + (sd > 0 ? 1 : 0)) % 3 ? 1 : 3);
      b.box([x + 210, sd * (W + 22), 284], [350, 44, 26], 4);
    }
    b.box([X, sd * (W - 22), 7], [END + 900, 46, 14], 3);
  }
  if (!wide) b.box([835, -322, 128], [560, 34, 256], 2); // tiled wall for the wall run
  b.box([END - 100, 0, 420], [60, 1000 + 2 * wide, 900], 3);
  b.box([-820, 0, 400], [60, 1000 + 2 * wide, 900], 3);
  const w = U(720, 400, 280, 220);
  for (let m = 0; m < BLOCKS; m++) {
    const o = m * BLOCK,
      y_ = m % 2 ? -1 : 1,
      vert = (x, y, z, w, h, uv, f = -1) => {
        x += o;
        y = out(y) * y_;
        s.quad(
          [x, y - w / 2 * -f, z - h / 2], [x, y + w / 2 * -f, z - h / 2], [x, y + w / 2 * -f, z + h / 2],
          [x, y - w / 2 * -f, z + h / 2], [f, 0, 0], uv
        );
      },
      side = (x, y, z, w, h, uv) => {
        x += o;
        y = out(y) * y_;
        const f = y > 0 ? 1 : -1;
        s.quad(
          [x + w / 2 * f, y, z - h / 2], [x - w / 2 * f, y, z - h / 2], [x - w / 2 * f, y, z + h / 2],
          [x + w / 2 * f, y, z + h / 2], [0, -f, 0], uv
        );
      };
    for (
      const [x, y, q, h] of [
        [330, -262, 62, 74], [398, -268, 52, 52], [345, -272, 48, 122], [980, 215, 70, 64], [1500, -245, 60, 60],
        [1660, 160, 90, 90], [470, 262, 50, 88], [2100, -226, 80, 70]
      ]
    ) b.box([o + x, out(y) * y_, h / 2], [q, q * .9, h], 3);
    for (let k = 0; k < 5; k++) b.box([o + 500 + k * 504, 0, 470], [10, 760 + 2 * wide, 10], 4);
    vert(820, -232, 325, 78, 260, U(0, 0, 192, 640));
    vert(1240, 226, 345, 84, 280, U(192, 0, 192, 640));
    vert(2050, -214, 350, 84, 280, U(192, 0, 192, 640));
    vert(1800, 30, 415, 330, 99, U(384, 192, 640, 192));
    vert(520, 262, 300, 92, 74, U(384, 384, 320, 256));
    if (m === 0) vert(2700, 200, 380, 100, 330, U(0, 0, 192, 640));
    side(640, 305, 330, 330, 99, U(384, 0, 640, 192));
    if (m === 0) side(300, -305, 330, 330, 99, U(384, 0, 640, 192));
    side(1500, -305, 330, 330, 99, U(384, 192, 640, 192));
    for (const [x, y] of [[260, 0], [1100, 60], [1900, -40]])
      n.quad(
        [o + x - 70, y - 5, 448], [o + x + 70, y - 5, 448], [o + x + 70, y + 5, 448], [o + x - 70, y + 5, 448], [0, 0, -1], w
      );
    const L = (a, b, r, c, range) => lights.push({
      a: [a[0] + o, out(a[1]) * y_, a[2]], b: [b[0] + o, out(b[1]) * y_, b[2]], r, c, range: range + wide
    });
    L([190, 0, 446], [330, 0, 446], 4, [2.0, 2.4, 2.5], 1100);
    L([820, -232, 230], [820, -232, 440], 24, [6.5, 1.25, .6], 1300);
    L([1240, 226, 230], [1240, 226, 460], 26, [.8, 5.2, 4.2], 1400);
    L([520, 230, 300], [500, 230, 300], 22, [2.8, .75, .4], 700);
    L([1030, 60, 446], [1170, 60, 446], 4, [2.6, 3.1, 3.2], 1100);
    L([1700, 30, 400], [1700, -60, 400], 30, [4.2, 2.2, .7], 1100);
    L([2050, -214, 230], [2050, -214, 470], 26, [.8, 4.6, 3.8], 1300);
    if (m === 0) {
      L([-160, 190, 210], [-160, 250, 260], 20, [.45, 1.35, 1.3], 700);
      L([-140, -240, 170], [-90, -240, 260], 20, [1.9, .8, .42], 600);
    }
  }
  return {
    sign: signs(),
    parts: [
      g.done({ mat: 5, reflect: false }),
      b.done({ mat: 5 }),
      s.done({ mat: 6, tint: [5.5, 5.5, 5.5], shadow: false }),
      n.done({ mat: 6, tint: [13, 15, 15], shadow: false })
    ],
    look: {
      key: [-.42, -.55, .9],
      keyC: [2.3, 2.55, 2.75],
      ambU: [.060, .082, .092],
      ambD: [.034, .027, .024],
      fog: [.012, .018, .021, .00034],
      exposure: 1.12,
      rim: [
        { at: [150, -95, 70], c: [.75, 1.55, 1.6], r: 10, range: 420 },
        { at: [120, 110, 45], c: [1.7, .8, .42], r: 10, range: 420 }
      ],
      gradeS: [.93, 1.0, 1.03],
      gradeH: [1.04, 1.0, .95],
      lights
    }
  };
}

// the solid boxes of a move: a slab on top of a slightly smaller tiled body, both inside the box that is tested
export function pieces(set) {
  const b = new Geo();
  for (const s of set || []) {
    const i = b.P.length, [l, w, h] = s.size, top = Math.min(5, h * .2), a = (s.yaw || 0) * Math.PI / 180, c = Math.cos(a),
      k = Math.sin(a), wall = h > 150;
    if (wall) b.box([0, 0, h / 2], s.size, s.look ?? 2);
    else {
      b.box([0, 0, h - top / 2], [l, w, top], 4);
      b.box([0, 0, (h - top) / 2], [Math.max(2, l - 5), Math.max(2, w - 5), h - top], s.look ?? 2);
    }
    for (let q = i; q < b.P.length; q += 3) {
      const [x, y] = [b.P[q], b.P[q + 1]], [u, v] = [b.N[q], b.N[q + 1]];
      b.P[q] = s.at[0] + c * x - k * y;
      b.P[q + 1] = s.at[1] + k * x + c * y;
      b.P[q + 2] += s.at[2] || 0;
      b.N[q] = c * u - k * v;
      b.N[q + 1] = k * u + c * v;
    }
  }
  return b.P.length ? [b.done({ mat: 5 })] : [];
}

export function stage() {
  const g = new Geo();
  g.quad([-2000, -2000, 0], [2000, -2000, 0], [2000, 2000, 0], [-2000, 2000, 0], [0, 0, 1], [3, 0]);
  return {
    parts: [g.done({ mat: 8, tint: [.13, .14, .15] })],
    look: {
      key: [-.35, -.6, .8],
      keyC: [3.4, 3.3, 3.15],
      ambU: [.42, .45, .5],
      ambD: [.2, .18, .17],
      fog: [.16, .175, .19, .0006],
      exposure: .95,
      lights: [
        { a: [260, 220, 260], b: [260, 120, 300], r: 30, c: [1.5, 1.7, 2.0], range: 900 },
        { a: [-200, 240, 220], b: [-200, 160, 260], r: 30, c: [1.6, 1.35, 1.1], range: 900 }
      ]
    }
  };
}
