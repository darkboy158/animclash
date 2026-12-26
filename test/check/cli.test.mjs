// The command line: exit codes, files, threads.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { run } from '../../check/cli.mjs';
import { checkFile } from '../../check/node.mjs';
import { build } from './make_samples.mjs';
import { boxes } from './small.mjs';

const folder = mkdtempSync(join(tmpdir(), 'animclash-test-')),
  at = name => join(folder, name),
  CLI = fileURLToPath(new URL('../../check/cli.mjs', import.meta.url));
test.after(() => rmSync(folder, { recursive: true, force: true }));
const pair = (name = 'Box') =>
  boxes([
    { name: 'Wall', half: [.5, .5, .5], at: [0, 0, 0] },
    { name, half: [.05, .05, .05], at: [1.05, .01, .02], keys: [[0, 1.05, .01, .02], [.5, .49, .01, .02], [1, 1.05, .01, .02]] }
  ]);
writeFileSync(at('box.glb'), pair().glb());
writeFileSync(at('arm.glb'), build('arm through torso').glb);
const call = async (...args) => {
  const lines = [], errors = [], code = await run(args, { out: s => lines.push(s), err: s => errors.push(s) });
  return { code, out: lines.join('\n'), err: errors.join('\n') };
};

test('exit code 1 and a readable line when a clash is found', async () => {
  const r = await call(at('box.glb'));
  assert.equal(r.code, 1);
  assert.match(r.out, /1 place where something cuts through, at 60 samples per second/);
  assert.match(r.out, /Box and Wall|Wall and Box/);
  assert.match(r.out, /6\.0 cm deep/);
  assert.match(r.out, /--rate 240/);
});
test('exit code 0 when the contact is allowed, on the command line or in a settings file', async () => {
  assert.equal((await call(at('box.glb'), '--allow', 'Box:Wall')).code, 0);
  writeFileSync(at('ok.json'), JSON.stringify({ rate: 120, allow: [{ a: ['Box'], b: ['Wall'] }] }));
  const r = await call(at('box.glb'), '--config', at('ok.json'));
  assert.equal(r.code, 0);
  assert.match(r.out, /No clash found at 120 samples per second\./);
  assert.match(r.out, /Allowed contacts touched/);
  assert.match((await call(at('box.glb'), '--config', at('ok.json'), '--rate=240')).out, /at 240 samples/);
});
test('exit code 2 when it could not run, with the reason', async () => {
  writeFileSync(at('bad.json'), '{ "rate": ');
  writeFileSync(at('text.glb'), 'this is not a model at all');
  writeFileSync(at('still.glb'), boxes([{ name: 'A', half: [1, 1, 1], at: [0, 0, 0] }]).glb().slice());
  writeFileSync(at('apart.gltf'), pair().gltf('../outside.bin'));
  for (const [args, pattern] of [
    [[at('none.glb')], /There is no file/],
    [[at('text.glb')], /not a \.glb/],
    [[at('box.glb'), '--clip', 'run'], /no clip called "run".*"move"/],
    [[at('box.glb'), '--config', at('bad.json')], /not valid JSON/],
    [[at('box.glb'), '--config', at('no.json')], /could not be read/],
    [[at('box.glb'), '--fast'], /Unknown option --fast/],
    [[at('box.glb'), '--rate'], /needs a value/],
    [[at('box.glb'), '--rate', 'abc'], /rate/],
    [[at('box.glb'), at('arm.glb')], /Only one file/],
    [[], /node check\/cli\.mjs/],
    [[at('apart.gltf')], /outside its own folder/]
  ]) {
    const r = await call(...args);
    assert.equal(r.code, 2, args.join(' '));
    assert.match(r.err, pattern);
    assert.doesNotMatch(r.err, /\n\s+at /);
  }
});
test('it also runs alone, and gives its exit code to the shell', () => {
  const go = (...args) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8' });
  assert.equal(go(at('box.glb')).status, 1);
  assert.equal(go(at('box.glb'), '--allow', '*:*').status, 0);
  assert.equal(go('nothing.glb').status, 2);
  assert.match(go('--help').stdout, /Exit codes/);
});
test('--list shows clips, parts and bones', async () => {
  const r = await call(at('arm.glb'), '--list');
  assert.equal(r.code, 0);
  assert.match(r.out, /arm through torso {2}0\.00 to 1\.60 s/);
  assert.match(r.out, /Jacket/);
  assert.match(r.out, /forearm_r/);
});
test('a .gltf with its numbers in a file next to it', async () => {
  const p = pair();
  writeFileSync(at('two.gltf'), p.gltf('two%20parts.bin'));
  writeFileSync(at('two parts.bin'), p.binary);
  assert.equal((await call(at('two.gltf'))).code, 1);
});
test('several threads give the same report as one', async () => {
  const [one, many] = [
    await checkFile(at('arm.glb'), { rate: 60 }, { workers: 1 }),
    await checkFile(at('arm.glb'), { rate: 60 }, { workers: 3 })
  ];
  assert.ok(one.clips[0].clashes.length);
  assert.deepEqual(many, one);
});
test('the JSON and the page hold the result, and names in the model cannot put code into the page', async () => {
  const bad = '</script><img src=x onerror=alert(1)>';
  writeFileSync(at('bad.glb'), pair(bad).glb());
  const r = await call(at('bad.glb'), '--json', at('r.json'), '--html', at('r.html'));
  assert.equal(r.code, 1);
  const report = JSON.parse(readFileSync(at('r.json'), 'utf8')), page = readFileSync(at('r.html'), 'utf8');
  assert.equal(report.tool, 'animclash');
  assert.deepEqual([report.clips[0].clashes[0].a.part, report.clips[0].clashes[0].b.part].sort(), [bad, 'Wall'].sort());
  assert.ok(!page.includes('<img'));
  assert.equal(page.match(/<\/script>/g).length, 1);
  assert.match(page, /Content-Security-Policy" content="default-src 'none'/);
  assert.doesNotMatch(page, /https?:\/\//);
  assert.match(page, /&lt;img/);
});
