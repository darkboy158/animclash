// Runs the exact test over a whole move on several processor cores, and turns the result into text and a report file.
import { Worker } from 'worker_threads';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { hashMove, hashEngine } from './hash.js';
import { ROOT } from './node.js';
export const CORES = +process.env.CLASH_WORKERS || Math.max(1, Math.min(10, os.cpus().length - 2));

// fps: tests per second. keys: test the exported keys instead, blended the way an engine blends them. from, to: only
// this stretch, for quick looks.
export function verifyMove(move, fps = 240, { keys = 0, from, to, cores = CORES } = {}) {
  return new Promise((ok, no) => {
    const found = [];
    let left = cores, frames = 0, seen = 0;
    for (let k = 0; k < cores; k++) {
      const w = new Worker(
        new URL('./worker.mjs', import.meta.url),
        {
          workerData: {
            move,
            fps,
            k,
            n: cores,
            keys,
            ...(from !== undefined || to !== undefined ? { t0: from ?? 0, t1: to ?? 1e9 } : {})
          }
        }
      );
      w.on('message', m => {
        if (!m.done) return found.push(m);
        frames = m.done;
        seen += m.seen;
        if (!--left) ok({ frames: seen < frames ? seen : frames, R: found.sort((a, b) => a.i - b.i) });
      });
      w.on('error', no);
    }
  });
}

const spans = (t, fps) => {
  const o = [];
  let a = t[0], b = t[0];
  for (const x of t.slice(1)) {
    if (x - b > 2.5 / fps) {
      o.push([a, b]);
      a = x;
    }
    b = x;
  }
  o.push([a, b]);
  return o.map(([x, y]) => x.toFixed(2) + (y > x ? '-' + y.toFixed(2) : '')).slice(0, 8).join(' ');
};

export function report(move, { frames, R }, fps, { save = true } = {}) {
  const pairs = {};
  let bad = 0, eye = Infinity, eyeAt = 0;
  for (const r of R) {
    if (r.hits.length) bad++;
    if (r.eye < eye) {
      eye = r.eye;
      eyeAt = r.t;
    }
    for (const h of r.hits) {
      const p = pairs[h.a + ' x ' + h.b] ||= { frames: 0, max: 0, t: [], at: null };
      p.frames++;
      p.t.push(r.t);
      if (h.n > p.max) {
        p.max = h.n;
        p.at = h.at;
        p.worst = r.t;
        p.jump = h.b === 'jump' && `${h.turn} degrees and ${h.cm} cm in one step`;
      }
    }
  }
  const lines = Object.entries(pairs).sort((a, b) => b[1].max - a[1].max).map(
    ([
      k, p
    ]) => `   ${k.padEnd(34)} ${String(p.frames).padStart(4)} frames, worst ${p.jump || String(p.max).padStart(4) + ' crossings'} at ${p.worst.toFixed(3)} s   [${spans(p.t, fps)}]`
  );
  if (save) {
    const dir = path.join(ROOT, 'reports'),
      file = path.join(dir, move + '.json'),
      hash = hashMove(fs.readFileSync(path.join(ROOT, 'moves', move + '.json'))),
      engine = hashEngine();
    let old = null;
    try { old = JSON.parse(fs.readFileSync(file)); } catch {}
    const better = old && old.hash === hash && old.engine === engine && old.fps > fps && (bad === 0) === (old.bad === 0);
    fs.mkdirSync(dir, { recursive: true }); // a rough look never replaces a finer one of the same move
    if (!better)
      fs.writeFileSync(
        file,
        JSON.stringify(
          {
            move,
            fps,
            frames,
            bad,
            hash,
            engine,
            date: new Date().toISOString(),
            eye: +eye.toFixed(2),
            pairs: Object.fromEntries(
              Object.entries(pairs).map(
                ([k, p]) => [k, { frames: p.frames, max: p.max, worst: p.worst, at: p.at, spans: spans(p.t, fps) }]
              )
            )
          },
          null,
          1
        )
      );
  }
  const jumps = Object.keys(pairs).some(k => k.endsWith('jump'));
  return {
    clean: !bad,
    bad,
    text: [
      `${bad ? 'FAIL' : 'PASS'}  ${move}: ${frames} moments at ${fps} a second, ${bad} with a ${jumps ? 'clash or a jump' : 'clash'}. Nearest to the eyes: ${eye.toFixed(1)} cm at ${eyeAt.toFixed(2)} s`,
      ...lines
    ].join('\n')
  };
}
