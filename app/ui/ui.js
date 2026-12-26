// First Person Animator: glue between the model, the background solver, the picture and the panels.
import { clamp, T, Q, v3, lerp } from '../../engine/math.js';
import { bake } from '../../engine/bake.js';
import { newPose } from '../../engine/rig.js';
import { Model, mirror, TYPES, PROP_NAME } from './model.js';
import { Timeline } from './timeline.js';
import { View } from './view.js';
import { Panel, h, btn, pick } from './panel.js';
import { pack } from './baker.js';
import { Sound } from './sound.js';
import { pretty } from '../../engine/pretty.js';
import { joinMoves } from '../../engine/join.js';
const F = window.CLASH,
  $ = s => document.querySelector(s),
  api = (u, o) => fetch(u, { cache: 'no-store', ...o }).then(async r => {
    const j = await r.json();
    if (!r.ok) throw Error(j.error || r.status);
    return j;
  });
const NAMES = {
  hand_r: 'right hand', hand_l: 'left hand', sleeve_r: 'right sleeve', sleeve_l: 'left sleeve', shoulder_r: 'right shoulder',
  shoulder_l: 'left shoulder', jacket: 'jacket', collar: 'collar', trousers: 'trousers', shoes: 'shoes', floor: 'ground',
  camera: 'the camera', pistol_frame: 'pistol', pistol_slide: 'pistol slide', mag: 'magazine', case: 'empty case',
  light_body: 'flashlight', light_switch: 'flashlight switch', light_lens: 'flashlight lens', phone_body: 'phone',
  phone_screen: 'phone screen', phone_camera: 'phone camera'
};

export const BONE = s => {
  const m = /^(.*?)_?([rl])$/.exec(s) || [0, s, ''],
    n = { lowerarm: 'forearm', upperarm: 'upper arm', calf: 'shin', ball: 'toes', clavicle: 'shoulder' },
    k = m[1].replace(/_twist.*|_correct.*|_bck.*|_fwd.*|_\d+.*/, '');
  return (m[2] === 'r' ? 'right ' : m[2] === 'l' ? 'left ' : '') + (n[k] || k.replace(/_/g, ' '));
};

export const partName = s => {
  const [a, b] = s.includes(':') ? s.split(':') : ['', s],
    n = NAMES[b.replace(/_l$/, m => NAMES[b] ? m : '')] || NAMES[b] || b.replace(/_/g, ' ');
  return (a === 'R' ? 'right ' : a === 'L' ? 'left ' : '') + n;
};

const cap = s => s[0].toUpperCase() + s.slice(1);

class App {
  constructor() {
    this.gfx = F.gfx;
    this.rig = F.rig;
    this.A = F.A;
    this.lib = F.lib;
    this.model = new Model(this.lib);
    this.sel = { track: null, keys: new Set() };
    this.t = 0;
    this.playing = false;
    this.speed = 1;
    this.loop = true;
    this.range = null;
    this.cam = 'fp';
    this.fov = 76;
    this.quality = 1;
    this.blur = false;
    this.clean = false;
    this.hideCh = new Set();
    this.full = null;
    this.spot = null;
    this.sid = 0;
    this.check = { fps: 60, N: 0, n: 0, hits: null, done: false };
    this.pose = newPose(this.rig);
    this.view = new View($('#view'), $('#over'), this);
    this.time = new Timeline($('#tl'), this);
    this.panel = new Panel($('#panel'), this);
    this.sound = new Sound();
    const W = (f, n) => new Worker(new URL(f, import.meta.url), { type: 'module', name: n });
    this.bakers = ['quick', 'full'].map(stage => {
      const w = { w: W('./baker.js', 'baker'), stage, busy: false, next: null };
      w.w.onmessage = e => this.baked(w, e.data);
      return w;
    });
    const nC = clamp(Math.floor((navigator.hardwareConcurrency || 8) / 2) - 1, 2, 5);
    this.checkers = Array.from({ length: nC }, () => {
      const w = W('./checker.js', 'checker');
      w.onmessage = e => this.checked(e.data);
      return w;
    });
    this.toolbar();
    this.keysDown();
    new ResizeObserver(() => {
      this.view.size();
      this.redraw();
    }).observe($('#stage'));
    addEventListener('beforeunload', e => { if (this.model.dirty) e.preventDefault(); });
    requestAnimationFrame(n => this.frame(n));
  }

  get data() { return this.spot && Math.abs(this.spot.t - this.t) < 1e-4 ? this.spot : this.full; }
  index(D = this.data) { return D ? clamp(Math.round(this.t * D.fps) - D.i0, 0, D.N - 1) : 0; }

  // ---- open, save ----
  async open(name) {
    if (
      this.model.move
        && this.model.dirty
        && !await this.ask('Leave without saving?', `${this.model.move.name} has changes that are not saved.`, 'Leave', 'Stay')
    ) return;
    const m = await api(`/moves/${name}.json`);
    await F.need(m);
    this.model.open(name, m);
    this.sel = { track: 'handR', keys: new Set() };
    this.t = 0;
    this.range = null;
    this.full = this.spot = null;
    this.time.fitted = false;
    this.time.fit();
    this.playing = false;
    this.changed();
    this.library();
    history.replaceState(null, '', '#' + name);
  }

  async save(as) {
    const m = this.model;
    const n = as || m.name;
    await api('/api/move/' + n, { method: 'PUT', body: pretty(m.move) });
    m.name = n;
    m.saved = JSON.stringify(m.move);
    this.say('Saved');
    this.library();
    this.state();
    this.thumb();
  }

  async savePose(n, v) {
    const r = v.map(x => Math.round(x * 10) / 10);
    await api('/api/pose/' + n, { method: 'PUT', body: JSON.stringify(r) });
    this.lib.fingers[n] = r;
    this.say(`Pose saved as ${n.replace(/_/g, ' ')}`);
  }

  // the library picture: the move's own chosen moment ("hero" in the file), else the busiest moment
  hero() {
    const m = this.model.move, ev = (m.events || []).filter(e => /fire|impact|catch/.test(e.type));
    if (m.hero != null) return m.hero;
    if (!ev.length) return m.length * .3;
    let best = ev[0].t, n = -1;
    for (const e of ev) {
      const c = ev.filter(x => Math.abs(x.t - e.t) < .35).length;
      if (c > n) {
        n = c;
        best = e.t;
      }
    }
    return best + .03;
  }

  async thumb(t = this.hero()) {
    if (!this.full) return;
    const keep = [this.t, this.clean, this.playing], c = document.createElement('canvas');
    c.width = 384;
    c.height = 216;
    this.clean = true;
    this.playing = false;
    this.t = t;
    this.render();
    c.getContext('2d').drawImage(this.gfx.canvas, 0, 0, 384, 216);
    [this.t, this.clean, this.playing] = keep;
    this.redraw();
    const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .88));
    await fetch(`/api/thumb/${this.model.name}`, { method: 'POST', body: b });
  }

  // ---- selection and editing ----
  select(track, keys, quiet) {
    this.sel = { track, keys: new Set(keys) };
    if (!quiet) {
      this.panel.draw();
      this.time.draw();
      this.view.overlay();
    }
  }

  keyAt(id) { return this.model.keys(id).find(k => Math.abs(k.t - this.t) < .5 / 60 + 1e-6); }

  framesAt() {
    const D = this.data;
    if (!D) return null;
    const i = this.index(D), q = { view: 0, root: 1, chest: 2, handR: 3, handL: 4 };
    return n => n === 'world' ? T.id() : q[n] !== undefined ? this.view.fr(D, i, q[n]) : this.view.space('handR', { space: n });
  }

  addKey(id, t) {
    const k = this.model.put(id, this.model.sample(id, t, this.framesAt()));
    this.t = t;
    this.select(id, [k], true);
    this.commit('Add key');
  }

  deleteKeys() {
    if (!this.sel.keys.size) return;
    for (const [, l] of this.model.tracks())
      for (const t of l) if (t.keys.some(k => this.sel.keys.has(k))) this.model.remove(t.id, this.sel.keys);
    this.sel.keys = new Set();
    this.commit('Delete keys');
  }

  duplicate() {
    const id = this.sel.track, ks = [...this.sel.keys];
    if (!ks.length) return;
    const t0 = Math.min(...ks.map(k => k.t)),
      o = ks.map(k => {
        const c = structuredClone(k);
        c.t = clamp(this.t + k.t - t0, 0, this.model.move.length);
        return this.model.put(id, c);
      });
    this.select(id, o, true);
    this.commit('Duplicate');
  }

  changeSpace(id, ks, sp) {
    for (const k of ks) {
      const t0 = this.t;
      this.t = k.t;
      this.spotSolve();
      const D = this.data,
        a = this.view.space(id, k),
        W = T.mul(a, { p: k.p, q: Q.euler(...(k.e || [0, 0, 0])) }),
        b = this.view.space(id, { space: sp }),
        L = T.mul(T.inv(b), W);
      if (sp === 'view') delete k.space;
      else k.space = sp;
      k.p = L.p.map(v => Math.round(v * 100) / 100);
      k.e = Q.toEuler(L.q).map(v => Math.round(v * 100) / 100);
      this.t = t0;
    }
  }

  mirror() {
    this.model.move = mirror(this.model.move);
    this.sel = { track: null, keys: new Set() };
    this.commit('Swap left and right');
  }

  live(spot) {
    this.spotSolve();
    this.time.draw();
    this.panel.tick();
    this.redraw();
    this.state();
  }

  commit(label, quiet) {
    if (!this.model.commit(label)) {
      if (!quiet) {
        this.panel.draw();
        this.time.draw();
      }
      return;
    }
    this.changed();
  }

  changed() {
    F.solid(this.model.move);
    this.solve();
    this.panel.draw();
    this.time.draw();
    this.redraw();
    this.state();
  }

  undo(fwd) {
    const at = [...this.sel.keys].map(k => k.t), l = fwd ? this.model.forward() : this.model.back();
    if (!l) return this.say(fwd ? 'Nothing to redo' : 'Nothing to undo');
    const id = this.sel.track, ks = id ? this.model.keys(id).filter(k => at.some(t => Math.abs(t - k.t) < 1e-4)) : [];
    this.sel = { track: id, keys: new Set(ks) };
    this.changed();
    this.say((fwd ? 'Redid: ' : 'Undid: ') + l.toLowerCase());
  }

  // ---- solving ----
  spotSolve() {
    try {
      const m = this.model.move,
        M = bake(this.rig, this.A, m, this.lib, { fps: 60, clear: false, win: [this.t, this.t], pose: this.pose });
      this.spot = { ...pack(M, this.rig, this.pose), t: this.t };
      this.error = null;
    } catch (e) { this.error = e.message; }
  }

  solve() {
    const id = ++this.sid, move = structuredClone(this.model.move), { clips, ...lib } = this.lib;
    this.spotSolve();
    for (const b of this.bakers) {
      const msg = { id, move, lib, stage: b.stage, fps: b.stage === 'quick' ? 30 : 60, clear: b.stage === 'full' };
      if (b.busy) b.next = msg;
      else {
        b.busy = true;
        b.w.postMessage(msg);
      }
    }
    for (const c of this.checkers) c.postMessage({ id });
    const N = Math.round(move.length * 60) + 1;
    this.check = { fps: 60, N, n: 0, hits: new Array(N), done: false, left: this.checkers.length };
    clearTimeout(this.ct);
    this.ct = setTimeout(
      () => this.checkers.forEach((c, part) => c.postMessage({ id, move, lib, part, of: this.checkers.length })),
      120
    );
  }

  baked(b, d) {
    if (d.ready) return;
    b.busy = false;
    if (b.next) {
      b.busy = true;
      b.w.postMessage(b.next);
      b.next = null;
    }
    if (d.id !== this.sid) return;
    if (d.error) {
      this.error = d.error;
      this.say(d.error, true);
      return;
    }
    if (b.stage === 'quick' && this.full?.id === d.id) return;
    this.full = d;
    if (b.stage === 'full') this.spot = null;
    this.redraw();
    this.time.draw();
    this.panel.tick();
    this.state();
  }

  checked(d) {
    if (d.id !== this.sid || !this.check.hits) return;
    for (const x of d.out) {
      if (!this.check.hits[x.i]) this.check.n++;
      this.check.hits[x.i] = x.hits;
    }
    if (d.done && !--this.check.left) this.check.done = true;
    if (d.error) this.say(d.error, true);
    this.time.draw();
    this.state();
    if (!this.playing) this.redraw();
  }

  hitsAt() { return this.check.hits?.[Math.round(this.t * this.check.fps)]; }

  describe(hits) {
    return hits.map(
      x => x.b === 'jump'
        ? `${cap(BONE(x.a))} jumps ${x.turn > 8 ? Math.round(x.turn) + '°' : x.cm.toFixed(1) + ' cm'} in one frame`
        : x.b === 'floor' ? `${cap(partName(x.a))} ${x.deep ? x.deep.toFixed(1) + ' cm ' : ''}under the ground`
        : x.b.startsWith('set:')
          ? `${cap(partName(x.a))} ${x.deep ? 'goes ' + x.deep.toFixed(1) + ' cm into' : 'touches'} the ${x.b.slice(4)}`
        : `${cap(partName(x.a))} touches ${partName(x.b)}`
    );
  }

  nextContact(d = 1) {
    const c = this.check;
    if (!c.hits) return;
    const n = c.N, i0 = Math.round(this.t * c.fps);
    for (let k = 1; k <= n; k++) {
      const i = ((i0 + d * k) % n + n) % n;
      if (c.hits[i]?.length) {
        this.pause();
        this.seek(i / c.fps);
        return;
      }
    }
    this.say(c.done ? 'No contacts in this move' : 'None found so far');
  }

  // ---- time ----
  seek(t) {
    this.t = clamp(t, 0, this.model.move?.length || 0);
    if (!this.playing) {
      this.spot = null;
      if (!this.full) this.spotSolve();
    }
    this.redraw();
    this.time.draw();
    this.state();
    this.panel.tick();
  }

  play() {
    if (this.playing) return this.pause();
    const [a, b] = this.range || [0, this.model.move.length];
    if (this.t >= b - .001 || this.t < a) this.t = a;
    this.playing = true;
    this.spot = null;
    this.sound.wake();
    this.state();
    this.panel.tick();
  }

  pause() {
    if (!this.playing) return;
    this.playing = false;
    this.t = Math.round(this.t * 60) / 60;
    this.redraw();
    this.time.draw();
    this.state();
  }

  frame(now) {
    requestAnimationFrame(n => this.frame(n));
    const dt = Math.min(.1, (now - (this.last || now)) / 1000);
    this.last = now;
    if (this.playing && this.full) {
      const [a, b] = this.range || [0, this.model.move.length], t0 = this.t;
      let t = t0 + dt * this.speed;
      this.sound.beats(this.model.move.events || [], t0, Math.min(t, b), this.speed);
      if (t >= b) {
        if (this.loop) { t = a + (t - b) % Math.max(.05, b - a); } else {
          t = b;
          this.t = t;
          this.pause();
          return;
        }
      }
      this.t = t;
      this.dirtyView = true;
      this.time.draw();
      this.state(true);
    }
    if (this.dirtyView && this.data) {
      this.dirtyView = false;
      this.render();
    }
  }

  redraw() { this.dirtyView = true; }

  row(t, D) {
    const x = clamp(t * D.fps - D.i0, 0, D.N - 1),
      i = Math.floor(x + 1e-4),
      u = x - i,
      n = D.n * 12,
      k = Math.min(D.N - 1, i + 1),
      mix = (a, s, z) => {
        const o = a.slice(i * s + z[0], i * s + z[1]);
        if (u > .02 && k !== i)
          for (let q = 0; q < o.length; q++) o[q] += (a[k * s + z[0] + q] - o[q]) * u;
        return o;
      },
      np = D.parts.length,
      props = [];
    D.parts.forEach((p, q) => {
      if (D.vis[i * np + q])
        props.push({ meshes: [p.mesh], mat: mix(D.pm, np * 12, [q * 12, q * 12 + 12]), id: p.id, kind: p.kind });
    });
    return { mats: mix(D.mats, n, [0, n]), props, i };
  }

  scene(t, D) {
    const row = this.row(t, D), cam = this.view.camera(D, row.i);
    if (this.cam === 'fp') {
      const k = Math.min(D.N - 1, row.i + 1), u = clamp(t * D.fps - D.i0 - row.i, 0, 1);
      if (u > .02) {
        const b = this.view.camera(D, k);
        cam.p = v3.lerp(cam.p, b.p, u);
        cam.q = Q.slerp(cam.q, b.q, u);
        cam.fov = lerp(cam.fov, b.fov, u);
      }
    }
    const V = this.view.fr(D, row.i, 0);
    let flash;
    for (const e of this.model.move.events || [])
      if (e.type === 'fire') {
        const x = t - e.t;
        if (x >= -.001 && x < .034) {
          const s = e.hand || 'r', p = row.props.find(p => D.held[row.i][p.id] === s && this.lib.muzzle[p.kind]);
          if (p) {
            const m = p.mat, q = this.lib.muzzle[p.kind];
            flash = {
              p: [0, 1, 2].map(r => m[r * 4] * q[0] + m[r * 4 + 1] * q[1] + m[r * 4 + 2] * q[2] + m[r * 4 + 3]),
              k: x < .017 ? 1 : .35,
              seed: e.t * 37
            };
          }
        }
      }
    let highlight;
    const hits = !this.playing && !this.clean && this.hitsAt();
    if (hits?.length) {
      highlight = {};
      for (const x of hits)
        for (const n of [x.a, x.b]) highlight[n.includes(':') ? n.split(':')[1] : n] = [.55, .02, .03];
    }
    const L = this.gfx.look,
      look = L.rim
        ? {
          ...L,
          lights: [
            ...L.lights
              .map(q => [Math.abs(q.a[0] - V.p[0]) - q.range, q])
              .sort((a, b) => a[0] - b[0])
              .slice(0, 12 - L.rim.length)
              .map(x => x[1]),
            ...L.rim.map(r => {
              const a = v3.add(V.p, Q.rot(V.q, r.at));
              return { a, b: v3.add(a, [0, 0, 26]), r: r.r, c: r.c, range: r.range };
            })
          ]
        }
        : L;
    return { look, rows: [row], cam, focus: v3.add(V.p, Q.rot(V.q, [30, 0, -20])), view: 0, flash, highlight };
  }

  render() {
    const D = this.data;
    if (!D) return;
    const S = [],
      turn = () => {
        const at = q => this.view.camera(D, clamp(Math.round((this.t + q) * D.fps - D.i0), 0, D.N - 1)),
          a = at(-.009),
          b = at(.009);
        return 2
          * Math.acos(Math.min(1, Math.abs(a.q[0] * b.q[0] + a.q[1] * b.q[1] + a.q[2] * b.q[2] + a.q[3] * b.q[3])))
          * this.gfx.size[0]
          / 1.33;
      },
      n = this.blur && this.cam === 'fp' ? (this.playing ? 5 : clamp(Math.ceil(turn() / 3) | 1, 11, 63)) : 1;
    for (let k = 0; k < n; k++)
      S.push(this.scene(clamp(this.t + (k / Math.max(1, n - 1) - .5) / 55, 0, this.model.move.length), D));
    this.view.cam = this.view.camera(D, this.index(D));
    this.gfx.render(S, { time: this.t });
    this.view.overlay();
  }

  // ---- chrome ----
  state(fast) {
    const m = this.model.move, f = Math.round(this.t * 60);
    $('#clock').textContent = `${this.t.toFixed(2)} s`;
    $('#frame').textContent = `frame ${f}`;
    if (fast) return;
    $('#play').textContent = this.playing ? 'Pause' : 'Play';
    $('#name').textContent = m?.name || this.model.name;
    const d = this.model.dirty;
    $('#saved').textContent = d ? 'Not saved' : 'Saved';
    $('#save').disabled = !d;
    const hits = this.hitsAt(), n = $('#note'), solving = !this.full || this.full.id !== this.sid || this.full.stage !== 'full';
    n.className = hits?.length ? 'bad' : '';
    n.textContent = this.error
      ? this.error
      : hits?.length ? this.describe(hits).slice(0, 2).join(' · ') + (hits.length > 2 ? ` · ${hits.length - 2} more` : '')
      : solving ? 'Solving the body…'
      : this.check.done
        ? (this.check.hits.some(x => x?.length) ? 'Clear here. Press N for the next contact.' : 'Every frame is clear')
      : 'Checking every part…';
  }

  say(s, bad) {
    const e = $('#toast');
    e.textContent = s;
    e.className = 'on' + (bad ? ' bad' : '');
    clearTimeout(this.tt);
    this.tt = setTimeout(() => e.className = '', bad ? 5000 : 1800);
  }

  ask(title, text, yes, no = 'Cancel', body) {
    return new Promise(r => {
      const d = $('#dlg');
      d.replaceChildren(
        h(
          'form',
          { method: 'dialog' },
          h('h2', {}, title),
          text ? h('p', {}, text) : null,
          body || null,
          h(
            'div',
            { class: 'row end' },
            h('button', { value: '', formNoValidate: true }, no),
            h('button', { value: 'ok', class: 'pri' }, yes)
          )
        )
      );
      d.onclose = () => r(d.returnValue === 'ok');
      d.returnValue = '';
      d.showModal();
    });
  }

  async library() {
    const l = await api('/api/moves');
    this.moves = l;
    const el = $('#lib');
    el.replaceChildren(
      ...l.filter(m => !m.file.startsWith('_')).map(
        m => h(
          'button',
          { type: 'button', class: 'mv' + (m.file === this.model.name ? ' on' : ''), onclick: () => this.open(m.file) },
          h('span', { class: 'th', style: m.thumb ? `background-image:url("/moves/${m.file}.jpg?${m.thumb | 0}")` : '' }),
          h(
            'span',
            { class: 'mt' },
            h('b', {}, m.name || m.file),
            h('small', {}, `${m.length} s`),
            h(
              'small',
              { class: m.report ? (m.report.stale ? 'old' : m.report.bad ? 'bad' : 'ok') : 'old' },
              !m.report
                ? 'Not verified'
                : m.report.stale ? 'Changed since last verify'
                : m.report.bad ? `${m.report.bad} of ${m.report.frames} frames touch`
                : `Clean at ${m.report.fps} Hz`
            )
          )
        )
      )
    );
  }

  async run(job, title) {
    if (this.model.dirty) await this.save();
    const el = $('#job'), out = h('pre', {}), st = h('p', {}, 'Working…');
    el.replaceChildren(h('header', {}, h('h2', {}, title), btn('Close', () => el.className = '')), st, out);
    el.className = 'on';
    const r = await fetch('/api/run/' + job, { method: 'POST', body: JSON.stringify({ move: this.model.name }) }),
      rd = r.body.getReader(),
      td = new TextDecoder();
    let s = '';
    for (;;) {
      const { value, done } = await rd.read();
      if (done) break;
      s += td.decode(value, { stream: true });
      out.textContent = s.replace(/\n\[exit \d+\]$/, '');
      out.scrollTop = 1e6;
    }
    const ok = /\[exit 0\]/.test(s);
    st.textContent = ok
      ? (
        job === 'verify'
          ? 'Clean. Nothing touches in any of the tested moments.'
          : job === 'export' ? `Written to exports/${this.model.name}.glb`
          : 'Nothing touches any more. Press Save to keep it, or Undo to go back.'
      )
      : job === 'verify' ? 'Some frames touch. They are listed below and marked red on the timeline.'
      : job === 'solve' && /still touch/.test(s) ? 'Better, but some moments still touch. They need a new pose from you.'
      : job === 'export' && /FAIL/.test(s) ? 'Exported, but some moments touch. They are listed below.'
      : 'This did not finish. The details are below.';
    st.className = ok ? 'ok' : 'bad';
    if (job === 'solve' && /\[exit [01]\]/.test(s)) this.fixed();
    await this.library();
  }

  async fixed() {
    try {
      const f = await api(`/reports/${this.model.name}.fix.json?${Date.now()}`);
      if (!f.move) return;
      this.model.move = f.move;
      this.sel.keys = new Set();
      this.commit('Clear contacts');
    } catch (e) { this.say(e.message, true); }
  }

  async join() {
    // pick moves in order, get one take
    const order = [],
      seq = h('ol', { class: 'seq' }),
      nm = h('input', { type: 'text', required: true, placeholder: 'Search and reload', 'aria-label': 'Name' }),
      all = this.moves.filter(m => !m.file.startsWith('_')),
      len = h('p', {});
    const show = () => {
      seq.replaceChildren(
        ...(
          order.length
            ? order.map(
              (m, i) => h(
                'li',
                {},
                h('span', {}, m.name || m.file),
                h(
                  'button',
                  {
                    type: 'button',
                    'aria-label': `Take out ${m.name}`,
                    onclick: () => {
                      order.splice(i, 1);
                      show();
                    }
                  },
                  'Remove'
                )
              )
            )
            : [h('li', { class: 'none' }, 'Press the moves below in the order they should play.')]
        )
      );
      len.textContent = order.length
        ? `About ${(order.reduce((a, m) => a + m.length, 0) + .3 * (order.length - 1)).toFixed(1)} s. A loop pressed twice runs twice.`
        : '';
    };
    show();
    if (
      !await this.ask(
        'Join moves',
        '',
        'Create take',
        'Cancel',
        h(
          'div',
          { class: 'stack' },
          h('label', { class: 'txt' }, h('span', {}, 'Name'), nm),
          seq,
          h(
            'div',
            { class: 'picks' },
            ...all.map(
              m => h(
                'button',
                {
                  type: 'button',
                  onclick: () => {
                    order.push(m);
                    show();
                  }
                },
                m.name || m.file
              )
            )
          ),
          len
        )
      )
    ) return;
    if (order.length < 2) return this.say('Pick at least two moves', true);
    const name = nm.value.trim() || 'New take',
      id = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'take';
    if (this.moves.some(m => m.file === id)) return this.say('That name is taken', true);
    try {
      const got = {};
      for (const m of order) got[m.file] ||= await api(`/moves/${m.file}.json`);
      const take = joinMoves(order.map(m => ({ move: got[m.file] })), { name });
      await api('/api/move/' + id, { method: 'PUT', body: pretty(take) });
      await this.open(id);
      this.library();
      this.say(`${name}: ${take.length.toFixed(1)} s. Check the hand-overs, then press Verify.`);
    } catch (e) { this.say(e.message, true); }
  }

  async create() {
    const nm = h('input', { type: 'text', required: true, placeholder: 'Rooftop turn', 'aria-label': 'Name' }),
      src = pick(
        [
          ['empty', 'Empty hands'],
          ['pistol', 'A pistol in the right hand'],
          ['copy', 'A copy of ' + (this.model.move?.name || 'this move')]
        ],
        'empty',
        () => {},
        'Start from'
      );
    if (
      !await this.ask(
        'New move',
        '',
        'Create',
        'Cancel',
        h(
          'div',
          { class: 'stack' },
          h('label', { class: 'txt' }, h('span', {}, 'Name'), nm),
          h('label', { class: 'txt' }, h('span', {}, 'Start from'), src)
        )
      )
    ) return;
    const name = nm.value.trim() || 'New move',
      id = name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'move';
    if (this.moves.some(m => m.file === id)) return this.say('That name is taken', true);
    const g = src.value !== 'empty',
      m = src.value === 'copy'
        ? { ...structuredClone(this.model.move), name }
        : {
          name,
          length: 3,
          seed: 1 + Math.floor(Math.random() * 900),
          props: g ? { R: { kind: 'pistol', hand: 'r' } } : {},
          tracks: {
            handR: [{ t: 0, p: g ? [46, 9, -15.5] : [30, 13, -24], e: g ? [6, -1, -8] : [18, -6, -30] }],
            handL: [{ t: 0, p: [30, -13, -25], e: [18, 6, 30] }],
            fingersR: [{ t: 0, pose: g ? 'pistol_ready' : 'relaxed' }],
            fingersL: [{ t: 0, pose: 'relaxed' }]
          },
          events: []
        };
    await api('/api/move/' + id, { method: 'PUT', body: pretty(m) });
    await this.open(id);
    this.library();
  }

  toolbar() {
    const on = (s, f) => $(s).addEventListener('click', f),
      tog = (s, get, set) => {
        const e = $(s), p = () => e.setAttribute('aria-pressed', !!get());
        e.addEventListener('click', () => {
          set(!get());
          p();
          this.redraw();
          this.time.draw();
        });
        this.pressed = (this.pressed || []).concat(p);
        p();
      };
    on('#play', () => this.play());
    on('#save', () => this.save());
    on('#new', () => this.create());
    on('#join', () => this.join());
    on('#verify', () => this.run('verify', 'Full check at 240 Hz'));
    on('#solve', () => this.run('solve', 'Clear contacts'));
    on('#export', () => this.run('export', 'Export GLB'));
    on('#undo', () => this.undo());
    on('#redo', () => this.undo(true));
    on('#next', () => this.nextContact());
    on('#add', () => {
      if (this.sel.track) this.addKey(this.sel.track, this.t);
      else this.say('Pick a track first');
    });
    on('#fit', () => {
      this.time.fitted = false;
      this.time.fit();
      this.time.draw();
    });
    tog('#loop', () => this.loop, v => this.loop = v);
    tog('#blur', () => this.blur, v => this.blur = v);
    tog('#outside', () => this.cam !== 'fp', v => { this.cam = v ? 'out' : 'fp'; });
    tog('#cleanv', () => this.clean, v => this.clean = v);
    tog('#mute', () => this.sound.on, v => this.sound.on = v);
    tog('#curves', () => this.time.mode === 'curves', v => this.time.mode = v ? 'curves' : 'keys');
    tog('#empty', () => this.time.showEmpty, v => this.time.showEmpty = v);
    const g = v => {
      this.view.mode = v;
      $('#gmove').setAttribute('aria-pressed', v === 'move');
      $('#gturn').setAttribute('aria-pressed', v === 'turn');
      this.redraw();
    };
    this.gizmo = g;
    on('#gmove', () => g('move'));
    on('#gturn', () => g('turn'));
    g('move');
    $('#speed').addEventListener('change', e => { this.speed = +e.target.value; });
    $('#env').addEventListener('change', e => {
      F.setEnv(e.target.value);
      this.redraw();
    });
    $('#fov').addEventListener('input', e => {
      this.fov = +e.target.value;
      $('#fovv').textContent = e.target.value + '°';
      this.redraw();
    });
    const sp = $('#split');
    sp.addEventListener('pointerdown', e => {
      sp.setPointerCapture(e.pointerId);
      const y = e.clientY,
        h0 = $('#time').offsetHeight,
        mv = q => {
          document.body.style.setProperty('--th', clamp(h0 + y - q.clientY, 150, innerHeight - 320) + 'px');
        };
      sp.addEventListener('pointermove', mv);
      sp.addEventListener('pointerup', () => sp.removeEventListener('pointermove', mv), { once: true });
    });
  }

  keysDown() {
    addEventListener('keydown', e => {
      const a = document.activeElement,
        tx = a
          && (
            a.tagName === 'INPUT' && a.type !== 'range' && a.type !== 'checkbox'
              || a.tagName === 'SELECT'
              || a.tagName === 'TEXTAREA'
          );
      if ($('#dlg').open || tx) return;
      const c = e.ctrlKey || e.metaKey,
        k = e.key.toLowerCase(),
        M = this.model.move,
        S = f => {
          e.preventDefault();
          f();
        };
      if (!M) return;
      const jump = d => {
        const id = this.sel.track,
          ts = (id ? this.model.keys(id) : []).map(q => q.t),
          n = d > 0 ? ts.find(t => t > this.t + .004) : ts.filter(t => t < this.t - .004).pop();
        if (n !== undefined) {
          this.pause();
          this.seek(n);
          const q = this.keyAt(id);
          this.select(id, q ? [q] : []);
        }
      };
      if (c && k === 'z') S(() => this.undo(e.shiftKey));
      else if (c && k === 'y') S(() => this.undo(true));
      else if (c && k === 's') S(() => this.save());
      else if (c && k === 'd') S(() => this.duplicate());
      else if (c && k === 'a')
        S(() => { if (this.sel.track) this.select(this.sel.track, this.model.keys(this.sel.track).slice()); });
      else if (c && k === 'c') {
        this.clip = [...this.sel.keys].map(q => structuredClone(q));
        this.clipT = this.sel.track;
        if (this.clip.length) this.say(`${this.clip.length} copied`);
      } else if (c && k === 'v')
        S(() => {
          if (!this.clip?.length) return;
          const same = this.model.track(this.sel.track)?.type === this.model.track(this.clipT)?.type
              ? this.sel.track
              : this.clipT,
            t0 = Math.min(...this.clip.map(q => q.t)),
            o = this.clip.map(q => this.model.put(same, { ...structuredClone(q), t: clamp(this.t + q.t - t0, 0, M.length) }));
          this.select(same, o, true);
          this.commit('Paste');
        });
      else if (c) return;
      else if (k === ' ')
        S(() => {
          a?.blur?.();
          this.play();
        });
      else if (k === 'arrowright' || k === 'arrowleft')
        S(() => {
          const d = k === 'arrowright' ? 1 : -1;
          if (e.shiftKey) jump(d);
          else {
            this.pause();
            this.seek(Math.round(this.t * 60 + d) / 60);
          }
        });
      else if (k === 'home') this.seek(0);
      else if (k === 'end') this.seek(M.length);
      else if (k === 'delete' || k === 'backspace') S(() => this.deleteKeys());
      else if (k === 'k') $('#add').click();
      else if (k === 'c') $('#outside').click();
      else if (k === 'v') $('#curves').click();
      else if (k === 'g') this.gizmo('move');
      else if (k === 'r') this.gizmo('turn');
      else if (k === 'n') this.nextContact(e.shiftKey ? -1 : 1);
      else if (k === 'h') $('#cleanv').click();
      else if (k === 'b') $('#blur').click();
      else if (k === 'escape') this.select(this.sel.track, []);
    });
  }
}

const app = window.UI = new App();
app.clipNames = await api('/api/clips').catch(() => []);
await app.library();
const want = decodeURIComponent(location.hash.slice(1));
await app.open(app.moves.some(m => m.file === want) ? want : (app.moves.find(m => m.file === 'reload') || app.moves[0])?.file);
app.ready = true;
