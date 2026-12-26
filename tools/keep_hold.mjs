// Takes the best clean result of solve_hold or solve_grip into lib.json, for this hand and mirrored for the other.
// node tools/keep_hold.mjs <config> [seed] without a seed: the lowest score with no crossing
import fs from 'fs';
import path from 'path';
import { loadRig, loadLib, saveLib, ROOT } from '../engine/node.js';
import { Q, T } from '../engine/math.js';
import { CONFIGS } from './holds.mjs';
const [, , name, seed] = process.argv,
  OUT = process.env.OUT || path.join(ROOT, '.cache'),
  L = fs.readdirSync(OUT)
    .filter(f => new RegExp(`^${name}_\\d+\\.json$`).test(f))
    .map(f => ({ f, ...JSON.parse(fs.readFileSync(path.join(OUT, f))) }))
    .filter(q => !q.bad)
    .sort((a, b) => a.b - b.b),
  W = seed ? L.find(q => q.f === `${name}_${seed}.json`) : L[0];
if (!W) {
  console.log('No clean result for', name);
  process.exit(1);
}
const lib = loadLib(),
  r4 = v => v.map(x => +x.toFixed(4)),
  mirror = h => h.q
    ? { p: [h.p[0], -h.p[1], h.p[2]], q: [-h.q[0], h.q[1], -h.q[2], h.q[3]] }
    : { p: [h.p[0], -h.p[1], h.p[2]], e: [h.e[0], -h.e[1], -h.e[2]] };
if (name === 'pistol') {
  lib.hold.pistol = { ...lib.hold.pistol, r: W.hold, l: mirror(W.hold) };
  Object.assign(lib.fingers, W.fingers);
  lib.pull.pistol = W.pull;
} else {
  const C = CONFIGS(loadRig().rig, lib)[name];
  lib.fingers[C.save] = W.x.slice(6).map(x => +x.toFixed(2));
  if (C.as) lib.hold[C.kind] = { ...lib.hold[C.kind], [C.as]: { p: r4(W.hand.p), q: W.hand.q } };
  else if (C.kind) {
    const o = T.inv(W.hand), h = { p: r4(o.p), q: o.q.map(x => +x.toFixed(6)) };
    lib.hold[C.kind] = { ...lib.hold[C.kind], [C.side]: h, [C.side === 'r' ? 'l' : 'r']: mirror(h) };
  }
}
saveLib(lib);
console.log('kept', W.f, 'score', W.b.toFixed(2), 'of', L.length, 'clean');
