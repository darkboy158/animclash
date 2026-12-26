// Shared by the tests of the editor's engine.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bake } from '../../engine/bake.js';
import { loadLib, loadMove, loadRig, ROOT } from '../../engine/node.js';
import { Verifier } from '../../engine/verify.js';

export const { rig, A } = loadRig();
export const lib = loadLib();
export const move = name => structuredClone(loadMove(name, lib));
export const baked = (m, fps = 60) => bake(rig, A, m, lib, { fps });
export const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), 'animclash-'));
export const samples = fs.readdirSync(path.join(ROOT, 'moves')).filter(f => f.endsWith('.json') && f[0] !== '_').map(
  f => f.slice(0, -5)
);
export { ROOT };

// The clashes of a move, tested at a few moments a second: { 'hand_l x R:pistol_frame': number of moments }.
export function clashes(m, fps = 60, every = 2) {
  const M = baked(m, fps), V = new Verifier(M), out = {};
  for (let i = 0; i < M.N; i += every)
    for (const h of V.frame(i).hits) {
      const k = [h.a, h.b].sort().join(' x ');
      out[k] = (out[k] || 0) + 1;
    }
  return out;
}
