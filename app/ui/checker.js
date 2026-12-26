// Background thread: tests every triangle of every part against every other part, a few frames at a time, coarse to
// fine.
import { makeRig } from '../../engine/rig.js';
import { buildAnatomy } from '../../engine/performer.js';
import { bake, plain } from '../../engine/bake.js';
import { Verifier } from '../../engine/verify.js';
const j = u => fetch(u, { cache: 'no-store' }).then(r => r.json()), clips = {};
let rig, A, cur = 0;
const ready = (async () => {
  const [rj, rb] = await Promise.all([j('/assets/rig.json'), fetch('/assets/rig.bin').then(r => r.arrayBuffer())]);
  rig = makeRig(rj, rb);
  A = buildAnatomy(rig);
})();
const ch = new MessageChannel(), wait = [];
ch.port1.onmessage = () => wait.shift()?.();
const breathe = () => new Promise(r => {
  wait.push(r);
  ch.port2.postMessage(0);
});
onmessage = async ({ data: d }) => {
  cur = d.id;
  if (!d.move) return;
  await ready;
  if (cur !== d.id) return;
  try {
    for (const c of d.move.body?.clips || []) clips[c.name] ||= await j(`/assets/clips/${c.name}.json`);
    const lib = plain(d.lib);
    lib.clips = clips;
    const M = bake(rig, A, d.move, lib, { fps: 60 }), V = new Verifier(M), order = [];
    const seen = new Uint8Array(M.N);
    for (const st of [8, 4, 2, 1])
      for (let i = 0; i < M.N; i += st)
        if (!seen[i]) {
          seen[i] = 1;
          order.push(i);
        }
    const mine = order.filter((_, k) => k % d.of === d.part);
    let out = [], last = performance.now();
    for (const i of mine) {
      if (cur !== d.id) return;
      const r = V.frame(i);
      out.push({ i, hits: r.hits });
      if (performance.now() - last > 120) {
        postMessage({ id: d.id, N: M.N, out });
        out = [];
        last = performance.now();
        await breathe();
      }
    }
    postMessage({ id: d.id, N: M.N, out, done: true });
  } catch (e) { postMessage({ id: d.id, error: String(e.message || e), done: true, out: [] }); }
};
