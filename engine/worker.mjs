// One core's share of a test: every n-th moment of the move.
import { parentPort, workerData as W } from 'worker_threads';
import { loadRig, loadLib, loadMove } from './node.js';
import { bake } from './bake.js';
import { Verifier } from './verify.js';
import { keysOf, player } from './export.js';
const { rig, A } = loadRig(),
  lib = loadLib(),
  M0 = bake(rig, A, W.data || loadMove(W.move, lib), lib, { fps: W.keys || W.fps }),
  M = W.keys ? player(M0, keysOf(M0), W.fps) : M0,
  V = new Verifier(M);
let seen = 0;
for (let i = W.k; i < M.N; i += W.n) {
  if (W.t0 !== undefined && (M.F[i].t < W.t0 || M.F[i].t > W.t1)) continue;
  seen++;
  parentPort.postMessage(V.frame(i));
}
parentPort.postMessage({ done: M.N, seen });
