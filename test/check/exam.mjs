// Measures how often the checker is right, on random cases with a known answer (see make_samples.mjs).
//
//   node test/check/exam.mjs                 the set that was kept apart while building
//   node test/check/exam.mjs --set tuning    the set that was used while building
//   options: --cases 12 (for each kind)  --rate 240  --workers 6  --verbose
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { KINDS, makeCase, belongs } from './make_samples.mjs';
import { readGltf } from '../../check/gltf.js';
import { checkModel } from '../../check/clash.js';

const SETS = { tuning: 1, 'kept-apart': 50001, second: 90001 };

function examine(kind, seed, rate) {
  let c = null, tried = 0;
  while (!(c = makeCase(seed, kind))) { seed += 1000003; if (++tried > 40) throw new Error(`no case for ${kind}`); }
  const model = readGltf(c.glb),
    start = performance.now(),
    report = checkModel(model, { rate }),
    ms = performance.now() - start,
    found = report.clips[0].clashes,
    slack = 1 / rate + .004;
  const matches = (f, p) =>
    ((belongs(f.a, p.a) && belongs(f.b, p.b)) || (belongs(f.a, p.b) && belongs(f.b, p.a)))
    && f.from <= p.spans[0][1] + slack
    && f.to >= p.spans[0][0] - slack;
  const planted = c.planted.map(p => {
    const hits = found.filter(f => matches(f, p));
    if (!hits.length) return { ...p, found: false };
    const deep = hits.map(h => h.depthCm).filter(d => d !== null);
    return {
      a: p.a,
      b: p.b,
      worst: p.worst,
      spans: p.spans,
      found: true,
      from: Math.min(...hits.map(h => h.from)) - p.spans[0][0],
      to: Math.max(...hits.map(h => h.to)) - p.spans[0][1],
      place: Math.min(...hits.map(h => Math.hypot(...h.at.map((v, k) => v - p.at[k])))),
      depth: deep.length ? Math.max(...deep) / 100 - p.worst : null
    };
  });
  return {
    kind,
    seed,
    triangles: report.model.triangles,
    ms,
    planted,
    wrong: found.filter(f => !c.planted.some(p => matches(f, p)))
      .map(f => `${f.kind}: ${f.a.part} (${f.a.bone}) and ${f.b.part} (${f.b.bone}), ${f.depthCm} cm, ${f.from} to ${f.to} s`),
    found: found.length
  };
}

if (!isMainThread && workerData?.exam) {
  parentPort.on('message', job => {
    try {
      parentPort.postMessage({ job, result: examine(job.kind, job.seed, job.rate) });
    } catch (error) { parentPort.postMessage({ job, error: error.stack }); }
  });
} else if (process.argv[1]?.endsWith('exam.mjs')) {
  const arg = (name, otherwise) => {
    const i = process.argv.indexOf('--' + name);
    return i < 0 ? otherwise : process.argv[i + 1];
  },
    set = arg('set', 'kept-apart'),
    first = SETS[set] ?? Number(set),
    cases = Number(arg('cases', 12)),
    rate = Number(arg('rate', 240)),
    verbose = process.argv.includes('--verbose'),
    only = arg('kind', '');
  const jobs = KINDS.filter(k => k.includes(only))
    .flatMap((kind, k) =>
      Array.from({ length: cases }, (_, i) => ({ kind, seed: first + KINDS.indexOf(kind) * 1000 + i, rate })));
  const total = jobs.length, results = [], began = performance.now();
  jobs.reverse();
  await Promise.all(Array.from(
    { length: Math.min(6, Number(arg('workers', 6)), total) },
    () =>
      new Promise((ok, no) => {
        const w = new Worker(new URL(import.meta.url), { workerData: { exam: true } }),
          next = () => { const job = jobs.pop(); if (job) w.postMessage(job); else w.terminate().then(ok); };
        w.on('error', no);
        w.on('message', m => { if (m.error) return no(new Error(m.error)); results.push(m.result); next(); });
        next();
      })
  ));
  results.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind) || a.seed - b.seed);
  const middle = v => {
    const s = v.filter(x => x !== null).map(Math.abs).sort((a, b) => a - b);
    return s.length ? s[s.length >> 1] : NaN;
  },
    largest = v => Math.max(...v.filter(x => x !== null).map(Math.abs));
  console.log(`Set "${set}", ${total} cases, ${rate} samples per second\n`);
  console.log('kind                     cases  planted  found  cases with a false alarm');
  for (const kind of KINDS) {
    const r = results.filter(x => x.kind === kind), p = r.flatMap(x => x.planted);
    if (r.length)
      console.log(`${kind.padEnd(24)} ${String(r.length).padStart(5)} ${String(p.length).padStart(8)} ${String(p.filter(x => x.found).length).padStart(6)} ${String(r.filter(x => x.wrong.length).length).padStart(12)}`);
  }
  const pit = results.flatMap(r => r.planted).filter(x => x.a.startsWith('upperarm') && x.b === 'torso');
  if (pit.length)
    console.log(`\nOf the planted ones, ${pit.length} are an upper arm pressed against the chest, right under the armpit: ${pit.filter(x => x.found).length} found. (Close to a joint the checker cannot tell a fault from a fold.) All others: ${results.flatMap(r => r.planted).filter(x => x.found && !pit.includes(x)).length} of ${results.flatMap(r => r.planted).length - pit.length} found.`);
  const p = results.flatMap(r => r.planted), hit = p.filter(x => x.found), wrong = results.filter(r => r.wrong.length);
  console.log(`\nFound ${hit.length} of ${p.length} planted clashes. False alarms in ${wrong.length} of ${total} cases (clean clips: ${wrong.filter(r => r.kind.startsWith('clean')).length} of ${results.filter(r => r.kind.startsWith('clean')).length}).`);
  if (hit.length)
    console.log(`Difference from the answer key, middle value and largest: start ${(middle(hit.map(h => h.from)) * 1000).toFixed(1)} and ${(largest(hit.map(h => h.from)) * 1000).toFixed(0)} ms, end ${(middle(hit.map(h => h.to)) * 1000).toFixed(1)} and ${(largest(hit.map(h => h.to)) * 1000).toFixed(0)} ms, depth ${(middle(hit.map(h => h.depth)) * 1000).toFixed(1)} and ${(largest(hit.map(h => h.depth)) * 1000).toFixed(0)} mm, place ${(middle(hit.map(h => h.place)) * 100).toFixed(1)} and ${(largest(hit.map(h => h.place)) * 100).toFixed(0)} cm.`);
  for (const r of results) {
    const missed = r.planted.filter(x => !x.found);
    if (missed.length || r.wrong.length || verbose)
      console.log(`\n${r.kind}, seed ${r.seed}${missed.map(m => `\n  missed: ${m.a} and ${m.b}, ${(m.worst * 1000).toFixed(1)} mm deep, ${m.spans.map(s => s.map(t => t.toFixed(3)).join(' to ')).join(', ')} s`).join('')}${r.wrong.slice(0, 6).map(w => `\n  false alarm: ${w}`).join('')}${r.wrong.length > 6 ? `\n  and ${r.wrong.length - 6} more` : ''}${verbose ? '\n  ' + r.planted.map(p => JSON.stringify(p)).join('\n  ') : ''}`);
  }
  console.log(`\n${((performance.now() - began) / 1000).toFixed(0)} s`);
}
