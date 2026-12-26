// Clears contacts by moving the nearest keys as little as possible. Runs candidates side by side on all workers.
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
import os from 'os';
import { loadRig, loadLib, loadMove } from './node.js';
import { bake } from './bake.js';
import { Verifier } from './verify.js';
import { lerp, clamp } from './math.js';
const heavy = f => f.hits.reduce((a, h) => a + h.n, 0),
  score = o => o.reduce((s, f) => s + 60 + Math.min(4000, heavy(f)) ** .8, 0);
const r2 = v => Math.round(v * 100) / 100, UP = { r: 'R', l: 'L' };
if (!isMainThread && workerData?.fixer) {
  const { rig, A } = loadRig(), lib = loadLib(), refs = new Map();
  let V;
  parentPort.on('message', ({ id, move, t0, t1, step, fps = 60, local, stop = Infinity }) => {
    try {
      for (const c of move.body?.clips || []) if (!lib.clips[c.name]) loadMove(workerData.name, lib);
      let M;
      // rough first look at the arms, used for ranking only
      if (local) M = bake(rig, A, move, lib, { fps: 60, win: [Math.max(0, t0 - .3), t1 + .1], local: true });
      else {
        const key = JSON.stringify(move.tracks), ref = refs.get(key) || bake(rig, A, move, lib, { fps: 60 });
        refs.delete(key);
        refs.set(key, ref);
        // always the whole move: a slice solved alone is a different motion
        if (refs.size > 3) refs.delete(refs.keys().next().value);
        M = fps === 60 ? ref : bake(rig, A, move, lib, { fps, win: [t0, t1], ref });
      }
      const out = [];
      if (V && V.set === JSON.stringify(move.set)) V.M = M;
      else {
        V = new Verifier(M);
        V.set = JSON.stringify(move.set);
      }
      for (let i = 0; i < M.N; i += step) {
        if (M.F[i].t < t0 - 1e-6 || M.F[i].t > t1 + 1e-6) continue;
        const h = V.frame(i, { arms: local }).hits;
        if (h.length) out.push({ t: M.F[i].t, hits: h, phi: { r: M.phi.r[i], l: M.phi.l[i] } });
        if (score(out) > stop) break;
      }
      parentPort.postMessage({ id, out });
    } catch (e) { parentPort.postMessage({ id, error: String(e.stack || e) }); }
  });
}

export class Pool {
  constructor(name, n = +process.env.CLASH_WORKERS || Math.min(10, os.cpus().length - 2)) {
    this.w = Array.from({ length: n }, () => {
      const w = new Worker(new URL('./fix.mjs', import.meta.url), { workerData: { fixer: true, name } });
      w.on('message', m => {
        const j = w.job;
        w.job = null;
        this.next();
        m.error ? j.no(Error(m.error)) : j.ok(m.out);
      });
      return w;
    });
    this.q = [];
    this.id = 0;
  }

  run(d) {
    return new Promise((ok, no) => {
      this.q.push({ d: { id: ++this.id, ...d }, ok, no });
      this.next();
    });
  }

  next() {
    for (const w of this.w)
      if (!w.job && this.q.length) {
        w.job = this.q.shift();
        const { lim, ...d } = w.job.d;
        w.postMessage(lim ? { ...d, stop: lim.v } : d);
      }
  }

  end() { this.w.forEach(w => w.terminate()); }
}

// which controls can part these two things
function controls(move, frame) {
  const S = new Set(),
    held = (id, t) => {
      const p = move.props?.[id],
        g = p?.of ? move.props[p.of] : p,
        k = (p?.keys || []).filter(k => k.t <= t + 1e-6).pop(),
        at = k?.at || p?.hand;
      return at === 'r' || at === 'l' ? at : at && move.props[at] ? held(at, t) : g && g !== p ? held(p.of, t) : null;
    };
  for (const h of frame.hits)
    for (const n of [h.a, h.b]) {
      let s = null;
      if (h.b === 'jump') {
        if (/^(thigh|calf|foot|ball|leg)/.test(h.a)) S.add('legs');
        else if (/_[rl]$/.test(h.a)) S.add(h.a.slice(-1));
        continue;
      }
      if (n.includes(':')) s = held(n.split(':')[0], frame.t);
      else if (/^(hand|sleeve)_/.test(n)) s = n.slice(-1);
      if (s) S.add(s);
      if (n === 'trousers' || n === 'shoes') { S.add('legs'); }
    }
  return S;
}

const sample = (L, t, f, n) => {
  if (!L.length) return Array(n).fill(0);
  const b = L.find(k => k.t >= t) || L[L.length - 1],
    a = L.filter(k => k.t <= t).pop() || L[0],
    u = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
  return f(a).map((v, i) => lerp(v, f(b)[i], u * u * (3 - 2 * u)));
};

function candidates(move, T, S, phi, grow, deep) {
  // each: {move, moved, cost, says, t0, t1}
  const out = [],
    trk = id => (move.tracks[id] || []).slice().sort((a, b) => a.t - b.t),
    span = (id, k) => {
      const L = trk(id), i = L.findIndex(q => Math.abs(q.t - k) < 1e-6);
      return [i > 0 ? L[i - 1].t : 0, i >= 0 && i < L.length - 1 ? L[i + 1].t : move.length];
    };
  const push = (id, t, edit, cost, says) => {
    const m = structuredClone(move), L = (m.tracks[id] ||= []);
    edit(L, m);
    L.sort((a, b) => a.t - b.t);
    const [a, b] = [Math.max(0, T - .35), Math.min(move.length, T + .35)],
      s = L.length > 1
        ? (() => {
          const i = L.findIndex(q => Math.abs(q.t - t) < 1e-6);
          return [i > 0 ? L[i - 1].t : 0, i < L.length - 1 ? L[i + 1].t : move.length];
        })()
        : [0, move.length];
    // the whole move is checked again after every accepted change
    out.push({
      move: m,
      cost,
      says,
      t0: Math.max(0, Math.min(a, Math.max(s[0], T - .6))),
      t1: Math.min(move.length, Math.max(b, Math.min(s[1], T + .6)))
    });
  };
  for (const s of S) {
    if (s === 'legs') {
      for (const f of ['footR', 'footL']) {
        const L = trk(f), k = L.length ? L.reduce((a, b) => Math.abs(b.t - T) < Math.abs(a.t - T) ? b : a) : null;
        if (k?.p)
          for (const [ax, d] of [[0, 3], [0, -3], [1, 2.5], [1, -2.5]])
            push(
              f,
              k.t,
              L2 => {
                const q = L2.find(x => Math.abs(x.t - k.t) < 1e-6);
                q.p = q.p.map((v, i) => i === ax ? r2(v + d * grow) : v);
              },
              Math.abs(d * grow),
              `${f === 'footR' ? 'right' : 'left'} foot ${Math.abs(d * grow).toFixed(1)} cm`
            );
      }
      for (const f of ['kneeR', 'kneeL'])
        for (const d of [6, -6])
          push(
            f,
            r2(T),
            L => {
              const v = sample(L, T, k => [k.v], 1)[0];
              const k = L.find(q => Math.abs(q.t - T) < .05);
              if (k) k.v = r2(k.v + d * grow);
              else {
                if (!L.length) L.push({ t: Math.max(0, r2(T - .3)), v: 0 }, { t: Math.min(move.length, r2(T + .3)), v: 0 });
                L.push({ t: r2(T), v: r2(v + d * grow) });
              }
            },
            Math.abs(d * grow) * .3,
            `${f === 'kneeR' ? 'right' : 'left'} knee ${Math.abs(d * grow).toFixed(0)} degrees`
          );
      continue;
    }
    const id = 'hand' + UP[s], L = trk(id);
    if (!L.length) continue;
    const near = L.reduce((a, b) => Math.abs(b.t - T) < Math.abs(a.t - T) ? b : a),
      add = Math.abs(near.t - T) > .16 && !near.space && L.every(k => !k.space),
      kt = add ? r2(T) : near.t,
      side = s === 'r' ? 1 : -1;
    const edit = (p, e) => L2 => {
      let k = L2.find(q => Math.abs(q.t - kt) < 1e-6);
      if (!k) {
        const v = sample(L, kt, q => [...q.p, ...(q.e || [0, 0, 0])], 6);
        k = { t: kt, p: v.slice(0, 3).map(r2), e: v.slice(3).map(r2) };
        L2.push(k);
      }
      k.p = k.p.map((v, i) => r2(v + p[i] * grow));
      k.e = (k.e || [0, 0, 0]).map((v, i) => r2(v + e[i] * grow));
    };
    if (!deep)
      for (
        const [p, w] of [
          [[1.2, 0, 0], 'forward'], [[-1.2, 0, 0], 'back'], [[0, 1.2 * side, 0], 'outward'], [[0, -1.2 * side, 0], 'inward'],
          [[0, 0, 1.2], 'up'], [[0, 0, -1.2], 'down'], [[0, .9 * side, .9], 'out and up'], [[0, .9 * side, -.9], 'out and down']
        ]
      )
        push(
          id,
          kt,
          edit(p, [0, 0, 0]),
          1.2 * grow,
          `${s === 'r' ? 'right' : 'left'} hand ${(1.2 * grow).toFixed(1)} cm ${w} at ${kt} s`
        );
    if (!deep)
      for (
        const [e, w] of [
          [[4, 0, 0], 'tipped up'], [[-4, 0, 0], 'tipped down'], [[0, 5 * side, 0], 'turned out'],
          [[0, -5 * side, 0], 'turned in'], [[0, 0, 7], 'rolled'], [[0, 0, -7], 'rolled the other way']
        ]
      ) push(id, kt, edit([0, 0, 0], e), .8 * grow, `${s === 'r' ? 'right' : 'left'} hand ${w} at ${kt} s`);
    // buried parts: pull them apart in one go
    if (deep)
      for (const m of [3, 6, 10, 15])
        for (
          const [p, w] of [
            [[0, side, 0], 'outward'], [[0, side * .7, .7], 'out and up'], [[0, side * .7, -.7], 'out and down'],
            [[1, 0, 0], 'forward'], [[-1, 0, 0], 'back']
          ]
        )
          push(
            id,
            kt,
            edit(p.map(v => v * m / grow), [0, 0, 0]),
            m,
            `${s === 'r' ? 'right' : 'left'} hand ${m} cm ${w} at ${kt} s`
          );
    const eb = 'elbow' + UP[s];
    for (const d of [9, -9])
      push(
        eb,
        r2(T),
        L2 => {
          const k = L2.find(q => Math.abs(q.t - T) < .06);
          if (k) {
            k.v = r2(k.v + d * grow);
            k.w = 1;
          } else {
            const g = .22;
            if (!L2.some(q => Math.abs(q.t - (T - g)) < .1)) L2.push({ t: Math.max(0, r2(T - g)), v: r2(phi[s]), w: 0 });
            if (!L2.some(q => Math.abs(q.t - (T + g)) < .1))
              L2.push({ t: Math.min(move.length, r2(T + g)), v: r2(phi[s]), w: 0 });
            L2.push({ t: r2(T), v: r2(phi[s] + d * grow), w: 1 });
          }
        },
        .5 * grow,
        `${s === 'r' ? 'right' : 'left'} elbow ${(9 * grow).toFixed(0)} degrees`
      );
  }
  return out;
}

// The smallest thing that can help is tried first: the hand moved a little, the same way, for as long as the contact
// lasts.
const AROUND = [-1, 0, 1].flatMap(x => [-1, 0, 1].flatMap(y => [-1, 0, 1].map(z => [x, y, z]))).filter(d => {
  const n = Math.abs(d[0]) + Math.abs(d[1]) + Math.abs(d[2]);
  return n === 1 || n === 2;
}).map(d => {
  const l = Math.hypot(...d);
  return d.map(v => v / l);
});

function shift(move, s, t0, t1, d) {
  const id = 'hand' + UP[s], inside = k => k.t >= t0 - 1e-6 && k.t <= t1 + 1e-6;
  if (!(move.tracks[id] || []).some(inside)) return null;
  const m = structuredClone(move);
  for (const k of m.tracks[id]) if (inside(k)) k.p = k.p.map((v, i) => r2(v + d[i]));
  return m;
}

async function smallest(pool, cur, group, S, fps) {
  const a = group[0].t,
    b = group[group.length - 1].t,
    was = score(group),
    step = Math.max(1, Math.round((b - a) * 60 / 8)),
    keys = s => (cur.tracks['hand' + UP[s]] || []).filter(k => k.t >= a - 1e-6 && k.t <= b + 1e-6),
    rides = (s, on) => keys(s).length && keys(s).every(k => k.space === 'gun' + UP[on]);
  const hands = [...S].filter(s => s !== 'legs' && keys(s).length && !rides(s === 'r' ? 'l' : 'r', s));
  if (!hands.length) return null; // a hand that carries the other one along cannot part them
  // a rough look at a few moments
  const look = async list => {
    const lim = { v: Infinity },
      R = await Promise.all(
        list.map(
          c => pool.run({
            move: shift(cur, c.s, a, b, c.d.map(v => v * c.far)),
            t0: a - .04,
            t1: b + .04,
            step,
            fps: 60,
            local: true,
            lim
          }).then(
            o => {
              const q = score(o);
              lim.v = Math.min(lim.v, q * 1.5 + 120);
              return { ...c, q };
            },
            () => ({ ...c, q: 1e9 })
          )
        )
      );
    return R.sort((x, y) => x.q - y.q || x.far - y.far);
  };
  const ways = (await look(hands.flatMap(s => AROUND.map(d => ({ s, d, far: 1 }))))).slice(0, 5),
    more = await look(ways.flatMap(w => (w.q ? [1.6, 2.5, 4] : [.15, .3, .5, .75]).map(far => ({ ...w, far })))),
    clean = [...ways, ...more].filter(c => !c.q).sort((x, y) => x.far - y.far);
  let best = null;
  for (const part of [clean.slice(0, 5), clean.slice(5, 12)]) {
    // the exact test decides, the shortest way first
    const R = await Promise.all(
      part.map(c => {
        const move = shift(cur, c.s, a, b, c.d.map(v => v * c.far));
        return pool.run({ move, t0: a - .1, t1: b + .1, step: 1, fps: 60 }).then(
          o => ({ ...c, move, q: score(o) }), () => ({ q: 1e9 })
        );
      })
    );
    for (const x of R) if (x.q < (best ? best.q * .6 : was * .4)) best = x;
    if (best && !best.q) break;
  }
  return best
    && {
      move: best.move,
      says: `${best.s === 'r' ? 'right' : 'left'} hand ${best.far} cm away, keys from ${a.toFixed(2)} to ${b.toFixed(2)} s`
    };
}

export async function fixMove(name, move, say, budget = +(process.env.CLASH_BUDGET || 420) * 1e3, keep = () => {}) {
  const pool = new Pool(name),
    t00 = Date.now(),
    scan = async (m, a, b, fps) => {
      const n = Math.min(pool.w.length, Math.max(1, Math.ceil((b - a) / (fps > 60 ? .06 : .2)))),
        seg = (b - a) / n,
        r = await Promise.all(
          Array.from(
            { length: n },
            (_, k) => pool.run({ move: m, t0: a + k * seg, t1: k === n - 1 ? b : a + (k + 1) * seg - 1e-4, step: 1, fps })
          )
        );
      const seen = new Set();
      return r.flat().sort((a, b) => a.t - b.t).filter(f => {
        const k = f.t.toFixed(4);
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
    },
    full = (m, fps = 60) => scan(m, 0, m.length, fps);
  // two passes: 60 checks a second to find and clear, then 240 to catch what lasts only a few milliseconds
  let cur = move, log = [], stuck = new Map(), nudged = new Set(), rate = 60, bad = await full(cur);
  say(bad.length ? `${bad.length} frames touch.` : 'Nothing touches at 60 checks a second.');
  for (;;) {
    if (!bad.length) {
      const was = rate;
      rate = 240;
      bad = await full(cur, 240);
      if (!bad.length) {
        say('Nothing touches at 240 checks a second.');
        break;
      }
      stuck.clear();
      say(
        `${was === 60 ? 'At 240 checks a second, ' : 'Checked again: '}${bad.length} short contacts, first at ${bad[0].t.toFixed(3)} s.`
      );
    }
    // the worst moment first; a moment that will not clear gets bigger steps, then is left for the animator
    if (Date.now() - t00 >= budget) break;
    const groups = [];
    for (const f of bad) {
      const g = groups[groups.length - 1];
      if (g && f.t - g[g.length - 1].t < .09) g.push(f);
      else groups.push([f]);
    }
    const pick = groups.map(g => ({ g, s: score(g), key: Math.round(g[0].t * 5) })).filter(x => (stuck.get(x.key) || 0) < 4).sort(
      (a, b) => b.s - a.s
    )[0];
    if (!pick) break;
    const tries = stuck.get(pick.key) || 0,
      grow = [1, 2.2, .5, 4][tries],
      worst = pick.g.reduce((a, b) => b.hits.reduce((s, h) => s + h.n, 0) > a.hits.reduce((s, h) => s + h.n, 0) ? b : a),
      S = controls(cur, worst),
      tried = pick.key + '@' + rate;
    if (!nudged.has(tried)) {
      nudged.add(tried);
      const x = await smallest(pool, cur, pick.g, S, rate), next = x && await full(x.move, rate);
      if (x && score(next) < score(bad) * .8) {
        cur = x.move;
        bad = next;
        log.push(x.says);
        keep(cur);
        say(`${worst.t.toFixed(2)} s: ${x.says}. ${bad.length ? bad.length + ' frames left' : 'All clear'}`);
        continue;
      }
    }
    const C = candidates(cur, worst.t, S, worst.phi, grow, heavy(worst) > 150 && !(tries & 1));
    if (!C.length) {
      stuck.set(pick.key, 9);
      continue;
    }
    // a graze of a few crossings is worth a small change too
    const fine = Math.min(1, pick.s / 200), CW = 6 * Math.max(.05, fine);
    const g0 = Math.max(0, worst.t - .25),
      g1 = Math.min(cur.length, worst.t + .25),
      lim = { v: Infinity },
      rough = rate === 60 && !S.has('legs'),
      quick = (
        say(`Trying ${C.length} changes at ${worst.t.toFixed(2)} s`, true),
        await Promise.all(
          C.map(
            c => pool.run({
              move: c.move,
              t0: Math.max(g0, pick.g[0].t - .04),
              t1: Math.min(g1, pick.g[pick.g.length - 1].t + .04),
              step: rate > 60 ? 1 : 2,
              fps: rate,
              local: rough,
              lim
            }).then(
              o => {
                const q = score(o) + c.cost * CW;
                lim.v = Math.min(lim.v, q * 2 + 300);
                return { c, q };
              },
              () => ({ c, q: 1e9 })
            )
          )
        )
      );
    const R = await Promise.all(
        quick.sort((a, b) => a.q - b.q).slice(0, 5).map(
          ({ c }) => pool.run({ move: c.move, t0: c.t0, t1: c.t1, step: 2, fps: rate }).then(
            o => ({ c, after: score(o) }), () => ({ c, after: 1e9 })
          )
        )
      ),
      before = c => score(bad.filter((f, i) => f.t >= c.t0 - 1e-6 && f.t <= c.t1 + 1e-6)) / 2;
    let best = null;
    for (const x of R) {
      x.gain = before(x.c) - x.after - x.c.cost * CW;
      if (!best || x.gain > best.gain) best = x;
    }
    if (!best || best.gain < Math.max(.5, 25 * fine)) {
      stuck.set(pick.key, tries + 1);
      continue;
    }
    const c = best.c,
      next = rate > 60
        ? [...bad.filter(f => f.t < c.t0 - 1e-6), ...await scan(c.move, c.t0, c.t1, rate), ...bad.filter(f => f.t > c.t1 + 1e-6)]
        : await full(c.move);
    if (score(next) >= score(bad)) {
      stuck.set(pick.key, tries + 1);
      continue;
    }
    cur = best.c.move;
    bad = next;
    log.push(best.c.says);
    keep(cur);
    say(`${worst.t.toFixed(2)} s: ${best.c.says}. ${bad.length ? bad.length + ' frames left' : 'All clear'}`);
  }
  pool.end();
  return { move: cur, left: bad, log };
}
