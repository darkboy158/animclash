// The browser page cannot be opened by Node, but some mistakes can be seen in its text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { exampleGlb } from '../../check/example.js';
import { readGltf } from '../../check/gltf.js';
import { checkModel } from '../../check/clash.js';

const folder = new URL('../../check/', import.meta.url),
  read = name => readFileSync(new URL(name, folder), 'utf8'),
  html = read('index.html'),
  page = read('page.js');
test('every element that the script asks for is in the page', () => {
  const ids = new Set([...html.matchAll(/ id="([^"]+)"/g)].map(m => m[1])),
    used = new Set([...page.matchAll(/\$\('([^']+)'\)/g)].map(m => m[1]));
  assert.ok(used.size > 25);
  assert.deepEqual([...used].filter(id => !ids.has(id)), []);
});
test('nothing in this folder loads anything from the network', () => {
  assert.match(html, /default-src 'none'/);
  assert.match(html, /connect-src 'none'/);
  assert.doesNotMatch(html, /(src|href)="(https?:)?\/\//);
  for (const name of readdirSync(folder)) {
    const text = read(name).replace(/http:\/\/www\.w3\.org\/2000\/svg/g, '');
    assert.doesNotMatch(text, /\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|https?:\/\//, name);
  }
});
test('only the files for Node import Node modules', () => {
  for (const name of readdirSync(folder).filter(n => n.endsWith('.js'))) assert.doesNotMatch(read(name), /from 'node:/, name);
});
test('the example: the first clip has the faults that the page shows, the second only the torch that touches the finger', () => {
  const [first, second] = checkModel(readGltf(exampleGlb()), { rate: 12 }).clips,
    has = (clip, a, b) => clip.clashes.some(c => [c.a.part, c.b.part].includes(a) && [c.a.part, c.b.part].includes(b));
  assert.ok(has(first, 'Torch', 'Jacket') && has(first, 'Body', 'Jacket') && has(first, 'Torch', 'Hands'));
  assert.deepEqual(second.clashes.map(c => [c.a.part, c.b.part].sort().join()), ['Hands,Torch']);
  assert.ok(second.clashes[0].depthCm < .5);
});
