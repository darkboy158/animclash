// Checking files from Node, with several threads.
//
//   import { checkFile } from './check/node.mjs';
//   const report = await checkFile('hero.glb', { rate: 240, allow: ['hand*:gun*'] });
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { basename, dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { Worker } from 'node:worker_threads';
import { readGltf, GltfError } from './gltf.js';
import { Checker, joinSamples, makeReport, pickClips, readOptions, sampleTimes } from './clash.js';

/** Reads a .glb or .gltf file, with the .bin files next to it. */
export function openFile(path) {
  const folder = dirname(resolve(path)), files = {};
  let bytes;
  try {
    bytes = readFileSync(path);
  } catch (error) {
    throw new GltfError(error.code === 'ENOENT'
      ? `There is no file "${path}".`
      : `The file "${path}" could not be read (${error.code}).`);
  }
  const model = readGltf(bytes, uri => {
    const at = resolve(folder, uri), inside = relative(folder, at);
    if (inside.startsWith('..' + sep) || inside === '..' || isAbsolute(inside))
      throw new GltfError(`The file points to "${uri}", outside its own folder. That is not followed.`);
    try { return files[uri] = readFileSync(at); } catch { return null; }
  });
  return { model, bytes, files, name: basename(path) };
}

/**
 * Tests a file and returns the report (the same object that --json writes).
 * @param {string} path
 * @param {object} [options] rate, allow, clip, rest, joint, minDepth
 * @param {{ workers?: number, progress?: (clip: string, done: number, all: number) => void, keep?: boolean }} [how]
 * keep: also return the checker and the samples
 */
export async function checkFile(path, options = {}, { workers, progress, keep = false } = {}) {
  const { model, bytes, files, name } = openFile(path),
    { clip: wanted, ...rest } = options,
    settings = readOptions(rest),
    clips = pickClips(model, wanted),
    checker = new Checker(model, rest),
    { rate } = settings;
  const work = clips.map(clip => sampleTimes(clip, rate).length),
    all = work.reduce((a, b) => a + b, 0),
    out = [],
    samples = clips.map((_, i) => new Array(work[i]));
  // Starting a thread costs about as much as testing some tens of moments, so short jobs stay on this thread.
  const threads = Math.min(
    workers ?? Math.min(6, Math.max(1, availableParallelism() - 1)),
    Math.ceil(all * checker.surface.triangles / 6e5)
  );
  let done = 0;
  if (threads <= 1)
    clips.forEach((clip, c) =>
      sampleTimes(clip, rate)
        .forEach((t, i) => {
          samples[c][i] = checker.sample(clip, t);
          if ((++done & 15) === 0) progress?.(clip.name, done, all);
        }));
  else {
    const jobs = [], size = Math.max(4, Math.min(32, Math.ceil(all / threads / 8)));
    clips.forEach((clip, c) => {
      for (let from = 0; from < work[c]; from += size)
        jobs.push({ type: 'test', clip: clip.index, c, rate, from, to: from + size });
    });
    jobs.reverse();
    const pool = Array.from({ length: threads }, () => new Worker(new URL('./worker.mjs', import.meta.url)));
    try {
      await Promise.all(pool.map(worker => new Promise((ok, no) => {
        const next = () => { const job = jobs.pop(); if (!job) return ok(); worker.job = job; worker.postMessage(job); };
        worker.on('error', no);
        worker.on('exit', code => { if (code) no(new Error('A worker thread stopped.')); });
        worker.on('message', m => {
          if (m.type === 'error') { const e = new Error(m.message); e.name = m.name; e.stack = m.stack; return no(e); }
          if (m.type === 'tested') {
            m.samples.forEach((s, i) => { samples[worker.job.c][m.from + i] = s; });
            done += m.samples.length;
            progress?.(clips[worker.job.c].name, done, all);
          }
          next();
        });
        worker.postMessage({ type: 'open', bytes, files, options: { ...rest, allow: checker.rules.map(r => r.rule) } });
      })));
    } finally { await Promise.all(pool.map(w => { w.removeAllListeners('exit'); return w.terminate(); })); }
  }
  clips.forEach((clip, c) => out.push(joinSamples(checker, clip, samples[c], rate)));
  const report = makeReport(checker, out, name);
  return keep ? { report, checker, samples, clips } : report;
}
