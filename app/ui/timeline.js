// The timeline: a sheet of keys or their curves, with the contact strip on top.
import { TYPES } from './model.js';
import { Curve } from '../../engine/tracks.js';
import { clamp } from '../../engine/math.js';
const LEFT = 168,
  RULER = 24,
  STRIP = 14,
  ROW = 21,
  GROUP = 18,
  C = {
    bg: '#171715', alt: '#1b1b19', line: '#2b2a27', soft: '#232220', text: '#cfccc3', dim: '#87837a', faint: '#5a574f',
    sel: '#f2c94c', key: '#b9b5aa', bad: '#e5484d', ok: '#4c7a57', wait: '#2f2e2a', head: '#f2c94c'
  },
  FONT = '12px "Segoe UI Variable Text","Segoe UI",sans-serif',
  MONO = '11px "Cascadia Mono",Consolas,monospace';

export class Timeline {
  constructor(cv, app) {
    this.cv = cv;
    this.app = app;
    this.g = cv.getContext('2d');
    this.x0 = 0;
    this.pps = 160;
    this.scroll = 0;
    this.mode = 'keys';
    this.showEmpty = false;
    this.closed = new Set();
    this.hot = null;
    this.fitted = false;
    cv.addEventListener('pointerdown', e => this.down(e));
    cv.addEventListener('pointermove', e => this.move(e));
    cv.addEventListener('pointerup', e => this.up(e));
    cv.addEventListener('pointercancel', e => this.up(e));
    cv.addEventListener('dblclick', e => this.dbl(e));
    cv.addEventListener('wheel', e => this.wheel(e), { passive: false });
    cv.addEventListener('contextmenu', e => e.preventDefault());
    new ResizeObserver(() => this.size()).observe(cv.parentElement);
  }

  size() {
    const r = this.cv.parentElement.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1);
    this.w = r.width;
    this.h = r.height;
    this.cv.width = Math.round(r.width * d);
    this.cv.height = Math.round(r.height * d);
    this.cv.style.width = r.width + 'px';
    this.cv.style.height = r.height + 'px';
    this.d = d;
    if (!this.fitted) this.fit();
    this.draw();
  }

  fit() {
    const L = this.app.model.move?.length;
    if (!L || !this.w) return;
    this.fitted = true;
    this.pps = (this.w - LEFT - 36) / L;
    this.x0 = 0;
  }

  X(t) { return LEFT + 12 + (t - this.x0) * this.pps; }
  T(x) { return (x - LEFT - 12) / this.pps + this.x0; }

  snap(t, e) {
    const L = this.app.model.move.length;
    return clamp(e?.altKey ? t : Math.round(t * 60) / 60, 0, L);
  }

  rows() {
    const out = [];
    let y = RULER + STRIP + 4 - this.scroll;
    for (const [g, l] of this.app.model.tracks()) {
      const vis = l.filter(t => this.showEmpty || t.keys.length || t.fixed || t.id === 'events' || t.id === this.app.sel.track);
      if (!vis.length) continue;
      out.push({ group: g, y, h: GROUP });
      y += GROUP;
      if (this.closed.has(g)) continue;
      for (const t of vis) {
        out.push({ track: t, y, h: ROW });
        y += ROW;
      }
    }
    this.total = y + this.scroll;
    return out;
  }

  draw() {
    const g = this.g, { w, h, d, app } = this, m = app.model.move;
    if (!m || !w) return;
    g.setTransform(d, 0, 0, d, 0, 0);
    g.fillStyle = C.bg;
    g.fillRect(0, 0, w, h);
    const top = RULER + STRIP + 4;
    g.save();
    g.beginPath();
    g.rect(0, top, w, h - top);
    g.clip();
    this.R = this.rows();
    this.grid(top, h);
    if (this.mode === 'keys') this.sheet();
    else this.curves(top);
    g.restore();
    this.names(top);
    g.fillStyle = '#1d1c1a';
    g.fillRect(0, 0, w, top - 1);
    this.ruler();
    this.strip();
    const x = this.X(app.t);
    if (x >= LEFT) {
      g.strokeStyle = C.head;
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(x, RULER - 7);
      g.lineTo(x, h);
      g.stroke();
      g.fillStyle = C.head;
      g.beginPath();
      g.moveTo(x - 6, RULER - 13);
      g.lineTo(x + 6, RULER - 13);
      g.lineTo(x + 6, RULER - 7);
      g.lineTo(x, RULER - 1);
      g.lineTo(x - 6, RULER - 7);
      g.fill();
    }
    g.fillStyle = C.line;
    g.fillRect(LEFT, 0, 1, h);
    g.fillRect(0, top - 1, w, 1);
    if (this.box) {
      const b = this.box;
      g.strokeStyle = C.sel;
      g.lineWidth = 1;
      g.setLineDash([3, 3]);
      g.strokeRect(Math.min(b.x, b.x1) + .5, Math.min(b.y, b.y1) + .5, Math.abs(b.x1 - b.x), Math.abs(b.y1 - b.y));
      g.setLineDash([]);
    }
  }

  step() {
    const s = [1 / 60, 1 / 30, .1, .2, .5, 1, 2, 5];
    return s.find(x => x * this.pps > 58) || 5;
  }

  grid(top, h) {
    const g = this.g, s = this.step(), L = this.app.model.move.length;
    g.lineWidth = 1;
    for (let t = Math.ceil(this.x0 / s) * s; t <= L + 1e-6; t += s) {
      const x = Math.round(this.X(t)) + .5;
      if (x < LEFT || x > this.w) continue;
      g.strokeStyle = C.soft;
      g.beginPath();
      g.moveTo(x, top);
      g.lineTo(x, h);
      g.stroke();
    }
    const e = this.X(L);
    g.fillStyle = 'rgba(0,0,0,.28)';
    g.fillRect(e, top, Math.max(0, this.w - e), h);
  }

  ruler() {
    const g = this.g, s = this.step(), L = this.app.model.move.length;
    g.font = MONO;
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    for (let t = Math.ceil(this.x0 / s - 1e-6) * s; t <= L + 1e-6; t += s) {
      const x = this.X(t);
      if (x < LEFT + 4 || x > this.w - 8) continue;
      g.fillStyle = C.faint;
      g.fillRect(Math.round(x), RULER - 5, 1, 5);
      g.fillStyle = C.dim;
      g.fillText(s < .1 ? Math.round(t * 60) + 'f' : t.toFixed(s < 1 ? 1 : 0), x, 8);
    }
    const r = this.app.range;
    if (r) {
      g.fillStyle = 'rgba(242,201,76,.16)';
      g.fillRect(Math.max(LEFT, this.X(r[0])), 0, this.X(r[1]) - Math.max(LEFT, this.X(r[0])), RULER);
    }
    g.fillStyle = '#1d1c1a';
    g.fillRect(0, 0, LEFT, RULER + STRIP + 3);
    g.textAlign = 'left';
    g.font = FONT;
    const c = this.app.check, bad = c.hits ? c.hits.reduce((a, h) => a + (h && h.length ? 1 : 0), 0) : 0;
    g.fillStyle = C.dim;
    g.fillText('Contacts', 12, RULER + STRIP / 2);
    g.textAlign = 'right';
    g.fillStyle = bad ? C.bad : c.done ? '#86b993' : C.dim;
    g.fillText(
      !c.hits ? '' : bad ? `${bad} frame${bad > 1 ? 's' : ''}` : c.done ? 'clean' : `${Math.round(100 * c.n / c.N)}%`,
      LEFT - 10,
      RULER + STRIP / 2
    );
  }

  strip() {
    const g = this.g, c = this.app.check, y = RULER, a = this.X(0), b = this.X(this.app.model.move.length);
    g.fillStyle = C.wait;
    const l = Math.max(LEFT + 1, a);
    g.fillRect(l, y, Math.min(this.w, b) - l, STRIP);
    if (!c.hits) return;
    const f = 1 / c.fps, px = Math.max(1, f * this.pps);
    for (let i = 0; i < c.N; i++) {
      const h = c.hits[i];
      if (!h) continue;
      const x = this.X(i * f) - px / 2;
      if (x + px < LEFT || x > this.w || h.length) continue;
      g.fillStyle = C.ok;
      g.fillRect(Math.max(LEFT + 1, x), y, px + .5, STRIP);
    }
    for (let i = 0; i < c.N; i++) {
      const h = c.hits[i];
      if (!h?.length) continue;
      const x = this.X(i * f);
      if (x < LEFT || x > this.w) continue;
      g.fillStyle = C.bad;
      g.fillRect(x - Math.max(3, px) / 2, y, Math.max(3, px) + .5, STRIP);
    }
  }

  names(top) {
    const g = this.g, app = this.app;
    g.save();
    g.beginPath();
    g.rect(0, top, LEFT, this.h - top);
    g.clip();
    g.fillStyle = '#1d1c1a';
    g.fillRect(0, top, LEFT, this.h);
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    for (const r of this.R) {
      if (r.y + r.h < top || r.y > this.h) continue;
      if (r.group) {
        g.fillStyle = C.dim;
        g.font = '600 11px "Segoe UI Variable Text","Segoe UI",sans-serif';
        g.fillText((this.closed.has(r.group) ? '▸ ' : '▾ ') + r.group, 10, r.y + r.h / 2 + 1);
        continue;
      }
      const t = r.track, on = app.sel.track === t.id;
      if (on) {
        g.fillStyle = '#34322c';
        g.fillRect(0, r.y, LEFT, r.h);
        g.fillStyle = C.sel;
        g.fillRect(0, r.y, 2, r.h);
      }
      g.font = FONT;
      g.fillStyle = on ? '#fff' : t.keys.length || t.fixed ? C.text : C.faint;
      g.fillText(t.label, 22, r.y + r.h / 2 + 1);
    }
    g.restore();
  }

  sheet() {
    const g = this.g, app = this.app;
    this.K = [];
    let k0 = 0;
    for (const r of this.R) {
      if (r.group) {
        g.fillStyle = '#1c1b19';
        g.fillRect(LEFT, r.y, this.w, r.h);
        if (this.closed.has(r.group)) continue;
        continue;
      }
      const t = r.track, on = app.sel.track === t.id, y = r.y + r.h / 2;
      g.fillStyle = on ? '#26251f' : k0++ % 2 ? C.alt : C.bg;
      g.fillRect(LEFT, r.y, this.w, r.h);
      g.fillStyle = C.soft;
      g.fillRect(LEFT, r.y + r.h - 1, this.w, 1);
      const ks = t.keys;
      if (t.fixed) {
        g.font = FONT;
        g.fillStyle = C.faint;
        g.textAlign = 'left';
        g.textBaseline = 'middle';
        g.fillText(`stays in the ${t.fixed === 'l' ? 'left' : 'right'} hand`, LEFT + 14, y + 1);
      }
      if (t.type !== 'event')
        for (let i = 0; i + 1 < ks.length; i++) {
          const a = this.X(ks[i].t), b = this.X(ks[i + 1].t);
          if (b < LEFT || a > this.w) continue;
          const same = ks[i].ease === 'hold'
            || (t.type === 'fingers' && JSON.stringify(ks[i].pose) === JSON.stringify(ks[i + 1].pose))
            || (TYPES[t.type].ch.length && TYPES[t.type].ch.every(c => Math.abs(c.get(ks[i]) - c.get(ks[i + 1])) < 1e-4));
          g.fillStyle = same ? '#4a463b' : '#312f2a';
          g.fillRect(a, y - (same ? 1.5 : .5), b - a, same ? 3 : 1);
        }
      for (const k of ks) {
        const x = this.X(k.t);
        if (x < LEFT - 6 || x > this.w + 6) continue;
        const sel = app.sel.keys.has(k);
        this.K.push({ x, y, k, t: t.id });
        this.glyph(x, y, t.type, k, sel, this.hot === k);
      }
    }
  }

  glyph(x, y, type, k, sel, hot) {
    const g = this.g, s = 5;
    g.fillStyle = sel ? C.sel : hot ? '#fff' : type === 'event' ? (k.type === 'fire' ? '#e8a15a' : '#b98fd0') : C.key;
    g.beginPath();
    const e = k.ease || 'auto';
    if (type === 'event') {
      if (k.type === 'fire') {
        g.moveTo(x, y - 7);
        g.lineTo(x + 2, y + 7);
        g.lineTo(x - 2, y + 7);
      } else g.arc(x, y, 4.5, 0, 7);
    } else if (e === 'hit') {
      g.moveTo(x - s, y - s);
      g.lineTo(x + 1.5, y - s);
      g.lineTo(x + 1.5, y + s);
      g.lineTo(x - s, y + s);
      g.lineTo(x - 1, y);
    } else if (e === 'hold') g.rect(x - 4, y - 4, 8, 8);
    else if (e === 'through') g.arc(x, y, 4.2, 0, 7);
    else {
      g.moveTo(x, y - s);
      g.lineTo(x + s, y);
      g.lineTo(x, y + s);
      g.lineTo(x - s, y);
    }
    g.closePath();
    g.fill();
    if (sel) {
      g.strokeStyle = '#171715';
      g.lineWidth = 1;
      g.stroke();
    }
  }

  curves(top) {
    const g = this.g, app = this.app, t = app.model.track(app.sel.track), h = this.h - top;
    this.K = [];
    const ch = t && TYPES[t.type].ch;
    if (!t || !ch.length || t.type === 'event' || !t.keys.length) {
      g.font = FONT;
      g.fillStyle = C.dim;
      g.textAlign = 'left';
      g.textBaseline = 'middle';
      g.fillText(
        t?.type === 'fingers'
          ? 'Fingers move between named poses. Pick a key and shape it on the right.'
          : 'Pick a track with keys on the left to see its curves.',
        LEFT + 24,
        top + 34
      );
      return;
    }
    const act = ch.map((c, i) => ({ c, i })).filter(({ c, i }) => !app.hideCh.has(t.type + i)),
      cv = new Curve(t.keys, k => ch.map(c => c.get(k)), ch.length),
      L = app.model.move.length,
      n = Math.max(2, Math.floor((this.w - LEFT) / 3));
    let lo = 1e9, hi = -1e9;
    const S = [];
    for (let i = 0; i <= n; i++) {
      const tt = this.x0 + (i / n) * (this.w - LEFT) / this.pps;
      if (tt > L + .01) break;
      const v = cv.at(tt);
      S.push([tt, v]);
      for (const { i: q } of act) {
        lo = Math.min(lo, v[q]);
        hi = Math.max(hi, v[q]);
      }
    }
    if (!act.length) return;
    if (!this.vfix) {
      const pad = Math.max(2, (hi - lo) * .14);
      this.vr = [lo - pad, hi + pad];
    }
    const [a, b] = this.vr, Y = v => top + h - (v - a) / (b - a) * h;
    this.Yinv = y => a + (top + h - y) / h * (b - a);
    const st = [1, 2, 5, 10, 20, 50, 100, 200, 500].find(s => s / (b - a) * h > 26) || 1000;
    g.font = MONO;
    for (let v = Math.ceil(a / st) * st; v < b; v += st) {
      const y = Math.round(Y(v)) + .5;
      g.strokeStyle = Math.abs(v) < 1e-6 ? '#3b3933' : C.soft;
      g.beginPath();
      g.moveTo(LEFT, y);
      g.lineTo(this.w, y);
      g.stroke();
      g.fillStyle = C.faint;
      g.textAlign = 'left';
      g.textBaseline = 'bottom';
      g.fillText(v, LEFT + 6, y - 1);
    }
    for (const { c, i } of act) {
      g.strokeStyle = c.color;
      g.lineWidth = 1.6;
      g.beginPath();
      S.forEach(([tt, v], q) => q ? g.lineTo(this.X(tt), Y(v[i])) : g.moveTo(this.X(tt), Y(v[i])));
      g.stroke();
      for (const k of t.keys) {
        const x = this.X(k.t), y = Y(c.get(k)), sel = app.sel.keys.has(k);
        if (x < LEFT - 4) continue;
        this.K.push({ x, y, k, t: t.id, c });
        g.fillStyle = sel ? C.sel : c.color;
        g.beginPath();
        g.arc(x, y, sel ? 5 : 3.6, 0, 7);
        g.fill();
      }
    }
  }

  at(e) {
    const r = this.cv.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  hit(x, y) {
    let b = null, d = 9;
    for (const q of this.K || []) {
      const l = Math.hypot(q.x - x, (q.y - y) * .8);
      if (l < d) {
        d = l;
        b = q;
      }
    }
    return b;
  }

  down(e) {
    const [x, y] = this.at(e), app = this.app;
    this.cv.setPointerCapture(e.pointerId);
    if (e.button === 1 || e.button === 2) {
      this.drag = { pan: true, x, y, x0: this.x0, s: this.scroll };
      return;
    }
    if (y < RULER + STRIP + 3 && x > LEFT) {
      if (e.shiftKey) {
        this.drag = { range: this.snap(this.T(x), e) };
        return;
      }
      this.drag = { scrub: true };
      app.seek(this.snap(this.T(x), e));
      return;
    }
    if (x < LEFT) {
      const r = this.R.find(r => y >= r.y && y < r.y + r.h && y > RULER + STRIP);
      if (!r) return;
      if (r.group) {
        this.closed.has(r.group) ? this.closed.delete(r.group) : this.closed.add(r.group);
        this.draw();
      } else app.select(r.track.id, []);
      return;
    }
    const q = this.hit(x, y);
    if (q) {
      const on = app.sel.keys.has(q.k), ks = app.sel.track === q.t || this.multi(q.t) ? new Set(app.sel.keys) : new Set();
      if (e.shiftKey || e.ctrlKey) {
        on ? ks.delete(q.k) : ks.add(q.k);
        app.select(q.t, [...ks]);
      } else if (!on) app.select(q.t, [q.k]);
      else app.select(q.t, [...app.sel.keys], true);
      this.drag = {
        key: q,
        x,
        y,
        from: [...app.sel.keys].map(k => [k, k.t, q.c ? q.c.get(k) : 0]),
        moved: false,
        v0: q.c ? this.Yinv?.(y) : 0
      };
      if (e.altKey && !q.c) this.drag.copy = true;
      return;
    }
    this.drag = { box: true };
    this.box = { x, y, x1: x, y1: y, add: e.shiftKey ? [...app.sel.keys] : [] };
    const r = this.R.find(r => r.track && y >= r.y && y < r.y + r.h);
    if (r && this.mode === 'keys') this.drag.row = r.track.id;
  }

  multi() { return true; }

  move(e) {
    const [x, y] = this.at(e), app = this.app, D = this.drag;
    if (!D) {
      const q = this.hit(x, y), k = q?.k || null;
      this.cv.style.cursor = k ? 'grab' : y < RULER + STRIP && x > LEFT ? 'col-resize' : 'default';
      if (k !== this.hot) {
        this.hot = k;
        this.draw();
      }
      const c = app.check;
      if (y > RULER && y < RULER + STRIP && x > LEFT && c.hits) {
        const h = c.hits[Math.round(this.T(x) * c.fps)];
        this.cv.title = h?.length ? app.describe(h).join('\n') : '';
      } else this.cv.title = '';
      return;
    }
    if (D.pan) {
      this.x0 = clamp(D.x0 - (x - D.x) / this.pps, -.2, app.model.move.length);
      this.scroll = clamp(D.s - (y - D.y), 0, Math.max(0, this.total - this.h + 20));
      this.draw();
      return;
    }
    if (D.scrub) {
      app.seek(this.snap(this.T(x), e));
      return;
    }
    if (D.range !== undefined) {
      const t = this.snap(this.T(x), e);
      app.range = Math.abs(t - D.range) > .03 ? [Math.min(t, D.range), Math.max(t, D.range)] : null;
      this.draw();
      return;
    }
    if (D.key) {
      if (!D.moved && Math.hypot(x - D.x, y - D.y) < 3) return;
      if (!D.moved && D.copy) {
        const ks = app.model.keys(D.key.t);
        const cl = D.from
          .map(([k]) => k)
          .filter(k => ks.includes(k))
          .map(k => {
            const c = structuredClone(k);
            ks.push(c);
            return c;
          });
        app.sel.keys = new Set(cl);
        D.from = cl.map(k => [k, k.t, 0]);
        D.key.k = cl[0];
      }
      D.moved = true;
      const main = D.from.find(f => f[0] === D.key.k) || D.from[0];
      if (!main) return;
      const horiz = !D.key.c || !e.shiftKey, dt = horiz ? this.snap(main[1] + (x - D.x) / this.pps, e) - main[1] : 0;
      for (const [k, t0, v0] of D.from) {
        if (!D.key.c || Math.abs(x - D.x) > 6) k.t = clamp(Math.round((t0 + dt) * 1e4) / 1e4, 0, app.model.move.length);
        if (D.key.c) D.key.c.set(k, Math.round((v0 + (this.Yinv(y) - D.v0)) * 100) / 100);
      }
      this.vfix = !!D.key.c;
      app.model.sort(D.key.t);
      app.live();
      return;
    }
    if (D.box) {
      const b = this.box;
      b.x1 = x;
      b.y1 = y;
      const ks = new Set(b.add), [xa, xb, ya, yb] = [Math.min(b.x, x), Math.max(b.x, x), Math.min(b.y, y), Math.max(b.y, y)];
      let tr = null;
      for (const q of this.K)
        if (q.x >= xa && q.x <= xb && q.y >= ya - 6 && q.y <= yb + 6) {
          ks.add(q.k);
          tr ||= q.t;
        }
      if (tr) app.select(tr, [...ks]);
      this.draw();
    }
  }

  up(e) {
    const D = this.drag;
    this.drag = null;
    this.vfix = false;
    if (!D) return;
    if (D.box) {
      const b = this.box;
      this.box = null;
      if (Math.hypot(b.x1 - b.x, b.y1 - b.y) < 4) {
        if (D.row) this.app.select(D.row, []);
        else this.app.select(this.app.sel.track, []);
      }
      this.draw();
    }
    if (D.key) {
      if (D.moved) this.app.commit('Move keys');
      else this.app.seek(D.key.k.t);
    }
    if (D.range !== undefined && !this.app.range) this.draw();
  }

  dbl(e) {
    const [x, y] = this.at(e);
    if (y < RULER + STRIP || x < LEFT) {
      if (x > LEFT) {
        this.app.range = null;
        this.draw();
      }
      return;
    }
    const r = this.R.find(r => r.track && y >= r.y && y < r.y + r.h),
      id = this.mode === 'keys' ? r?.track.id : this.app.sel.track;
    if (id && !this.hit(x, y)) this.app.addKey(id, this.snap(this.T(x), e));
  }

  wheel(e) {
    e.preventDefault();
    const [x] = this.at(e);
    if (e.ctrlKey || e.altKey || !e.shiftKey && Math.abs(e.deltaY) > 0 && (this.total <= this.h || e.metaKey)) {
      const t = this.T(Math.max(LEFT, x)), f = Math.exp(-e.deltaY * .0015);
      this.pps = clamp(this.pps * f, 30, 6000);
      this.x0 = clamp(t - (Math.max(LEFT, x) - LEFT - 12) / this.pps, -.2, this.app.model.move.length);
    } else if (e.shiftKey) this.x0 = clamp(this.x0 + e.deltaY / this.pps, -.2, this.app.model.move.length);
    else this.scroll = clamp(this.scroll + e.deltaY * .5, 0, Math.max(0, this.total - this.h + 20));
    this.draw();
  }
}
