// Runs every test file. (Node 20 does not expand patterns such as test/**/*.test.mjs by itself.)
//   node test/run.mjs            all of them
//   node test/run.mjs check      only those with "check" in the path
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url)),
  want = process.argv[2] || '',
  files = fs.readdirSync(here, { recursive: true })
    .map(f => path.join('test', String(f)))
    .filter(f => f.endsWith('.test.mjs') && f.includes(want))
    .sort();
if (!files.length) {
  console.error(`No test file has "${want}" in its path.`);
  process.exit(2);
}
const r = spawnSync(
  process.execPath,
  ['--test', '--test-concurrency=4', ...files],
  { cwd: path.dirname(here), stdio: 'inherit' }
);
process.exit(r.status ?? 1);
