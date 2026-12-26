import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { makeRig } from './rig.js';
import { buildAnatomy } from './performer.js';
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const J = f => JSON.parse(fs.readFileSync(path.join(ROOT, f)));

export function loadRig() {
  const b = fs.readFileSync(path.join(process.env.RIG || path.join(ROOT, 'assets'), 'rig.bin')),
    rig = makeRig(
      JSON.parse(fs.readFileSync(path.join(process.env.RIG || path.join(ROOT, 'assets'), 'rig.json'))),
      b.buffer.slice(b.byteOffset, b.byteOffset + b.length)
    );
  return { rig, A: buildAnatomy(rig) };
}

export function loadLib() {
  const l = J('lib.json');
  l.clips = {};
  try { Object.assign(l.fingers, J('poses.json')); } catch {}
  return l;
}

export const loadMove = (n, lib) => needClips(J(`moves/${n}.json`), lib);

export function needClips(m, lib) {
  for (const c of m.body?.clips || []) if (lib && !lib.clips[c.name]) lib.clips[c.name] = J(`assets/clips/${c.name}.json`);
  return m;
}

export const saveLib = l => {
  const { clips, ...r } = l;
  fs.writeFileSync(
    path.join(ROOT, 'lib.json'),
    JSON.stringify(r).replace(/"(fingers|hold|center|trigger|muzzle|via|release)":/g, '\n"$1":').replace(/\],"/g, '],\n  "')
  );
};
