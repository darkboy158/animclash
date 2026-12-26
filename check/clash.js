// Finds the places where an animated character cuts through itself, its clothes or its props.
//
//   const model = readGltf(bytes);
//   const report = checkModel(model, { rate: 240, allow: ['hand*:gun*'] });
//
// The test looks at single moments ("samples"). It does not prove anything about the time between them.
//
// Which crossings are reported? Every pair of triangles that cross goes through these questions:
//   1. Do they share a point? Then they are neighbours in the mesh, and they are skipped.
//   2. Is this contact allowed by the user?
//   3. Is it a joint fold? When an elbow bends, the skin on both sides of the crease meets and overlaps. That is how
//      skinned meshes work. It can only happen near the crease. Two equal tubes that are bent by an angle A overlap up to
//      (thickness / 2) x tan(A / 2) from the joint on each side. So the walk between the two triangles ALONG THE SURFACE
//      of the rest pose is measured and compared with thickness x (0.6 + 1.3 x tan(A / 2)). A is the angle by which the
//      two triangles have turned against each other since the rest pose, and thickness is the thinner of the two places.
//      The extra room is there because real joints are round and blended. The limit is never less than 1.2 and never more
//      than 2.8 times the thickness; the setting `joint` makes all of this larger or smaller. A forearm in the chest is
//      far away along the surface, over the upper arm and the shoulder, so it is reported.
//      Cloth on a limb folds together with it. For two different surfaces the walk goes on the one below, from the place
//      that the cloth covers in the rest pose. There must also really be a crease: the body is bent between the two places
//      by more than 30 degrees, or the mesh is squeezed there to less than half, or the cloth still lies in front of its
//      own patch of skin and has met a neighbouring one. Cloth that sinks into the skin right under it fails this
//      question, so it is reported.
//   4. Did the same two places already cross in the rest pose? Then it is part of the model. It is listed once under "always".
import { Poser } from './pose.js';
import { Surface } from './surface.js';
import { crossings, nearest, ray } from './tree.js';

export const DEFAULTS = { rate: 60, allow: [], rest: 'bind', joint: 1, minDepth: 0 };
const BEND = Math.cos(30 * Math.PI / 180), NEAR = 1.2, FAR = 2.8, GAP = .05, FLOOD = 4000, CONTAINERS = 200;

export class OptionError extends Error { constructor(message) { super(message); this.name = 'OptionError'; } }

/** Checks settings from the command line, a config file or the page, and fills in the defaults. */
export function readOptions(raw = {}) {
  const known = new Set([...Object.keys(DEFAULTS), 'clip', '$schema', 'note']);
  for (const k of Object.keys(raw))
    if (!known.has(k))
      throw new OptionError(`Unknown setting "${k}". Known settings: ${[...Object.keys(DEFAULTS), 'clip'].join(', ')}.`);
  const o = { ...DEFAULTS };
  for (const k in raw) if (raw[k] !== undefined && raw[k] !== null) o[k] = raw[k];
  const number = (k, lo, hi) => {
    o[k] = Number(o[k]);
    if (!(o[k] >= lo && o[k] <= hi)) throw new OptionError(`"${k}" must be a number from ${lo} to ${hi}.`);
  };
  number('rate', 1, 2000);
  number('joint', 0, 10);
  number('minDepth', 0, 1000);
  if (o.rest !== 'bind' && o.rest !== 'file')
    throw new OptionError('"rest" must be "bind" (the pose in which the mesh was bound to its bones) or "file" (the pose stored in the file).');
  if (!Array.isArray(o.allow)) throw new OptionError('"allow" must be a list.');
  o.allow = o.allow.map(readRule);
  return o;
}

/**
 * "hand*:gun*", "hand*:gun*@1" (at most 1 cm deep) or { a, b, depth }. Names may use * and ?. "arm/*" means the bone
 * arm and all bones below it; "Jacket[arm]" means the part of the mesh Jacket that the bone arm moves.
 */
export function readRule(rule) {
  if (typeof rule === 'string') {
    const at = rule.lastIndexOf('@'),
      tail = at > 0 ? rule.slice(at + 1).replace(/\s*cm$/i, '') : '',
      deep = tail !== '' && Number.isFinite(Number(tail)),
      sides = (deep ? rule.slice(0, at) : rule).split(':').map(s => s.trim());
    if (sides.length > 2)
      throw new OptionError(`"${rule}" has more than one ":". When a name itself has a colon, write * in its place, or use { "a": "...", "b": "..." } in a config file.`);
    if (sides.length < 2 || !sides[0] || !sides[1])
      throw new OptionError(`"${rule}" is not a contact. Write two names with ":" between them, such as "hand*:gun*".`);
    rule = { a: sides[0], b: sides[1], ...(deep && { depth: Number(tail) }) };
  }
  const list = x => (Array.isArray(x) ? x : [x]).filter(s => typeof s === 'string' && s), a = list(rule?.a), b = list(rule?.b);
  if (!a.length || !b.length) throw new OptionError(`An allowed contact needs two names, "a" and "b": ${JSON.stringify(rule)}`);
  if (rule.depth !== undefined && rule.depth !== null && !(Number(rule.depth) >= 0))
    throw new OptionError(`"depth" of an allowed contact must be a number of centimetres: ${JSON.stringify(rule)}`);
  return { a, b, ...(rule.depth !== undefined && rule.depth !== null && { depth: Number(rule.depth) }) };
}

export const ruleText = r => `${r.a.join(', ')} : ${r.b.join(', ')}${r.depth === undefined ? '' : ` (up to ${r.depth} cm)`}`;
const glob = s => new RegExp(`^${s.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');

/** The moments at which a clip is tested: evenly spaced, plus the very last one. */
export function sampleTimes(clip, rate) {
  const n = Math.ceil((clip.end - clip.start) * rate - 1e-4), out = [];
  for (let i = 0; i < n; i++) out.push(clip.start + i / rate);
  out.push(clip.end);
  return out;
}

/** Holds one model and tests it at any moment. Everything that is slow is done once, here. */
export class Checker {
  constructor(model, options = {}) {
    this.model = model;
    this.options = readOptions(options);
    this.poser = new Poser(model);
    if (!this.poser.parts.length) throw new OptionError('There is no surface in this file, so there is nothing to test.');
    this.world = new Float64Array(model.nodes.length * 16);
    this.restWorld = this.options.rest === 'bind' ? this.poser.bindWorld() : this.poser.world(null, 0);
    const s = this.surface = new Surface(this.poser, this.restWorld);
    this.parts = s.parts;
    this.X = s.P.slice();
    this.anchors = new Map();
    this.restSides = new Map();
    this.turns = new Map();
    this.creases = new Map();
    this.halves = new Map();
    const k = this.options.joint;
    this.limit = t => FAR * k * s.thickness(t);
    this.kin = s.parts.map((_, i) => s.kin(i, t => NEAR * k * s.thickness(t)));
    this.notes = [...model.notes];
    this.setRules(this.options.allow);
    this.#rest();
    const tall = Math.max(...s.hi.map((h, k) => h - s.lo[k]));
    if (tall > 20 || tall < .05)
      this.notes.push(`By the numbers in the file, the model is ${tall > 1 ? tall.toFixed(0) : tall.toFixed(4)} metres long. If that is wrong, the depths in cm are wrong by the same factor.`);
  }

  /** Replaces the list of allowed contacts. */
  setRules(rules) {
    const { parts } = this, { nodes, meshes, order } = this.model, { bones } = this.surface, wide = nodes.length;
    const marked = text => { // which bones does a name fit? "arm/*" also takes all bones below the arm
      const below = /\/\*$/.test(text), re = glob(below ? text.slice(0, -2) : text), yes = new Uint8Array(wide);
      for (const i of order)
        if ((this.poser.isJoint[i] && re.test(bones[i])) || (below && nodes[i].parent >= 0 && yes[nodes[i].parent])) yes[i] = 1;
      return yes;
    };
    const named = text => {
      const re = glob(text);
      return parts.map(p => [p.label, nodes[p.node].name, meshes[p.mesh].name, p.prim.material].some(n => n && re.test(n)));
    };
    const side = patterns => { // a table with one entry for each part and bone
      const table = new Uint8Array(parts.length * wide);
      for (const text of patterns) {
        const both = /^(.+)\[(.+)\]$/.exec(text), part = named(both ? both[1] : text), bone = marked(both ? both[2] : text);
        parts.forEach((p, i) => {
          for (let b = 0; b < wide; b++)
            if (both ? part[i] && (bone[b] || p.skin < 0) : part[i] || (p.skin >= 0 && bone[b])) table[i * wide + b] = 1;
        });
      }
      return table;
    };
    this.rules = rules.map(readRule)
      .map(rule => ({ rule, a: side(rule.a), b: side(rule.b), limit: rule.depth === undefined ? Infinity : rule.depth / 100 }));
    this.unmatched = this.rules.flatMap(r => {
      const lost = [[r.a, r.rule.a], [r.b, r.rule.b]].filter(([table]) => !table.includes(1))
        .map(([, names]) => names.join(', '));
      return lost.length
        ? [`The allowed contact "${ruleText(r.rule)}" fits nothing in this file: no mesh, material or bone is called ${lost.join(' or ')}.`]
        : [];
    });
  }

  /** 0: no rule. -1: allowed at any depth. Otherwise the number of the rule plus one: allowed up to a depth. */
  #ruleFor(a, b) {
    if (!this.rules.length) return 0;
    const { partOf, boneOf } = this.surface,
      wide = this.model.nodes.length,
      x = partOf[a] * wide + boneOf[a],
      y = partOf[b] * wide + boneOf[b];
    let tag = 0;
    for (let i = 0; i < this.rules.length; i++) {
      const r = this.rules[i];
      if ((r.a[x] && r.b[y]) || (r.a[y] && r.b[x])) {
        if (r.limit === Infinity) return -1;
        if (!tag || r.limit > this.rules[tag - 1].limit) tag = i + 1;
      }
    }
    return tag;
  }

  // ---- question 3: is it a joint fold?
  #fold(a, b) {
    const s = this.surface, sa = s.shellOf[a], sb = s.shellOf[b];
    return sa === sb ? this.#atJoint(a, b) : this.#foldOver(a, b, sb) || this.#foldOver(b, a, sa);
  }

  #atJoint(a, b) { // the reach of a fold, from the angle by which the surface is bent between the two places
    const s = this.surface, d = s.apart(a, b, this.limit), thin = Math.min(s.thickness(a), s.thickness(b)) * this.options.joint;
    if (d <= thin * NEAR) return true;
    if (d > thin * FAR) return false;
    const cos = Math.max(-1, Math.min(1, this.#turn(a, b)));
    return d <= thin * (.6 + 1.3 * Math.sqrt((1 - cos) / Math.max(1e-9, 1 + cos)));
  }

  #foldOver(cloth, body, shell) { // `cloth` covers the place `under` on the surface that `body` belongs to
    const s = this.surface, key = cloth * s.shells.length + shell;
    let under = this.anchors.get(key);
    if (under === undefined) {
      const n = s.anchor(cloth, shell);
      under = n && n.d < s.thickness(n.t) / 2 ? n.t : -1;
      this.anchors.set(key, under);
    }
    if (under < 0 || !this.#atJoint(under, body)) return false;
    return this.#turn(under, body) < BEND
      || this.#creased(cloth)
      || this.#creased(body)
      || (under !== body && this.#inPlace(cloth, under));
  }

  // does the cloth still lie in front of its own patch of skin, at half of the rest distance or more? Then it did not
  // sink in: another patch of skin came to it
  #inPlace(cloth, under) {
    const { F, P } = this.surface, u = F[under * 3] * 3, a = normal(F, P, under), b = normal(F, this.X, under);
    let rest = Infinity, now = Infinity, side = 0;
    for (let k = 0; k < 3; k++) {
      const v = F[cloth * 3 + k] * 3;
      side += (P[v] - P[u]) * a[0] + (P[v + 1] - P[u + 1]) * a[1] + (P[v + 2] - P[u + 2]) * a[2];
    }
    side = Math.sign(side);
    for (let k = 0; k < 3; k++) {
      const v = F[cloth * 3 + k] * 3, X = this.X;
      rest = Math.min(rest, side * ((P[v] - P[u]) * a[0] + (P[v + 1] - P[u + 1]) * a[1] + (P[v + 2] - P[u + 2]) * a[2]));
      now = Math.min(now, side * ((X[v] - X[u]) * b[0] + (X[v + 1] - X[u + 1]) * b[1] + (X[v + 2] - X[u + 2]) * b[2]));
    }
    return rest > 0 && now > rest / 2;
  }

  #turn(a, b) { // cosine of the angle by which two triangles have turned against each other since the rest pose
    const A = this.#turned(a), B = this.#turned(b);
    if (!A || !B) return 1;
    return (A[0] * B[0]
      + A[1] * B[1] + A[2] * B[2]
      + A[3] * B[3] + A[4] * B[4]
      + A[5] * B[5] + A[6] * B[6]
      + A[7] * B[7] + A[8] * B[8]
      - 1) / 2;
  }

  #turned(t) {
    let m = this.turns.get(t);
    if (m === undefined) this.turns.set(t, m = turned(this.surface.F, this.surface.P, this.X, t));
    return m;
  }

  #creased(t) { // is this triangle, or one that touches it, squeezed to less than half of its rest size in one direction?
    let yes = this.creases.get(t);
    if (yes !== undefined) return yes;
    const { fan, fanStart, corner, F, P } = this.surface;
    yes = false;
    for (let k = 0; k < 3 && !yes; k++) {
      const p = corner[t * 3 + k];
      for (let i = fanStart[p]; i < fanStart[p + 1] && !yes; i++) yes = squeeze(F, P, this.X, fan[i]) < .5;
    }
    this.creases.set(t, yes);
    return yes;
  }

  // ---- question 4: did it cross in the rest pose?
  #rest() {
    const s = this.surface, pairs = [], { restTrees: T } = s, touching = new Set();
    this.zones = new Map();
    // A part without a skin or shape keys always keeps its shape: what crosses inside it now crosses at every moment.
    this.stiff = this.parts.map(p => p.skin < 0 && !p.prim.targets.length);
    this.stiffTouch = [];
    for (let i = 0; i < T.length; i++)
      for (let j = i; j < T.length; j++)
        crossings(
          T[i],
          T[j],
          s.point,
          s.eps,
          (a, b) => {
            const pair = this.#shellPair(s.shellOf[a], s.shellOf[b]);
            if (i === j && this.stiff[i] && !touching.has(pair)) this.stiffTouch.push(pair);
            touching.add(pair);
            if (s.shellOf[a] !== s.shellOf[b] || !this.#atJoint(a, b)) pairs.push(a, b, 0);
          },
          i === j ? this.kin[i] : null
        );
    const patches = this.#group(pairs),
      edge = t => s.edge(t),
      middle = (list, f) => { const v = Array.from(list, f).sort((x, y) => x - y); return v[v.length >> 1]; };
    // the crossing line may slide a little when the body moves: a quarter of the thickness, and never less than two
    // triangles
    patches.forEach((p, i) => {
      const slide = Math.min(middle(p.A, t => s.thickness(t)), middle(p.B, t => s.thickness(t))) / 4,
        mark = (triangles, side) => {
          for (const t of s.walk(triangles, Math.max(slide, 2 * middle(triangles, edge))).tris) {
            const z = this.zones.get(t);
            if (z) z.push(side); else this.zones.set(t, [side]);
          }
        };
      mark(p.A, i * 2);
      mark(p.B, i * 2 + 1);
    });
    this.restPatches = this.#join(patches.map(p => this.#finish(p, s.P)));
    this.shellBox = new Float64Array(s.shells.length * 6);
    this.#shellBoxes(s.P);
    this.restInside = new Set();
    const found = [];
    this.#containers = s.shells.filter(S => S.closed).sort((a, b) => Math.abs(b.volume) - Math.abs(a.volume))
      .slice(0, CONTAINERS);
    this.#inside(s.P, T, touching, (S, C) => {
      this.restInside.add(S.id * s.shells.length + C.id);
      found.push(this.#finish({ A: S.triangles, B: C.triangles.subarray(0, 1), n: 0, tag: 0, kind: 'inside' }, s.P));
    });
    this.restPatches.push(...this.#join(found));
  }

  #containers = [];

  #always(a, b) {
    const x = this.zones.get(a);
    if (!x) return false;
    const y = this.zones.get(b);
    if (!y) return false;
    for (const p of x) for (const q of y) if ((p ^ 1) === q) return true;
    return false;
  }

  #shellPair(a, b) { return a < b ? a * this.surface.shells.length + b : b * this.surface.shells.length + a; }

  // ---- one moment
  /** Tests one moment of a clip. Returns { t, patches, allowed }. A patch is one connected place where two parts cross. */
  sample(clip, t) {
    return this.samplePose(this.poser.world(typeof clip === 'number' ? this.model.clips[clip] : clip, t, this.world), t);
  }

  /** The same for any set of world matrices (16 numbers for each node, column by column). */
  samplePose(world, t = 0) {
    const s = this.surface, X = this.X, T = s.trees, pairs = [], touching = new Set(this.stiffTouch);
    let allowed = 0;
    this.turns.clear();
    this.creases.clear();
    this.poser.prepare(world);
    this.parts.forEach((p, i) => { this.poser.place(p, X, p.v0 * 3); T[i].refit(X); });
    const visit = (a, b) => {
      touching.add(this.#shellPair(s.shellOf[a], s.shellOf[b]));
      const tag = this.#ruleFor(a, b);
      if (tag < 0) { allowed++; return; }
      if (this.#always(a, b) || this.#fold(a, b)) return;
      pairs.push(a, b, tag);
    };
    for (let i = 0; i < T.length; i++)
      for (let j = this.stiff[i] ? i + 1 : i; j < T.length; j++)
        crossings(T[i], T[j], s.point, s.eps, visit, i === j ? this.kin[i] : null);
    let patches = this.#group(pairs).map(p => { this.#measure(p); return this.#finish(p, X); });
    patches = this.#join(patches);
    this.#shellBoxes(X);
    this.#inside(X, T, touching, (S, C, deep) => {
      if (this.restInside.has(S.id * s.shells.length + C.id)) return;
      const tag = this.#ruleFor(S.triangles[0], C.triangles[0]);
      if (tag < 0) { allowed++; return; }
      patches.push(this.#finish(
        { A: S.triangles.slice(0, 3000), B: Uint32Array.of(deep.t), n: 0, tag, kind: 'inside', depth: deep.d },
        X
      ));
    });
    const keep = patches.filter(p => !p.tag || (p.depth !== null && p.depth > this.rules[p.tag - 1].limit));
    return { t, patches: this.#join(keep), allowed: allowed + patches.length - keep.length };
  }

  // Sorts crossing pairs into patches. Triangles that share a point form one spot; two spots that cross each other form
  // one patch.
  #group(pairs) {
    const { corner, partOf, boneOf } = this.surface,
      index = new Map(),
      list = [],
      up = [],
      at = new Map(),
      find = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
    const add = t => {
      let i = index.get(t);
      if (i !== undefined) return i;
      i = list.length;
      index.set(t, i);
      list.push(t);
      up.push(i);
      for (let k = 0; k < 3; k++) {
        const p = corner[t * 3 + k], j = at.get(p);
        if (j === undefined) at.set(p, i); else up[find(i)] = find(j);
      }
      return i;
    };
    for (let i = 0; i < pairs.length; i += 3) { add(pairs[i]); add(pairs[i + 1]); }
    const out = new Map();
    for (let i = 0; i < pairs.length; i += 3) {
      let a = pairs[i], b = pairs[i + 1], x = find(index.get(a)), y = find(index.get(b));
      if (x > y || (x === y && (partOf[a] - partOf[b] || boneOf[a] - boneOf[b]) > 0)) {
        let k = x;
        x = y;
        y = k;
        k = a;
        a = b;
        b = k;
      }
      const key = `${x} ${y} ${pairs[i + 2]}`;
      let p = out.get(key);
      if (!p) out.set(key, p = { A: new Set(), B: new Set(), n: 0, tag: pairs[i + 2], kind: 'crossing' });
      p.A.add(a);
      p.B.add(b);
      p.n++;
    }
    return [...out.values()].map(p => ({ ...p, A: Uint32Array.from(p.A), B: Uint32Array.from(p.B) }));
  }

  // Names the two sides and puts them in a fixed order.
  #finish(p, X) {
    const { partOf, boneOf, F } = this.surface,
      count = T => {
        const m = new Map();
        for (const t of T) m.set(boneOf[t], (m.get(boneOf[t]) || 0) + 1);
        return [...m].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
      };
    let a = partOf[p.A[0]], b = partOf[p.B[0]], x = count(p.A), y = count(p.B), { A, B } = p;
    const at = [0, 0, 0];
    if (p.kind !== 'inside' && (a > b || (a === b && x[0][0] > y[0][0]))) { [a, b, x, y, A, B] = [b, a, y, x, B, A]; }
    for (const t of A) for (let k = 0; k < 9; k++) at[k % 3] += X[F[t * 3 + (k / 3 | 0)] * 3 + k % 3] / (A.length * 3);
    return {
      kind: p.kind,
      a,
      b,
      A,
      B,
      bonesA: x,
      bonesB: y,
      n: p.n,
      tag: p.tag,
      depth: p.depth ?? null,
      at,
      wet: p.wet || null
    };
  }

  // Patches between the same two parts are one when the same bones meet, or when they share the piece that is on the
  // wrong side (in at the front, out at the back).
  #join(list) {
    if (list.length < 2) return list;
    const up = list.map((_, i) => i),
      find = i => { while (up[i] !== i) i = up[i]; return i; },
      seen = new Map(),
      link = (key, i) => { const j = seen.get(key); if (j === undefined) seen.set(key, i); else up[find(i)] = find(j); };
    list.forEach((p, i) => {
      const parts = `${p.a} ${p.b} ${p.tag}`;
      link(`${parts} b ${p.bonesA[0][0]} ${p.bonesB[0][0]}`, i);
      if (p.wet) for (const v of p.wet) link(`${parts} v ${v}`, i);
    });
    const out = new Map(), pour = (m, n) => { for (const [k, c] of n) m.set(k, (m.get(k) || 0) + c); };
    list.forEach((p, i) => {
      const r = find(i), q = out.get(r);
      if (!q) { out.set(r, { p: { ...p }, more: null }); return; }
      // A mesh made of many loose pieces has thousands of patches in one group, so they are poured together, not copied.
      const m = q.more ??= {
          A: new Set(q.p.A),
          B: new Set(q.p.B),
          bonesA: new Map(q.p.bonesA),
          bonesB: new Map(q.p.bonesB),
          wet: q.p.wet ? [...q.p.wet] : null
        },
        size = m.A.size,
        more = p.A.length;
      q.p.at = q.p.at.map((v, k) => (v * size + p.at[k] * more) / (size + more));
      for (const t of p.A) m.A.add(t);
      for (const t of p.B) m.B.add(t);
      pour(m.bonesA, p.bonesA);
      pour(m.bonesB, p.bonesB);
      q.p.n += p.n;
      if (p.kind === 'crossing') q.p.kind = 'crossing';
      if (p.depth !== null) q.p.depth = Math.max(q.p.depth ?? 0, p.depth);
      if (p.wet) { m.wet ??= []; for (const v of p.wet) m.wet.push(v); }
    });
    const most = m => [...m].sort((x, y) => y[1] - x[1] || x[0] - y[0]);
    return [...out.values()].map(({ p, more: m }) => m ? {
      ...p,
      A: Uint32Array.from(m.A),
      B: Uint32Array.from(m.B),
      bonesA: most(m.bonesA),
      bonesB: most(m.bonesB),
      wet: m.wet
    } : p);
  }

  // ---- depth
  // A corner of the mesh is on the wrong side when it is behind a surface that it was in front of in the rest pose, or
  // the other way round. From the crossing triangles, all wrong corners that are connected are visited.
  // The depth is the largest distance from one of them to the other surface. It is measured both ways (A in B, B in A)
  // and the larger one is kept.
  #measure(p) {
    const s = this.surface, sa = s.shellOf[p.A[0]], sb = s.shellOf[p.B[0]];
    let half = null;
    if (sa === sb) half = this.#halves(p, sa);
    const x = this.#sink(p.A, sb, half, 2), y = this.#sink(p.B, sa, half, 1);
    p.depth = x.depth === null && y.depth === null ? null : Math.max(x.depth ?? 0, y.depth ?? 0);
    p.wet = [...x.wet, ...y.wet];
  }

  #sink(triangles, shell, half, other) {
    const s = this.surface,
      { corner, webStart, webTo } = s,
      X = this.X,
      trees = s.shells[shell].parts.map(i => s.trees[i]),
      seen = new Set(),
      queue = [],
      accept = half ? t => s.shellOf[t] === shell && half[t] === other : t => s.shellOf[t] === shell,
      wet = [];
    let depth = null, front = 0, behind = 0;
    for (const t of triangles)
      for (let k = 0; k < 3; k++) { const v = corner[t * 3 + k]; if (!seen.has(v)) { seen.add(v); queue.push(v); } }
    for (let i = 0; i < queue.length && i < FLOOD; i++) {
      const v = queue[i], n = this.#side(trees, X, X[v * 3], X[v * 3 + 1], X[v * 3 + 2], accept, half, other);
      if (!n.side) continue;
      const before = half ? (s.shells[shell].inverted ? -1 : 1) : this.#restSide(v, shell);
      if (!before) { if (n.side > 0) front = Math.max(front, n.d); else behind = Math.max(behind, n.d); continue; }
      if (n.side === before) continue;
      wet.push(v);
      if (depth === null || n.d > depth) depth = n.d;
      for (let e = webStart[v]; e < webStart[v + 1]; e++) {
        const q = webTo[e];
        if (!seen.has(q)) { seen.add(q); queue.push(q); }
      }
    }
    if (depth === null && front > 0 && behind > 0) depth = Math.min(front, behind);
    return { depth, wet };
  }

  #restSide(v, shell) {
    const s = this.surface, key = v * s.shells.length + shell;
    let r = this.restSides.get(key);
    if (r === undefined) {
      r = this.#side(
        s.shells[shell].parts.map(i => s.restTrees[i]),
        s.P,
        s.P[v * 3],
        s.P[v * 3 + 1],
        s.P[v * 3 + 2],
        t => s.shellOf[t] === shell,
        null,
        0
      ).side;
      if (!r && s.hollow(shell))
        r = (s.around(shell, s.P[v * 3], s.P[v * 3 + 1], s.P[v * 3 + 2]) > .5) === s.shells[shell].inverted ? 1 : -1;
      this.restSides.set(key, r);
    }
    return r;
  }

  // Distance to a surface, and the side: 1 in front, -1 behind, 0 when the nearest place is an open border, where
  // "side" has no meaning.
  #side(trees, X, x, y, z, accept, half, other) {
    let hit = null;
    for (const tree of trees) {
      const n = nearest(tree, x, y, z, hit ? hit.d : Infinity, accept);
      if (n.t >= 0) hit = { ...n };
    }
    if (!hit) return { d: 0, side: 0 };
    const s = this.surface,
      { corner, fan, fanStart } = s,
      t = hit.t,
      w = [hit.u, hit.v, hit.w],
      on = w.map(q => q > 1e-6),
      k = on.filter(Boolean).length;
    let n;
    if (k === 3) n = normal(s.F, X, t); else {
      const c = [0, 1, 2].filter(i => on[i]).map(i => corner[t * 3 + i]);
      n = [0, 0, 0];
      let count = 0;
      for (let i = fanStart[c[0]]; i < fanStart[c[0] + 1]; i++) {
        const u = fan[i], here = [corner[u * 3], corner[u * 3 + 1], corner[u * 3 + 2]];
        if (k === 2 && !here.includes(c[1])) continue;
        if (half && half[u] !== other) return { d: hit.d, side: 0 };
        count++;
        const m = normal(s.F, X, u), g = k === 2 ? 1 : angle(s.F, X, u, here.indexOf(c[0]));
        n[0] += m[0] * g;
        n[1] += m[1] * g;
        n[2] += m[2] * g;
      }
      if (k === 2 ? count < 2 : s.border[c[0]]) return { d: hit.d, side: 0 };
    }
    const dot = (x - hit.x) * n[0] + (y - hit.y) * n[1] + (z - hit.z) * n[2];
    return { d: hit.d, side: Math.abs(dot) < s.eps * 1e-3 ? 0 : dot > 0 ? 1 : -1 };
  }

  // One surface that crosses itself: cut it in two halves, by which of the two bones is nearer along the surface.
  #halves(p, shell) {
    const s = this.surface,
      top = T => {
        const m = new Map();
        for (const t of T) m.set(s.boneOf[t], (m.get(s.boneOf[t]) || 0) + 1);
        return [...m].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
      },
      x = top(p.A),
      y = top(p.B),
      same = x === y,
      key = `${shell} ${x} ${y}`;
    if (!same && this.halves.has(key)) return this.halves.get(key);
    const half = new Uint8Array(s.triangles),
      dist = new Float32Array(s.triangles).fill(Infinity),
      of = b => s.shells[shell].triangles.filter(t => s.boneOf[t] === b);
    let w = s.walk(same ? p.A : of(x), Infinity);
    for (const t of w.tris) { dist[t] = w.dist[t]; half[t] = 1; }
    w = s.walk(same ? p.B : of(y), Infinity);
    for (const t of w.tris) if (w.dist[t] < dist[t]) half[t] = 2;
    if (!same) { this.halves.set(key, half); this.halves.set(`${shell} ${y} ${x}`, half.map(h => h && 3 - h)); }
    return half;
  }

  // ---- a piece that is completely inside another one crosses nothing, so the triangle test cannot see it
  #shellBoxes(X) {
    const { corner, shellOf, triangles } = this.surface, B = this.shellBox;
    for (let i = 0; i < B.length; i++) B[i] = i % 6 < 3 ? Infinity : -Infinity;
    for (let t = 0; t < triangles; t++) {
      const o = shellOf[t] * 6;
      for (let k = 0; k < 3; k++) {
        const v = corner[t * 3 + k] * 3;
        for (let c = 0; c < 3; c++) {
          const q = X[v + c];
          if (q < B[o + c]) B[o + c] = q;
          if (q > B[o + 3 + c]) B[o + 3 + c] = q;
        }
      }
    }
  }

  #inside(X, trees, touching, found) {
    const s = this.surface, B = this.shellBox, tiny = s.size * 1e-5;
    for (const C of this.#containers) {
      const o = C.id * 6;
      for (const S of s.shells) {
        const i = S.id * 6;
        if (S === C
          || B[i] < B[o]
          || B[i + 1] < B[o + 1]
          || B[i + 2] < B[o + 2]
          || B[i + 3] > B[o + 3]
          || B[i + 4] > B[o + 4]
          || B[i + 5] > B[o + 5])
          continue;
        if (B[i + 3] - B[i] + B[i + 4] - B[i + 1] + B[i + 5] - B[i + 2] < tiny)
          continue; // shrunk to nothing: the usual way to hide a prop
        if (touching.has(this.#shellPair(S.id, C.id))) continue;
        const v = S.points[0] * 3;
        if (!this.#contains(C, trees, X[v], X[v + 1], X[v + 2])) continue;
        const deep = { d: 0, t: C.triangles[0] }, step = Math.max(1, Math.floor(S.points.length / 200));
        for (let q = 0; q < S.points.length; q += step) {
          const p = S.points[q] * 3;
          let best = Infinity, tri = -1;
          for (const k of C.parts) {
            const n = nearest(trees[k], X[p], X[p + 1], X[p + 2], best, t => s.shellOf[t] === C.id);
            if (n.t >= 0) { best = n.d; tri = n.t; }
          }
          if (best > deep.d && best < Infinity) { deep.d = best; deep.t = tri; }
        }
        found(S, C, deep);
      }
    }
  }

  // counts how often a ray leaves and enters; three rays vote, so that one unlucky ray along an edge does not decide
  #contains(C, trees, x, y, z) {
    const s = this.surface;
    let votes = 0;
    for (const [dx, dy, dz] of [
      [.5377, .7341, .4148],
      [-.6892, .3127, -.6537],
      [.2219, -.8413, .4929]
    ]) {
      let sum = 0;
      for (const k of C.parts)
        ray(trees[k], x, y, z, dx, dy, dz, Infinity, (d, t, facing) => {
          if (s.shellOf[t] === C.id) sum += facing > 0 ? 1 : -1;
        });
      if (sum !== 0) votes++;
    }
    return votes >= 2;
  }

  // ---- words for the report
  part(i) {
    const p = this.parts[i];
    return {
      name: p.label,
      mesh: this.model.meshes[p.mesh].name,
      material: p.prim.material,
      triangles: p.triangles,
      vertices: p.count,
      skinned: p.skin >= 0
    };
  }

  side(i, bones) {
    const p = this.parts[i],
      all = bones.reduce((s, b) => s + b[1], 0),
      names = bones.filter(b => b[1] >= all * .05).slice(0, 12).map(b => this.surface.bones[b[0]]);
    return {
      part: p.label,
      material: p.prim.material || undefined,
      bone: names[0],
      bones: names,
      ...(p.skin < 0 && { rigid: true })
    };
  }

  describe() {
    const s = this.surface,
      always = this.restPatches.map(p => ({
        kind: p.kind,
        a: this.side(p.a, p.bonesA),
        b: this.side(p.b, p.bonesB),
        at: p.at.map(round),
        triangles: p.A.length + (p.kind === 'inside' ? 0 : p.B.length)
      }));
    return {
      triangles: s.triangles,
      vertices: s.vertices,
      size: s.hi.map((h, k) => round(h - s.lo[k])),
      parts: this.parts.map((_, i) => this.part(i)),
      clips: this.model.clips.map(c => ({ name: c.name, start: round(c.start), end: round(c.end) })),
      always,
      notes: [...this.notes, ...this.unmatched]
    };
  }
}

const round = x => Math.round(x * 1e4) / 1e4;

function normal(F, X, t) {
  const a = F[t * 3] * 3,
    b = F[t * 3 + 1] * 3,
    c = F[t * 3 + 2] * 3,
    ux = X[b] - X[a],
    uy = X[b + 1] - X[a + 1],
    uz = X[b + 2] - X[a + 2],
    vx = X[c] - X[a],
    vy = X[c + 1] - X[a + 1],
    vz = X[c + 2] - X[a + 2],
    x = uy * vz - uz * vy,
    y = uz * vx - ux * vz,
    z = ux * vy - uy * vx,
    l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

function angle(F, X, t, k) {
  const a = F[t * 3 + k] * 3,
    b = F[t * 3 + (k + 1) % 3] * 3,
    c = F[t * 3 + (k + 2) % 3] * 3,
    u = [X[b] - X[a], X[b + 1] - X[a + 1], X[b + 2] - X[a + 2]],
    v = [X[c] - X[a], X[c + 1] - X[a + 1], X[c + 2] - X[a + 2]],
    l = Math.hypot(...u) * Math.hypot(...v);
  return l ? Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / l))) : 0;
}

// How a triangle has turned from pose P to pose X, as a 3 x 3 matrix.
function turned(F, P, X, t) {
  const A = frame(F, P, t), B = frame(F, X, t);
  if (!A || !B) return null;
  const m = new Float64Array(9);
  for (let r = 0; r < 3; r++)
    for (let c = 0; c < 3; c++) m[r * 3 + c] = B[r] * A[c] + B[3 + r] * A[3 + c] + B[6 + r] * A[6 + c];
  return m;
}

function frame(F, X, t) {
  const a = F[t * 3] * 3, b = F[t * 3 + 1] * 3, n = normal(F, X, t);
  let x = X[b] - X[a], y = X[b + 1] - X[a + 1], z = X[b + 2] - X[a + 2];
  const l = Math.hypot(x, y, z);
  if (!l || !(n[0] || n[1] || n[2])) return null;
  x /= l;
  y /= l;
  z /= l;
  return [x, y, z, n[0], n[1], n[2], n[1] * z - n[2] * y, n[2] * x - n[0] * z, n[0] * y - n[1] * x];
}

// The smallest stretch of a triangle between two poses: 1 is unchanged, .5 is squeezed to half in one direction.
function squeeze(F, P, X, t) {
  const a = F[t * 3] * 3,
    b = F[t * 3 + 1] * 3,
    c = F[t * 3 + 2] * 3,
    sides = Q => {
      const ux = Q[b] - Q[a],
        uy = Q[b + 1] - Q[a + 1],
        uz = Q[b + 2] - Q[a + 2],
        vx = Q[c] - Q[a],
        vy = Q[c + 1] - Q[a + 1],
        vz = Q[c + 2] - Q[a + 2];
      return [ux * ux + uy * uy + uz * uz, ux * vx + uy * vy + uz * vz, vx * vx + vy * vy + vz * vz];
    };
  const [p, q, r] = sides(P), [x, y, z] = sides(X), det = p * r - q * q;
  if (!(det > 0)) return 1;
  const trace = (r * x - 2 * q * y + p * z) / det, area = (x * z - y * y) / det;
  return Math.sqrt(Math.max(0, trace / 2 - Math.sqrt(Math.max(0, trace * trace / 4 - area))));
}

/**
 * Joins the patches of all samples into clashes: something that starts, gets worse, and ends.
 * @param {Checker} checker @param {{name:string,start:number,end:number}} clip @param
 * {{t:number,patches:object[],allowed:number}[]} samples in order of time
 */
export function joinSamples(checker, clip, samples, rate) {
  const all = [],
    up = [],
    find = i => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; },
    last = new Map(),
    gap = Math.max(GAP, 2.5 / rate);
  samples.forEach((s, i) => {
    for (const p of s.patches) {
      const id = all.length, parts = `${p.a} ${p.b} ${p.tag}`;
      all.push({ p, i });
      up.push(id);
      const link = key => {
        const j = last.get(key);
        if (j !== undefined && s.t - samples[all[j].i].t <= gap) up[find(id)] = find(j);
        last.set(key, id);
      };
      link(`${parts} ${p.bonesA[0][0]} ${p.bonesB[0][0]}`);
      for (const t of p.A) link(`${parts} t${t}`);
      if (p.a === p.b || p.kind !== 'inside') for (const t of p.B) link(`${parts} t${t}`);
    }
  });
  const groups = new Map();
  all.forEach((x, id) => { const r = find(id); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(x); });
  const clashes = [...groups.values()].map(list => {
    const moments = new Map();
    for (const { p, i } of list) {
      const m = moments.get(i) || { i, n: 0, depth: null, patches: [] };
      m.n += p.n;
      if (p.depth !== null) m.depth = Math.max(m.depth ?? 0, p.depth);
      m.patches.push(p);
      moments.set(i, m);
    }
    const time = [...moments.values()].sort((a, b) => a.i - b.i),
      worst = time.reduce((w, m) =>
        (m.depth ?? 0) > (w.depth ?? 0) || ((m.depth ?? 0) === (w.depth ?? 0) && m.n > w.n) ? m : w),
      add = k => {
        const o = new Map();
        for (const { p } of list) for (const [b, c] of p[k]) o.set(b, (o.get(b) || 0) + c);
        return [...o].sort((x, y) => y[1] - x[1] || x[0] - y[0]);
      };
    const size = worst.patches.reduce((s, p) => s + p.A.length, 0),
      at = [0, 1, 2].map(k => worst.patches.reduce((s, p) => s + p.at[k] * p.A.length, 0) / size),
      { p } = list[0];
    return {
      kind: list.every(x => x.p.kind === 'inside') ? 'inside' : 'crossing',
      from: round(samples[time[0].i].t),
      to: round(samples[time[time.length - 1].i].t),
      worst: round(samples[worst.i].t),
      worstSample: worst.i,
      a: checker.side(p.a, add('bonesA')),
      b: checker.side(p.b, add('bonesB')),
      at: at.map(round),
      triangles: worst.patches.reduce((s, p) => s + p.A.length + (p.kind === 'inside' ? 0 : p.B.length), 0),
      depthCm: worst.depth === null ? null : Math.round(worst.depth * 1e4) / 100,
      samples: time.length,
    };
  }).filter(c => c.depthCm === null || c.depthCm >= checker.options.minDepth)
    .sort((a, b) => (b.depthCm ?? 0) - (a.depthCm ?? 0) || b.triangles - a.triangles || a.from - b.from);
  // One arm in one chest can be several pairs of surfaces (skin, sleeve, jacket). Clashes at the same time and place
  // get the same `event` number.
  const near = checker.surface.size * .08,
    event = clashes.map((_, i) => i),
    top = i => { while (event[i] !== i) i = event[i]; return i; },
    places = clashes.map(c => c.at);
  for (let i = 0; i < clashes.length && clashes.length < 3000; i++)
    for (let j = i + 1; j < clashes.length; j++)
      if (clashes[i].from <= clashes[j].to
        && clashes[j].from <= clashes[i].to
        && Math.hypot(...places[i].map((v, k) => v - places[j][k])) < near) {
        const a = top(i), b = top(j);
        event[Math.max(a, b)] = Math.min(a, b);
      }
  const number = new Map();
  clashes.forEach((c, i) => {
    const e = top(i);
    if (!number.has(e)) number.set(e, number.size + 1);
    c.id = i + 1;
    c.event = number.get(e);
  });
  const allowed = samples.reduce((s, x) => s + (x.allowed ? 1 : 0), 0);
  return {
    name: clip.name,
    start: round(clip.start),
    end: round(clip.end),
    rate,
    samples: samples.length,
    allowedSamples: allowed,
    events: number.size,
    clashes
  };
}

/** Picks clips by name (with * and ?), or all of them. */
export function pickClips(model, name) {
  if (!model.clips.length) throw new OptionError('This file has no animation clip, so there is nothing to test over time.');
  if (!name) return model.clips;
  const re = glob(name), found = model.clips.filter(c => re.test(c.name));
  if (!found.length)
    throw new OptionError(`There is no clip called "${name}". This file has: ${model.clips.map(c => `"${c.name}"`).join(', ')}.`);
  return found;
}

export const makeReport = (checker, clips, file) => ({
  tool: 'animclash',
  format: 1,
  file,
  settings: { ...checker.options, allow: checker.rules.map(r => r.rule) },
  model: checker.describe(),
  clips
});

/** Tests a whole model on one thread. Use checkFile() from node.mjs for several threads. */
export function checkModel(model, options = {}, progress) {
  const { clip: name, ...rest } = options,
    clips = pickClips(model, name),
    checker = new Checker(model, rest),
    { rate } = checker.options,
    out = [];
  for (const clip of clips) {
    const times = sampleTimes(clip, rate);
    out.push(joinSamples(
      checker,
      clip,
      times.map((t, i) => { progress?.(clip.name, i + 1, times.length); return checker.sample(clip, t); }),
      rate
    ));
  }
  return makeReport(checker, out, '');
}
