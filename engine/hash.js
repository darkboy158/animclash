// identifies the exact motion and the exact engine a report was made with, whatever the file's layout
import { createHash } from 'crypto';
import fs from 'fs';
const sha = x => createHash('sha1').update(x).digest('hex').slice(0, 16), D = new URL('.', import.meta.url);
let rigKey, rigVal;

// the body itself counts too
const rigSum = () => {
  const u = new URL('../assets/rig.bin', D), st = fs.statSync(u), k = st.size + ':' + st.mtimeMs;
  if (k !== rigKey) {
    rigVal = sha(fs.readFileSync(u));
    rigKey = k;
  }
  return rigVal;
};

export const hashEngine = () => {
  const h = createHash('sha1');
  for (
    const f of [
      'math', 'rig', 'tracks', 'performer', 'mocap', 'bake', 'legs', 'ground', 'clearance', 'props', 'handmesh', 'collide',
      'verify', 'setpieces'
    ]
  ) h.update(fs.readFileSync(new URL(f + '.js', D)));
  h.update(fs.readFileSync(new URL('../lib.json', D)));
  h.update(rigSum());
  return h.digest('hex').slice(0, 16);
};

export const hashMove = raw => {
  const { name, ...m } = JSON.parse(raw);
  return sha(JSON.stringify(m));
};
