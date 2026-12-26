// Background thread: turns a move into finished frames, so the picture never waits for the solver.
import { plain } from '../../engine/bake.js';
import { makeRig, newPose, finishPose } from '../../engine/rig.js';
import { buildAnatomy } from '../../engine/performer.js';
import { bake, poseFrame } from '../../engine/bake.js';
import { propParts } from '../../engine/props.js';
import { toMat, v3 } from '../../engine/math.js';
const j = u => fetch(u, { cache: 'no-store' }).then(r => r.json()), clips = {};
let rig, A, pose;
const ready = (async () => {
  const [rj, rb] = await Promise.all([j('/assets/rig.json'), fetch('/assets/rig.bin').then(r => r.arrayBuffer())]);
  rig = makeRig(rj, rb);
  A = buildAnatomy(rig);
  pose = newPose(rig);
  postMessage({ ready: true });
})();

export async function withClips(move, lib) {
  for (const c of move.body?.clips || []) clips[c.name] ||= await j(`/assets/clips/${c.name}.json`);
  lib.clips = clips;
  return lib;
}

export function pack(M, rig, pose) {
  const { N, F, C } = M,
    n = rig.n,
    mats = new Float32Array(N * n * 12),
    cams = new Float32Array(N * 8),
    frames = new Float32Array(N * 5 * 7),
    parts = [],
    info = new Float32Array(N * 6);
  for (const [id, pr] of Object.entries(C.props))
    for (const q of propParts(pr.kind, { p: [0, 0, 0], q: [0, 0, 0, 1] }, 0, 0, pr.left))
      parts.push({ id, kind: pr.kind, mesh: q.mesh });
  const pm = new Float32Array(N * parts.length * 12), vis = new Uint8Array(N * parts.length), held = [];
  for (let i = 0; i < N; i++) {
    const f = F[i];
    poseFrame(M, i, pose);
    finishPose(rig, pose);
    mats.set(pose.mats, i * n * 12);
    cams.set([...f.cam.p, ...f.cam.q, f.cam.fov || 0], i * 8);
    [f.V, f.R, f.G.chest, f.hand.r, f.hand.l].forEach((x, k) => frames.set([...x.p, ...x.q], (i * 5 + k) * 7));
    const h = {};
    let k = 0;
    for (const [id, pr] of Object.entries(C.props)) {
      const x = f.prop[id], at = pr.keys[x.key].at;
      h[id] = at;
      for (const q of propParts(pr.kind, x, x.slide || 0, f.trigger?.[at] || 0, pr.left)) {
        toMat(q.t, pm, (i * parts.length + k) * 12);
        vis[i * parts.length + k] = x.hide ? 0 : 1;
        k++;
      }
    }
    held.push(h);
    info.set(
      [
        f.reach?.r || 0, f.reach?.l || 0, f.strain?.r || 0, f.strain?.l || 0, f.asked ? v3.dist(f.asked.r, f.hand.r.p) : 0,
        f.asked ? v3.dist(f.asked.l, f.hand.l.p) : 0
      ],
      i * 6
    );
  }
  return { N, fps: M.fps, i0: M.i0, n, mats, cams, frames, parts, pm, vis, held, info };
}

if (typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope && self.name === 'baker')
  onmessage = async ({ data: d }) => {
    await ready;
    try {
      const lib = await withClips(d.move, plain(d.lib)),
        t = performance.now(),
        M = bake(rig, A, d.move, lib, { fps: d.fps, clear: d.clear }),
        o = pack(M, rig, pose);
      postMessage(
        { id: d.id, stage: d.stage, ms: performance.now() - t, ...o },
        [o.mats.buffer, o.cams.buffer, o.frames.buffer, o.pm.buffer, o.vis.buffer, o.info.buffer]
      );
    } catch (e) { postMessage({ id: d.id, stage: d.stage, error: String(e.message || e) }); }
  };
