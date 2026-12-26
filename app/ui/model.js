// What can be animated, how each track reads and writes its keys, undo, and evaluation at any time.
import { KINDS } from '../../engine/props.js';
import { Q, T, v3, clamp } from '../../engine/math.js';
import { Curve } from '../../engine/tracks.js';
import { handTarget, STANCE } from '../../engine/bake.js';
export const COL = { x: '#e0785a', y: '#7fb069', z: '#5b9bd5', a: '#e0785a', b: '#7fb069', c: '#5b9bd5', w: '#c9a0dc' };
const vec = (f, l, u, c, step) => l.map(
    (label, i) => ({
      label,
      unit: u,
      color: c[i],
      step,
      get: k => k[f]?.[i] ?? 0,
      set: (k, v) => { (k[f] ||= [0, 0, 0])[i] = v; }
    })
  ),
  one = (f, label, unit, color, step, d = 0) => ({ label, unit, color, step, get: k => k[f] ?? d, set: (k, v) => { k[f] = v; } });
const P3 = l => vec('p', l, 'cm', [COL.x, COL.y, COL.z], .1),
  E3 = vec('e', ['Pitch', 'Yaw', 'Roll'], '°', ['#d98b8b', '#a6c48a', '#8fb7dd'], .5),
  FRU = ['Forward', 'Right', 'Up'];
const PY = [one('pitch', 'Pitch', '°', '#d98b8b', .5), one('yaw', 'Yaw', '°', '#a6c48a', .5)],
  ROLL = one('roll', 'Roll', '°', '#8fb7dd', .5),
  W1 = one('w', 'Strength', '', COL.w, .05, 1);
export const TYPES = {
  lean: { ch: [...P3(FRU), ...PY, ROLL] },
  gaze: { ch: [...PY, W1] },
  torso: { ch: [...PY, ROLL, W1] },
  pump: { ch: [one('v', 'Pulled back', '', COL.x, .05)] },
  hand: { ch: [...P3(FRU), ...E3], pos: true, rot: true },
  foot: { ch: [...P3(FRU), ...E3], pos: true, rot: true },
  turn: { ch: E3, rot: true },
  move: { ch: P3(FRU), pos: true },
  root: { ch: [...P3(FRU), one('yaw', 'Turn', '°', '#a6c48a', 1)], pos: true },
  cam: { ch: [...E3, ...P3(FRU), one('fov', 'Field of view', '°', '#c9a0dc', .5)], rot: true, pos: true },
  elbow: { ch: [one('v', 'Raise', '°', COL.x, 1), one('w', 'Strength', '', COL.w, .05, 1)] },
  shrug: { ch: [one('up', 'Up', 'cm', COL.z, .1), one('fwd', 'Forward', 'cm', COL.x, .1)] },
  knee: { ch: [one('v', 'Outward', '°', COL.y, 1)] },
  fingers: { ch: [] },
  prop: { ch: [] },
  event: { ch: [one('power', 'Power', '×', COL.x, .05, 1)] },
};
export const GROUPS = [
  ['Camera', [['aim', 'Look', 'turn'], ['gaze', 'Eyes end up at', 'gaze'], ['eye', 'Head', 'move'], ['camera', 'Lens', 'cam']]],
  [
    'Body',
    [
      ['root', 'Travel', 'root'], ['tilt', 'Whole body', 'lean'], ['torso', 'Chest to target', 'torso'],
      ['chest', 'Chest', 'turn'], ['neck', 'Neck', 'turn'], ['hips', 'Hips', 'turn']
    ]
  ],
  [
    'Right arm',
    [
      ['handR', 'Right hand', 'hand'], ['fingersR', 'Right fingers', 'fingers'], ['elbowR', 'Right elbow', 'elbow'],
      ['shrugR', 'Right shoulder', 'shrug']
    ]
  ],
  [
    'Left arm',
    [
      ['handL', 'Left hand', 'hand'], ['fingersL', 'Left fingers', 'fingers'], ['elbowL', 'Left elbow', 'elbow'],
      ['shrugL', 'Left shoulder', 'shrug']
    ]
  ],
  [
    'Legs',
    [
      ['footR', 'Right foot', 'foot'], ['kneeR', 'Right knee', 'knee'], ['footL', 'Left foot', 'foot'],
      ['kneeL', 'Left knee', 'knee']
    ]
  ],
];
export const PROP_NAME = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.name]));
export const EASES = [
  ['auto', 'Smooth', 'Eases in and out without overshoot'],
  ['through', 'Flow', 'Passes through at speed'],
  ['hit', 'Hit', 'Arrives fast, stops dead'],
  ['stop', 'Rest', 'Slows to a full stop'],
  ['hold', 'Hold', 'Stays until the next key'],
  ['linear', 'Even', 'Constant speed']
];
export const SPACES = [
  ['view', 'Follows the camera'], ['chest', 'Follows the chest'], ['root', 'Follows the body'], ['world', 'Fixed in the world'],
  ['handR', 'On the right hand'], ['handL', 'On the left hand'], ['gunR', 'On the thing in the right hand'],
  ['gunL', 'On the thing in the left hand']
];
const r2 = v => Math.round(v * 100) / 100;

export function eulerOf(q) {
  const f = Q.rot(q, [1, 0, 0]),
    yaw = Math.atan2(f[1], f[0]) * 180 / Math.PI,
    pitch = Math.asin(clamp(f[2], -1, 1)) * 180 / Math.PI,
    q0 = Q.euler(pitch, yaw, 0),
    r = Q.rot(Q.inv(q0), Q.rot(q, [0, 1, 0])),
    a = Math.atan2(r[2], r[1]) * 180 / Math.PI,
    d = s => 1
      - Math.abs(Q.dot ? Q.dot(Q.euler(pitch, yaw, s * a), q) : Q.euler(pitch, yaw, s * a).reduce((x, y, i) => x + y * q[i], 0));
  return [pitch, yaw, d(1) <= d(-1) ? a : -a];
}

// the same turn, written close to the neighbour's numbers
const near = (e, ref) => {
  const alt = [180 - e[0], e[1] + 180, e[2] + 180],
    w = (x, r) => x + 360 * Math.round((r - x) / 360),
    f = v => v.map((x, i) => w(x, ref[i] || 0)),
    c = v => v.reduce((s, x, i) => s + (x - (ref[i] || 0)) ** 2, 0),
    a = f(e),
    b = f(alt);
  return c(a) <= c(b) + 1e-6 ? a : b;
};

export class Model {
  constructor(lib) {
    this.lib = lib;
    this.undo = [];
    this.redo = [];
    this.subs = [];
    this.move = null;
    this.name = '';
  }

  open(name, move) {
    this.name = name;
    this.move = move;
    this.undo = [];
    this.redo = [];
    this.saved = JSON.stringify(move);
    this.last = this.saved;
  }

  get dirty() { return !!this.move && JSON.stringify(this.move) !== this.saved; }

  tracks() {
    // every row the timeline shows
    const out = GROUPS.map(([g, l]) => [g, l.map(([id, label, type]) => ({ id, label, type, keys: this.keys(id) }))]);
    const pr = Object.entries(this.move.props || {}).map(
      ([id, p]) => ({
        id: 'prop:' + id, label: `${PROP_NAME[p.kind] || p.kind} ${id}`, type: 'prop', keys: p.keys || [],
        fixed: !p.keys && (p.hand || id.toLowerCase())
      })
    );
    if (pr.length) out.push(['Things held', pr]);
    out.push(['Beats', [{ id: 'events', label: 'Shots and impacts', type: 'event', keys: this.move.events || [] }]]);
    return out;
  }

  track(id) {
    for (const [, l] of this.tracks())
      for (const t of l) if (t.id === id) return t;
    return null;
  }

  keys(id) {
    if (id === 'events') return this.move.events ||= [];
    if (id.startsWith('prop:')) return this.move.props[id.slice(5)].keys || [];
    return this.move.tracks[id] || [];
  }

  sort(id) { this.keys(id).sort((a, b) => a.t - b.t); }

  commit(label) {
    const s = JSON.stringify(this.move);
    if (s === this.last) return false;
    this.undo.push([this.last, label]);
    if (this.undo.length > 300) this.undo.shift();
    this.redo = [];
    this.last = s;
    return true;
  }

  step(from, to) {
    const x = from.pop();
    if (!x) return null;
    to.push([this.last, x[1]]);
    this.last = x[0];
    this.move = JSON.parse(x[0]);
    return x[1];
  }

  back() { return this.step(this.undo, this.redo); }
  forward() { return this.step(this.redo, this.undo); }

  // the authored value at a time, in the shape of a key
  sample(id, t, F) {
    const tr = this.track(id), ks = tr.keys, ty = tr.type, base = { t };
    if (ty === 'event') return { t, type: 'fire', hand: 'r', power: 1 };
    if (ty === 'fingers') {
      let k = ks[0];
      for (const x of ks) if (x.t <= t) k = x;
      return { ...base, pose: k ? structuredClone(k.pose) : 'relaxed', ...(k?.mix ? { mix: structuredClone(k.mix) } : {}) };
    }
    if (ty === 'prop') {
      let k = ks[0];
      for (const x of ks) if (x.t <= t) k = x;
      return { ...base, at: k?.at || 'r' };
    }
    if (ty === 'hand') {
      if (!ks.length) return { ...base, p: [40, id === 'handR' ? 12 : -12, -18], e: [6, 0, 0] };
      let k = ks[0];
      for (const x of ks) if (x.t <= t) k = x;
      const sp = k.space || 'view',
        hk = ks.map(x => ({ ...x, space: x.space || 'view', q: x.q || Q.euler(...(x.e || [0, 0, 0])) })),
        fr = F || (() => T.id()),
        V = fr('view'),
        X = T.mul(T.inv(fr(sp)), T.mul(V, handTarget(hk, t, fr)));
      return {
        ...base,
        p: X.p.map(r2),
        e: near(eulerOf(X.q), k.e || [0, 0, 0]).map(r2),
        ...(sp !== 'view' ? { space: sp } : {})
      };
    }
    const ch = TYPES[ty].ch, k = { ...base };
    if (!ks.length) {
      if (ty === 'foot') {
        const d = STANCE[id];
        return { ...base, p: d.p.slice(), e: d.e.slice() };
      }
      for (const c of ch) c.set(k, c.get({}));
      return k;
    }
    const C = new Curve(ks, x => ch.map(c => c.get(x)), ch.length).at(t);
    ch.forEach((c, i) => c.set(k, r2(C[i])));
    return k;
  }

  put(id, key) {
    // add or replace at the same frame
    let ks;
    if (id === 'events') ks = this.move.events ||= [];
    else if (id.startsWith('prop:')) {
      const p = this.move.props[id.slice(5)];
      ks = p.keys ||= [{ t: 0, at: p.hand || id.slice(5).toLowerCase() }];
    } else ks = this.move.tracks[id] ||= [];
    const i = id === 'events' ? -1 : ks.findIndex(k => Math.abs(k.t - key.t) < 1 / 120);
    if (i >= 0) ks[i] = { ...ks[i], ...key, t: ks[i].t };
    else ks.push(key);
    this.sort(id);
    return ks.find(k => k === key || Math.abs(k.t - key.t) < 1 / 120);
  }

  remove(id, set) {
    const ks = this.keys(id);
    for (let i = ks.length - 1; i >= 0; i--) if (set.has(ks[i])) ks.splice(i, 1);
    if (!ks.length && this.move.tracks[id]) delete this.move.tracks[id];
  }
}

// swap left and right
export function mirror(m) {
  const o = structuredClone(m),
    fl = k => {
      if (k.p) k.p[1] = -k.p[1];
      if (k.e) {
        k.e[1] = -k.e[1];
        k.e[2] = -k.e[2];
      }
      if (k.q) k.q = [-k.q[0], k.q[1], -k.q[2], k.q[3]];
      if (k.yaw) k.yaw = -k.yaw;
      if (k.arc) k.arc[1] = -k.arc[1];
      const sw = { handR: 'handL', handL: 'handR', gunR: 'gunL', gunL: 'gunR' };
      if (sw[k.space]) k.space = sw[k.space];
      return k;
    },
    T0 = {};
  for (const [id, ks] of Object.entries(o.tracks)) {
    const n = /R$/.test(id) ? id.slice(0, -1) + 'L' : /L$/.test(id) ? id.slice(0, -1) + 'R' : id;
    T0[n] = ks.map(fl);
  }
  o.tracks = T0;
  const h = { r: 'l', l: 'r' };
  for (const e of o.events || []) {
    if (e.hand) e.hand = h[e.hand];
    else if (e.type === 'fire') e.hand = 'l';
    for (const f of ['p', 'h']) if (e[f]) e[f][1] = -e[f][1];
    if (e.e) {
      e.e[1] = -e.e[1];
      e.e[2] = -e.e[2];
    }
  }
  for (const s of o.set || []) {
    s.at[1] = -s.at[1];
    if (s.yaw) s.yaw = -s.yaw;
  }
  const pr = {};
  for (const [id, p] of Object.entries(o.props || {})) {
    if (p.hand) p.hand = h[p.hand];
    else if (!p.keys && h[id.toLowerCase()]) p.hand = h[id.toLowerCase()];
    if (p.left !== undefined) p.left = !p.left;
    for (const k of p.keys || []) {
      fl(k);
      if (h[k.at]) k.at = h[k.at];
    }
    pr[id] = p;
  }
  o.props = pr;
  return o;
}
