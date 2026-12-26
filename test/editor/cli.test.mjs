// The command line: its exit codes and its messages.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { folder, ROOT, samples } from './kit.mjs';

const dir = folder();
test.after(() => fs.rmSync(dir, { recursive: true }));

const run = (...args) => {
  const r = spawnSync(
    process.execPath,
    [path.join(ROOT, 'cli.mjs'), ...args],
    { cwd: dir, encoding: 'utf8', env: { ...process.env, CLASH_WORKERS: '3' } }
  );
  return { code: r.status, text: r.stdout + r.stderr };
};

test('help, version and the list work from any folder', () => {
  assert.match(run('help').text, /animclash check <file.glb>/);
  assert.equal(run('--version').text.trim(), JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'))).version);
  const list = run('list');
  assert.equal(list.code, 0);
  for (const m of samples) assert.ok(list.text.includes(m));
});

test('mistakes end with code 2 and one clear line', () => {
  for (
    const [args, says] of [
      [['dance'], /no command "dance"/],
      [['verify'], /Name a move/],
      [['verify', 'nothing'], /no move called nothing/],
      [['verify', 'reload', 'fast'], /The rate is a number/],
      [['export', 'reload', '--fps', '5'], /--fps is a number/],
      [['join', 'Bad Name', 'draw,reload'], /small letters/],
      [['join', 'draw', 'idle,draw'], /moves\/draw.json exists/],
      [['import', 'nothing.bvh'], /There is no file nothing.bvh/],
      [['import'], /animclash import <file.bvh>/]
    ]
  ) {
    const r = run(...args);
    assert.equal(r.code, 2, args.join(' ') + '\n' + r.text);
    assert.match(r.text, says);
    assert.ok(!/\n {4}at /.test(r.text), 'no stack trace');
  }
});

test('0 for a clean stretch, 1 for one that clashes', () => {
  const clean = run('verify', 'three_shots', '60', '--from', '0', '--to', '.2'),
    bad = run('verify', 'rough_draft', '60', '--from', '1', '--to', '1.2');
  assert.equal(clean.code, 0, clean.text);
  assert.equal(bad.code, 1, bad.text);
  assert.match(bad.text, /R:pistol_frame x hand_l .* frames, worst +\d+ crossings at 1\.\d+ s/);
});
