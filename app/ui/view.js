// The picture: cameras, drag handles on the selected key, the hand's path through the shot, and contact markers.
import { v3, Q, T, clamp, RAD } from '../../engine/math.js';
import { TYPES } from './model.js';
const AX = [[1, 0, 0], [0, 1, 0], [0, 0, 1]], CX = ['#ff8a65', '#9ccc65', '#64a9f0'], SEL = '#f2c94c';

export class View {
  constructor(cv, over, app) {
    this.cv = cv;
    this.over = over;
    this.app = app;
    this.g = over.getContext('2d');
    this.mode = 'move';
    this.orb = { az: 215, el: -14, dist: 330, at: [0, 0, -60] };
    this.paths = true;
    over.addEventListener('pointerdown', e => this.down(e));
    over.addEventListener('pointermove', e => this.move(e));
    over.addEventListener('pointerup', e => this.up(e));
    over.addEventListener('pointercancel', e => this.up(e));
    over.addEventListener('contextmenu', e => e.preventDefault());
    over.addEventListener(
      'wheel',
      e => {
        e.preventDefault();
        if (this.app.cam === 'fp') return;
        this.orb.dist = clamp(this.orb.dist * Math.exp(e.deltaY * .001), 40, 1400);
        this.app.redraw();
      },
      { passive: false }
    );
  }

  size() {
    const r = this.cv.parentElement.getBoundingClientRect(), asp = 16 / 9;
    let w = r.width, h = w / asp;
    if (h > r.height) {
      h = r.height;
      w = h * asp;
    }
    w = Math.floor(w);
    h = Math.floor(h);
    const d = Math.min(1.5, devicePixelRatio || 1);
    for (const c of [this.cv, this.over]) {
      c.style.width = w + 'px';
      c.style.height = h + 'px';
      c.style.left = Math.floor((r.width - w) / 2) + 'px';
      c.style.top = Math.floor((r.height - h) / 2) + 'px';
    }
    this.w = w;
    this.h = h;
    this.d = d;
    this.over.width = w * d;
    this.over.height = h * d;
    const q = this.app.quality;
    this.app.gfx.resize(Math.max(320, Math.round(w * d * q)), Math.max(180, Math.round(h * d * q)));
  }

  camera(D, i) {
    const a = i * 8, c = D.cams;
    if (this.app.cam === 'fp') return { p: [...c.slice(a, a + 3)], q: [...c.slice(a + 3, a + 7)], fov: c[a + 7] || this.app.fov };
    const o = this.orb,
      V = this.fr(D, i, 0),
      R = this.fr(D, i, 1),
      d = Q.rot(Q.euler(o.el, o.az, 0), [1, 0, 0]),
      at = v3.add([V.p[0], V.p[1], R.p[2] + 168 + (V.p[2] - R.p[2] - 168) * .6], o.at),
      X = d,
      Y = v3.norm(v3.cross([0, 0, 1], X)),
      Z = v3.cross(X, Y);
    return { p: v3.mad(at, d, -o.dist), q: Q.basis(X, Y, Z), fov: 40 };
  }

  fr(D, i, k) {
    const a = (i * 5 + k) * 7;
    return { p: [...D.frames.slice(a, a + 3)], q: [...D.frames.slice(a + 3, a + 7)] };
  }

  proj(P) {
    const c = this.cam, d = Q.rot(Q.inv(c.q), v3.sub(P, c.p)), tx = Math.tan(c.fov * Math.PI / 360), ty = tx * this.h / this.w;
    if (d[0] < 2) return null;
    return [this.w / 2 * (1 + d[1] / (d[0] * tx)), this.h / 2 * (1 - d[2] / (d[0] * ty)), d[0], this.w / (2 * d[0] * tx)];
  }

  // space a key lives in, at the playhead
  space(id, k) {
    const D = this.app.data, i = this.app.index(), f = q => this.fr(D, i, q), A = this.app.A, lib = this.app.lib;
    if (id.startsWith('hand')) {
      const s = k?.space || 'view';
      if (s === 'view') return f(0);
      if (s === 'root') return f(1);
      if (s === 'chest') return f(2);
      if (s === 'world') return T.id();
      const h = f(s.endsWith('R') ? 3 : 4);
      if (s.startsWith('hand')) return h;
      const kind = Object.entries(this.app.model.move.props || {}).find(
          ([pid]) => D.held[i]?.[pid] === (s.endsWith('R') ? 'r' : 'l')
        )?.[1]?.kind,
        o = lib.hold[kind]?.[s.endsWith('R') ? 'r' : 'l'];
      return o ? T.mul(h, { p: o.p, q: o.q || Q.euler(...o.e) }) : h;
    }
    if (id.startsWith('foot')) {
      const R = f(1);
      return { p: v3.add(R.p, [0, 0, A.leg.r.foot.p[2]]), q: R.q };
    }
    if (id === 'eye') {
      const R = f(1);
      return { p: T.pt(R, A.eye), q: R.q };
    }
    if (id === 'root') return T.id();
    if (id === 'chest') return { p: f(2).p, q: f(1).q };
    if (id === 'hips') {
      const R = f(1), V = f(0);
      return { p: [V.p[0], V.p[1], (R.p[2] + V.p[2]) / 2 + 8], q: R.q };
    }
    return null;
  }

  handle() {
    const a = this.app, id = a.sel.track, tr = a.model.track(id);
    if (!tr || !a.data || a.playing) return null;
    const ty = TYPES[tr.type];
    if (!(ty.pos || ty.rot) || ['aim', 'camera'].includes(id)) return null;
    const k = a.keyAt(id) || a.model.sample(id, a.t, a.framesAt(a.t)), S = this.space(id, k);
    if (!S) return null;
    return { id, ty, k, S, P: ty.pos ? T.pt(S, k.p || [0, 0, 0]) : S.p, real: !!a.keyAt(id) };
  }

  overlay() {
    const g = this.g, a = this.app, D = a.data;
    g.setTransform(this.d, 0, 0, this.d, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
    if (!D || !this.cam) return;
    this.H = [];
    if (a.clean) return;
    const i = a.index();
    if (this.paths && !a.playing && /^(hand|foot|fingers)/.test(a.sel.track || '')) {
      const s = a.sel.track.endsWith('R') ? 3 : 4, now = this.fr(D, i, 0), foot = a.sel.track.startsWith('foot');
      if (!foot) {
        const n = Math.round(.7 * D.fps);
        let prev = null;
        for (let j = Math.max(0, i - n); j <= Math.min(D.N - 1, i + n); j++) {
          let P = this.fr(D, j, s).p;
          if (a.cam === 'fp') P = T.pt(now, T.pt(T.inv(this.fr(D, j, 0)), P));
          const q = this.proj(P), al = 1 - Math.abs(j - i) / (n + 1);
          if (q && prev) {
            g.strokeStyle = `rgba(242,201,76,${al * .55})`;
            g.lineWidth = 1.4;
            g.beginPath();
            g.moveTo(prev[0], prev[1]);
            g.lineTo(q[0], q[1]);
            g.stroke();
          }
          if (q) {
            g.fillStyle = `rgba(255,240,200,${al * .8})`;
            g.beginPath();
            g.arc(q[0], q[1], j === i ? 3.5 : 1.6, 0, 7);
            g.fill();
          }
          prev = q;
        }
      }
    }
    const h = this.handle();
    if (h) {
      const c = this.proj(h.P);
      if (c) {
        const L = 74 / c[3];
        g.lineCap = 'round';
        g.globalAlpha = h.real ? 1 : .55;
        if ((this.mode === 'move' && h.ty.pos) || !h.ty.rot)
          AX.forEach((x, n) => {
            const d = Q.rot(h.S.q, x), e = this.proj(v3.mad(h.P, d, L));
            if (!e) return;
            let vx = e[0] - c[0], vy = e[1] - c[1], l = Math.hypot(vx, vy);
            if (l < 9) return;
            const on = this.hot === n;
            g.strokeStyle = g.fillStyle = on ? '#fff' : CX[n];
            g.lineWidth = on ? 4 : 2.6;
            g.beginPath();
            g.moveTo(c[0], c[1]);
            g.lineTo(e[0], e[1]);
            g.stroke();
            vx /= l;
            vy /= l;
            g.beginPath();
            g.moveTo(e[0] + vx * 9, e[1] + vy * 9);
            g.lineTo(e[0] - vy * 5, e[1] + vx * 5);
            g.lineTo(e[0] + vy * 5, e[1] - vx * 5);
            g.fill();
            this.H.push({ n, a: c, b: [e[0] + vx * 8, e[1] + vy * 8], d });
          });
        else {
          const e0 = h.k.e || [0, 0, 0], q0 = Q.euler(...e0);
          [0, 1, 2].forEach(n => {
            const e1 = e0.slice();
            e1[n] += 1;
            const w = v3.norm(Q.log(Q.mul(Q.euler(...e1), Q.inv(q0)))),
              wW = Q.rot(h.S.q, w),
              u = v3.norm(v3.cross(wW, Math.abs(wW[2]) < .9 ? [0, 0, 1] : [1, 0, 0])),
              v = v3.cross(wW, u),
              pts = [];
            g.strokeStyle = this.hot === n ? '#fff' : CX[(n + 1) % 3];
            g.lineWidth = this.hot === n ? 3.6 : 2.2;
            g.beginPath();
            for (let j = 0; j <= 48; j++) {
              const an = j / 48 * 2 * Math.PI,
                off = v3.add(v3.mul(u, Math.cos(an) * L), v3.mul(v, Math.sin(an) * L)),
                p = this.proj(v3.add(h.P, off));
              if (!p) continue;
              pts.push([p[0], p[1], off]);
              j ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]);
            }
            g.stroke();
            this.H.push({ n, ring: pts, q0, e0 });
          });
        }
        g.globalAlpha = 1;
        g.fillStyle = h.real ? SEL : '#15140f';
        g.strokeStyle = SEL;
        g.lineWidth = 2;
        g.beginPath();
        g.arc(c[0], c[1], this.hot === 'c' ? 8 : 6, 0, 7);
        g.fill();
        g.stroke();
        this.H.push({ n: 'c', c });
        this.now = h;
      }
    }
    const hits = a.hitsAt();
    if (hits?.length && !a.playing) {
      for (const x of hits.slice(0, 6)) {
        const p = x.at && this.proj(x.at);
        if (!p) continue;
        g.strokeStyle = '#ff4d55';
        g.lineWidth = 2.4;
        g.beginPath();
        g.arc(p[0], p[1], 15, 0, 7);
        g.stroke();
      }
    }
  }

  pick(x, y) {
    let b = null, m = 9;
    for (const h of this.H || []) {
      let d = 99;
      if (h.c) d = Math.hypot(h.c[0] - x, h.c[1] - y) - 3;
      else if (h.ring)
        for (const p of h.ring) d = Math.min(d, Math.hypot(p[0] - x, p[1] - y));
      else {
        const vx = h.b[0] - h.a[0],
          vy = h.b[1] - h.a[1],
          u = clamp(((x - h.a[0]) * vx + (y - h.a[1]) * vy) / (vx * vx + vy * vy || 1), .18, 1);
        d = Math.hypot(h.a[0] + vx * u - x, h.a[1] + vy * u - y);
      }
      if (d < m) {
        m = d;
        b = h;
      }
    }
    return b;
  }

  at(e) {
    const r = this.over.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  down(e) {
    const [x, y] = this.at(e), a = this.app;
    this.over.setPointerCapture(e.pointerId);
    const h = e.button === 0 && !a.playing ? this.pick(x, y) : null;
    if (h) {
      const now = this.now;
      let k = a.keyAt(now.id);
      if (!k) {
        k = a.model.put(now.id, structuredClone(now.k));
        a.sel = { track: now.id, keys: new Set([k]) };
      } else if (!a.sel.keys.has(k)) a.sel = { track: now.id, keys: new Set([k]) };
      this.drag = {
        h,
        k,
        x,
        y,
        S: now.S,
        P: now.P,
        p0: (k.p || [0, 0, 0]).slice(),
        e0: (k.e || [0, 0, 0]).slice(),
        near: h.ring ? h.ring.reduce((b, p) => Math.hypot(p[0] - x, p[1] - y) < Math.hypot(b[0] - x, b[1] - y) ? p : b) : null
      };
      return;
    }
    if (a.cam !== 'fp')
      this.drag = { orbit: e.button !== 1 && !e.shiftKey, pan: e.button === 1 || e.shiftKey, x, y, o: structuredClone(this.orb) };
  }

  move(e) {
    const [x, y] = this.at(e), a = this.app, D = this.drag;
    if (!D) {
      const h = a.playing ? null : this.pick(x, y), n = h ? h.n : null;
      if (n !== this.hot) {
        this.hot = n;
        this.over.style.cursor = h ? 'grab' : a.cam === 'fp' ? 'default' : 'move';
        this.overlay();
      }
      return;
    }
    const dx = x - D.x, dy = y - D.y, fine = e.shiftKey && D.h ? .2 : 1;
    if (D.orbit) {
      this.orb.az = D.o.az + dx * .35;
      this.orb.el = clamp(D.o.el - dy * .3, -85, 60);
      a.redraw();
      return;
    }
    if (D.pan) {
      const q = this.cam.q, s = this.orb.dist * Math.tan(20 * RAD) * 2 / this.w;
      this.orb.at = v3.add(D.o.at, v3.add(v3.mul(Q.rot(q, [0, 1, 0]), -dx * s), v3.mul(Q.rot(q, [0, 0, 1]), dy * s)));
      a.redraw();
      return;
    }
    const h = D.h, k = D.k, r2 = v => Math.round(v * 100) / 100;
    if (h.c) {
      const s = 1 / h.c[3] * fine,
        q = this.cam.q,
        w = v3.add(v3.mul(Q.rot(q, [0, 1, 0]), dx * s), v3.mul(Q.rot(q, [0, 0, 1]), -dy * s)),
        l = Q.rot(Q.inv(D.S.q), w);
      if (k.p) k.p = D.p0.map((v, i) => r2(v + l[i]));
    } else if (h.ring) {
      const c = h.n,
        off = D.near[2],
        q1 = Q.euler(...h.e0.map((v, i) => v + (i === c ? 1 : 0))),
        dq = Q.mul(Q.mul(D.S.q, Q.mul(q1, Q.inv(h.q0))), Q.inv(D.S.q)),
        a0 = this.proj(v3.add(D.P, off)),
        a1 = this.proj(v3.add(D.P, Q.rot(dq, off)));
      if (a0 && a1) {
        const tx = a1[0] - a0[0],
          ty = a1[1] - a0[1],
          R = Math.max(...h.ring.map(p => Math.hypot(p[0] - a0[0], p[1] - a0[1]))) / 2,
          l = Math.max(.35, (R * RAD * .8) ** 2, tx * tx + ty * ty);
        const e2 = D.e0.slice();
        e2[c] = r2(D.e0[c] + (dx * tx + dy * ty) / l * fine);
        k.e = e2;
      }
    } else {
      const e1 = this.proj(v3.add(D.P, h.d)),
        e0 = this.proj(D.P),
        tx = e1[0] - e0[0],
        ty = e1[1] - e0[1],
        l = Math.max(.6, tx * tx + ty * ty),
        p = D.p0.slice();
      p[h.n] = r2(D.p0[h.n] + (dx * tx + dy * ty) / l * fine);
      k.p = p;
    }
    D.moved = true;
    a.live(true);
  }

  up() {
    const D = this.drag;
    this.drag = null;
    if (D?.h) this.app.commit(D.h.ring ? 'Turn' : 'Move', !D.moved);
  }
}
