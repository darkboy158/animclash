// Joins moves into one continuous take. Every track is carried over; the gap between two moves is solved like any
// other moment,
// so the hands, the guns and the cloth are kept apart through the transition as well.
import { v3, Q } from './math.js';
import { moveSet } from './setpieces.js';
const copy = o => JSON.parse(JSON.stringify(o)), r3 = v => Math.round(v * 1000) / 1000, two = ['r', 'l'];
const REST = {
  aim: { e: [0, 0, 0] }, eye: { p: [0, 0, 0] }, chest: { e: [0, 0, 0] }, hips: { e: [0, 0, 0] },
  camera: { e: [0, 0, 0], p: [0, 0, 0], fov: 0 }, kneeR: { v: 0 }, kneeL: { v: 0 }, shrugR: { up: 0, fwd: 0 },
  shrugL: { up: 0, fwd: 0 }, elbowR: { v: 0, w: 0 }, elbowL: { v: 0, w: 0 }, footR: { p: [-14, 17, 0], e: [0, 24, 0] },
  footL: { p: [16, -14, 0], e: [0, -8, 0] }, fingersR: { pose: 'relaxed' }, fingersL: { pose: 'relaxed' },
  handR: { p: [18, 26, -58], e: [-55, 0, 0] }, handL: { p: [18, -26, -58], e: [-55, 0, 0] }
};
const HOLDS = /^(hand|fingers)/; // these keep their last value until the next move takes over

// where a looping track is at its seam: between its last key and its first
function seam(ks, L) {
  const a = ks[ks.length - 1], b = ks[0];
  if (b.t < 1e-6 || a.t > L - 1e-6) return null;
  const plain = k => (k.space || 'view') === (a.space || 'view') && !k.pin && !k.q && !k.pose;
  if (!plain(a) || !plain(b)) return null;
  const x = (L - a.t) / (b.t + L - a.t), u = x * x * (3 - 2 * x), o = { ...copy(a), ease: 'through' };
  delete o.t;
  for (const f in a)
    if (f in b) {
      if (Array.isArray(a[f])) o[f] = a[f].map((v, i) => r3(v + (b[f][i] - v) * u));
      else if (typeof a[f] === 'number' && f !== 'raw' && f !== 't') o[f] = r3(a[f] + (b[f] - a[f]) * u);
    }
  return o;
}

// a looping move played n times becomes a plain stretch of keys
function unroll(m, n = 1) {
  if (!m.loop) return copy(m);
  const L = m.length,
    o = copy(m),
    rep = a => Array.from(
      { length: n },
      (_, i) => a.filter(k => k.t < L - 1e-6).map(k => ({ ...copy(k), t: k.t + i * L }))
    ).flat().concat(a.filter(k => k.t < 1e-6).map(k => ({ ...copy(k), t: n * L })));
  for (const k in o.tracks) {
    const ks = o.tracks[k].slice().sort((a, b) => a.t - b.t), z = ks.length > 1 && seam(ks, L);
    o.tracks[k] = rep(ks);
    if (z) {
      o.tracks[k].unshift({ t: 0, ...copy(z) });
      o.tracks[k].push({ t: n * L, ...copy(z) });
    }
  }
  o.events = Array.from({ length: n }, (_, i) => (m.events || []).map(e => ({ ...copy(e), t: e.t + i * L }))).flat();
  o.length = n * L;
  delete o.loop;
  for (const b of o.body?.clips || []) {
    b.t0 = 0;
    b.t1 = n * L;
    b.fit = L;
  }
  return o;
}

// what a hand holds at the start or the end of a move
const held = (m, s, end) => {
  for (const [id, pr] of Object.entries(m.props || {})) {
    if (pr.part) continue;
    const ks = pr.keys || [{ t: 0, at: pr.hand || id.toLowerCase() }], k = end ? ks[ks.length - 1] : ks[0];
    if (k.at === s && !k.hide) return pr.kind;
  }
  return null;
};

const handOf = (m, id) => {
  const pr = m?.props?.[id];
  if (!pr) return null;
  if (pr.of) return handOf(m, pr.of);
  const k = (pr.keys || [{ at: pr.hand || id.toLowerCase() }])[0].at;
  return k;
};

// beside the hip, out of frame
const HOLSTER = s => ({ space: 'chest', p: [1, s === 'r' ? 22.5 : -22.5, -26], e: [-64, 0, s === 'r' ? -16 : 16] });
const dist = (a, b) => a && b && (a.space || 'view') === 'view' && (b.space || 'view') === 'view' ? v3.dist(a.p, b.p) : 30;

export function joinMoves(list, { name = 'Joined take', gap, seed = 1 } = {}) {
  // list: [{ move, times?, gap? }]
  // the same loop picked twice in a row simply runs on; magazines get one name, whoever made the move
  list = list.reduce(
    (o, x) => {
      const p = o[o.length - 1];
      if (p && x.move.loop && p.move === x.move) p.times = (p.times || 1) + (x.times || 1);
      else o.push({ ...x });
      return o;
    },
    []
  );
  for (const x of list) {
    const ps = x.move.props || {}, ren = {};
    for (const [id, pr] of Object.entries(ps))
      if (pr.part && pr.kind === 'mag' && id === 'M' + pr.of && !ps[pr.of + 'M']) ren[id] = pr.of + 'M';
    if (Object.keys(ren).length) {
      x.move = copy(x.move);
      x.move.props = Object.fromEntries(Object.entries(x.move.props).map(([id, pr]) => [ren[id] || id, pr]));
      for (const pr of Object.values(x.move.props))
        for (const k of pr.keys || []) if (ren[k.at]) k.at = ren[k.at];
    }
  }
  // another kind of gun in the same hand becomes a second gun of its own: the first is put away, the other drawn
  {
    const seen = {};
    for (const x of list) {
      const ps = x.move.props || {}, ren = {};
      for (const [id, pr] of Object.entries(ps))
        if (!pr.part && seen[id] && seen[id] !== pr.kind) {
          const free = [id + '2', 'X1', 'X2'].find(n => (!seen[n] || seen[n] === pr.kind) && !ps[n]);
          if (free) ren[id] = free;
        }
      if (Object.keys(ren).length) {
        for (const [id, pr] of Object.entries(ps)) if (pr.part && ren[pr.of]) ren[id] = ren[pr.of] + 'M';
        const was = x.move;
        x.move = copy(was);
        x.move.props = Object.fromEntries(Object.entries(x.move.props).map(([id, pr]) => [ren[id] || id, pr]));
        for (const [id, pr] of Object.entries(x.move.props)) {
          if (ren[pr.of]) pr.of = ren[pr.of];
          if (!pr.part && !pr.keys && !pr.hand) pr.hand = Object.keys(ren).find(k => ren[k] === id)?.[0].toLowerCase();
          for (const k of pr.keys || []) if (ren[k.at]) k.at = ren[k.at];
        }
      }
      for (const [id, pr] of Object.entries(x.move.props || {})) seen[id] ||= pr.kind;
    }
  }
  const S = list.map(x => ({ m: unroll(x.move, x.times || 1), gap: x.gap })),
    out = { name, length: 0, seed, joined: [], props: {}, body: { clips: [] }, tracks: {}, events: [] },
    T = out.tracks,
    names = new Set(S.flatMap(s => Object.keys(s.m.tracks || {})));
  names.add('root');
  let at = 0, P = [0, 0, 0], yaw = 0;
  S.forEach(({ m, gap: own }, i) => {
    // a move that ended after a full turn stays there: the next one counts on from it instead of turning all the way back
    // (the chest follows the view by itself, by these shares, so its own keys count what the view does not already bring)
    if (i) {
      const F = [.3, .72, .25],
        end = n => T[n]?.[T[n].length - 1]?.e || [0, 0, 0],
        first = n => {
          const ks = m.tracks?.[n];
          return ks?.length ? ks.reduce((a, k) => k.t < a.t ? k : a).e || [0, 0, 0] : [0, 0, 0];
        },
        A0 = first('aim'),
        Az = end('aim'),
        dA = A0.map((v, c) => 360 * Math.round((Az[c] - v) / 360)),
        turn = (n, d) => {
          if (!d.some(x => Math.abs(x) > .01)) return;
          const tk = m.tracks ||= {};
          if (!tk[n]?.length) tk[n] = [{ t: 0, ...copy(REST[n]) }, { t: m.length, ...copy(REST[n]) }];
          for (const k of tk[n]) k.e = (k.e || [0, 0, 0]).map((v, c) => r3(v + d[c]));
        };
      const C0 = first('chest'),
        Cz = end('chest'),
        dC = C0.map((v, c) => 360 * Math.round((Cz[c] + F[c] * Az[c] - v - F[c] * A0[c]) / 360) - F[c] * dA[c]);
      turn('aim', dA);
      turn('chest', dC);
      for (const n of ['hips', 'camera', 'footR', 'footL']) {
        const a = first(n), z = end(n);
        turn(n, a.map((v, c) => 360 * Math.round((z[c] - v) / 360)));
      }
    }
    const tk = m.tracks || {},
      sorted = n => (tk[n] || []).slice().sort((a, b) => a.t - b.t),
      L = m.length,
      last = i === S.length - 1;
    const P1 = at, swap = {};
    if (i)
      for (const h of two) if (held(S[i - 1].m, h, true) !== held(m, h, false)) swap[h] = 1;
    let mid = 0;
    if (i) {
      const from = at, far = Math.max(...['handR', 'handL'].map(n => dist(T[n]?.[T[n].length - 1], sorted(n)[0])));
      at = r3(at + (own ?? gap ?? Math.min(.42, Math.max(.2, far / 130))));
      if (Object.keys(swap).length) {
        at = r3(Math.max(at, from + .62));
        mid = r3(from + .3);
        for (const h of Object.keys(swap)) {
          const H = 'hand' + h.toUpperCase(), G = 'fingers' + h.toUpperCase(), g = T[G]?.[T[G].length - 1], n0 = sorted(G)[0];
          const takes = held(m, h, false), had = held(S[i - 1].m, h, true);
          if (takes && had) swap[h] = 2; // one gun put away, another drawn
          (T[H] ||= []).push(
            { t: r3(mid - (swap[h] === 2 ? .07 : .02)), ...HOLSTER(h) },
            { t: r3(mid + (swap[h] === 2 ? .08 : .03)), ...HOLSTER(h) }
          );
          if (g) T[G].push({ ...copy(g), t: r3(takes && !had ? mid - .13 : takes ? mid - .02 : mid + .04), ease: undefined });
          // fingers close before the gun is there and open after it is gone
          if (n0) T[G].push({ ...copy(n0), t: r3(takes && !had ? mid - .04 : takes ? mid + .04 : mid + .13), ease: undefined });
        }
      }
    }
    if (i && !Object.keys(swap).length) {
      // arms that end crossed come apart one after the other: the upper one opens first, then the lower one
      const from = P1,
        a = T.handR?.[T.handR.length - 1],
        b = T.handL?.[T.handL.length - 1],
        a1 = sorted('handR')[0],
        b1 = sorted('handL')[0],
        view = k => k && (k.space || 'view') === 'view';
      if ([a, b, a1, b1].every(view) && a.p[1] < b.p[1] + 6 && a1.p[1] > b1.p[1] + 6) {
        const up = a.p[2] > b.p[2],
          open = { p: [34, 9, -4], e: [34, -6, -18] },
          low = { p: [28, 14, -24], e: [28, -4, -20] },
          flip = k => ({ p: [k.p[0], -k.p[1], k.p[2]], e: [k.e[0], -k.e[1], -k.e[2]] }),
          R = up ? open : low,
          Lk = flip(up ? low : open),
          tr = up ? .24 : .36,
          tl = up ? .36 : .24;
        at = r3(Math.max(at, from + .56));
        T.handR.push({ t: r3(from + tr), ...R, ease: 'through' });
        T.handL.push({ t: r3(from + tl), ...Lk, ease: 'through' });
      }
    }
    out.joined.push({ t: r3(at), name: m.name });
    for (const n of names) {
      if (n === 'root') continue;
      const ks = sorted(n), o = T[n] ||= [], rest = REST[n];
      if (!rest) {
        ks.forEach(k => o.push({ ...k, t: r3(k.t + at) }));
        continue;
      }
      if (!ks.length) {
        o.push({ t: r3(at), ...copy(rest) });
        if (!HOLDS.test(n)) o.push({ t: r3(at + L), ...copy(rest) });
        continue;
      }
      if (ks[0].t > .02 && !HOLDS.test(n))
        o.push({ t: r3(at), ...copy(n.startsWith('elbow') ? { v: ks[0].v, w: 0 } : { ...ks[0], t: undefined }), t: r3(at) });
      ks.forEach(k => o.push({ ...k, t: r3(k.t + at) }));
      const z = ks[ks.length - 1];
      // the last pose stays until the move is over, so a finger never leaves the trigger mid-burst
      if (HOLDS.test(n) && !last && L - z.t > .03) o.push({ ...copy(z), t: r3(at + L), ease: undefined });
      if (n.startsWith('elbow') && !last) o.push({ t: r3(at + L), v: ks[ks.length - 1].v, w: 0 });
    }
    if (m.set?.length) (out.set ||= []).push(...moveSet(m.set, P, yaw));
    // the floor position carries on from where the last move stopped
    const R = sorted('root'),
      c = Math.cos(yaw * Math.PI / 180),
      s = Math.sin(yaw * Math.PI / 180),
      put = (k, t) => ({
        ...k,
        t: r3(t + at),
        p: [
          r3(P[0] + c * (k.p?.[0] || 0) - s * (k.p?.[1] || 0)),
          r3(P[1] + s * (k.p?.[0] || 0) + c * (k.p?.[1] || 0)),
          r3(P[2] + (k.p?.[2] || 0))
        ],
        yaw: r3(yaw + (k.yaw || 0))
      }),
      o = T.root ||= [];
    if (!R.length) o.push(put({}, 0), put({}, L));
    else {
      if (R[0].t > .02) o.push(put({ ...R[0], ease: undefined }, 0));
      R.forEach(k => o.push(put(k, k.t)));
      if (R[R.length - 1].t < L - .02) o.push(put({ ...R[R.length - 1], ease: undefined }, L));
    }
    const e = o[o.length - 1];
    P = e.p.slice();
    yaw = e.yaw;
    for (const b of m.body?.clips || [])
      out.body.clips.push({
        ...b, t0: r3((b.t0 || 0) + at), t1: r3(Math.min(b.t1 ?? L, L) + at), fade: Math.max(b.fade ?? .25, .3)
      });
    for (const x of m.events || []) out.events.push({ ...x, t: r3(x.t + at) });
    // props: the same thing in the same hand simply stays; anything a move leaves behind is put away at the hand-over
    for (const [id, pr] of Object.entries(m.props || {})) {
      const ks = (pr.keys || [{ t: 0, at: pr.hand || id.toLowerCase() }]).map(k => ({ ...copy(k), t: k.t + at })),
        have = out.props[id],
        left = pr.left ?? (pr.hand === 'l' || m.props[pr.of]?.hand === 'l');
      if (have && (have.kind !== pr.kind || have.of !== pr.of))
        throw Error(
          `${m.name} needs a different gun in the ${left ? 'left' : 'right'} hand than the moves before it. One take can only use one kind of gun per hand.`
        );
      if (i) {
        const hand = handOf(m, id);
        if (swap[hand]) ks[0].t = r3(mid + (swap[hand] === 2 ? .06 : 0));
        ks[0].snap = true;
        if (!have) ks.unshift({ t: 0, at: ks[0].at, hide: true, hold: true, snap: true });
      }
      if (have) {
        const p = have.keys[have.keys.length - 1];
        if (p.hide || p.at !== ks[0].at || ks.length > 1 || p.p) have.keys.push(...ks);
      } else out.props[id] = { ...copy(pr), left, keys: ks };
    }
    for (const [id, pr] of Object.entries(out.props))
      if (!m.props?.[id]) {
        const p = pr.keys[pr.keys.length - 1];
        if (!p.hide)
          pr.keys.push({
            t: (h => swap[h] ? r3(mid - (swap[h] === 2 ? .06 : 0)) : r3(at))(two.includes(p.at) ? p.at : handOf(S[i - 1].m, id)),
            at: p.at === 'drop' || p.at === 'free' ? 'r' : p.at,
            hide: true,
            snap: true,
            hold: true
          });
      }
    at = r3(at + L);
  });
  for (const n in T) {
    const seen = [];
    for (const k of T[n].sort((a, b) => a.t - b.t)) {
      const p = seen[seen.length - 1];
      if (p && k.t - p.t < 1e-4) seen[seen.length - 1] = k;
      else seen.push(k);
    }
    T[n] = seen;
    if (
      REST[n]
        && !HOLDS.test(n)
        && T[n].every(
          k => JSON.stringify({ ...k, t: 0, ease: undefined }) === JSON.stringify({ t: 0, ...REST[n], ease: undefined })
        )
    ) delete T[n];
  }
  if (!out.body.clips.length) delete out.body;
  out.length = at;
  out.events.sort((a, b) => a.t - b.t);
  for (const pr of Object.values(out.props)) if (pr.keys.length === 1 && !pr.part && pr.hand) delete pr.keys;
  return out;
}
