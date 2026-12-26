// The local server: only this computer and only its own page may use it, and nothing outside the folder is served.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { ROOT } from './kit.mjs';

const PORT = 4300 + process.pid % 500, NAME = 'zz_test_' + process.pid, file = path.join(ROOT, 'moves', NAME + '.json');
let server;
test.before(async () => {
  server = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, env: { ...process.env, PORT } });
  await new Promise((ok, no) => {
    server.stdout.on('data', d => { if (String(d).includes('is running')) ok(); });
    server.stderr.on('data', d => no(Error(d)));
  });
});
test.after(() => {
  server.kill();
  fs.rmSync(file, { force: true });
  const old = path.join(ROOT, 'moves', 'history');
  if (fs.existsSync(old))
    for (const f of fs.readdirSync(old)) if (f.startsWith(NAME)) fs.rmSync(path.join(old, f));
});

// A request with full control over its headers and its path.
const ask = (method, at, { headers = {}, body } = {}) => new Promise((ok, no) => {
  const q = http.request(
    { host: '127.0.0.1', port: PORT, method, path: at, headers: { host: `localhost:${PORT}`, ...headers } },
    r => {
      let text = '';
      r.on('data', d => { text += d; });
      r.on('end', () => ok({ status: r.statusCode, text, headers: r.headers }));
    }
  );
  q.on('error', no);
  q.end(body);
});

test('it gives the page and the list of moves', async () => {
  assert.match((await ask('GET', '/')).text, /<title>animclash/);
  const list = JSON.parse((await ask('GET', '/api/moves')).text);
  assert.ok(list.some(m => m.file === 'reload' && m.length === 3 && m.thumb > 0));
});

test(
  'another website or another name for this computer is refused',
  async () => {
    for (
      const headers of [
        { host: 'evil.example' }, { host: `evil.example:${PORT}` }, { origin: 'https://evil.example' },
        { origin: `http://evil.example:${PORT}` }, { origin: 'null' }
      ]
    ) assert.equal((await ask('GET', '/api/moves', { headers })).status, 403, JSON.stringify(headers));
    assert.equal((await ask('GET', '/api/moves', { headers: { origin: `http://localhost:${PORT}` } })).status, 200);
  }
);

test('no file outside the folder', async () => {
  const outside = path.join(ROOT, '..', NAME + '.txt');
  fs.writeFileSync(outside, 'secret');
  try {
    for (
      const p of [
        `/../${NAME}.txt`, `/%2e%2e/${NAME}.txt`, `/..%5c${NAME}.txt`, `/app/..%2f..%2f${NAME}.txt`,
        `/app/%2e%2e%5c%2e%2e%5c${NAME}.txt`
      ]
    ) {
      const r = await ask('GET', p);
      assert.ok(r.status >= 400 && !r.text.includes('secret'), p + ' ' + r.status);
    }
  } finally { fs.rmSync(outside); }
});

test(
  'a move is saved, the version before it is kept, and bad names are refused',
  async () => {
    const one = '{"name":"A","length":1,"tracks":{}}', two = '{"name":"B","length":1,"tracks":{}}';
    assert.equal((await ask('PUT', '/api/move/' + NAME, { body: one })).status, 200);
    assert.equal((await ask('PUT', '/api/move/' + NAME, { body: two })).status, 200);
    assert.equal(fs.readFileSync(file, 'utf8'), two);
    const old = fs.readdirSync(path.join(ROOT, 'moves', 'history')).filter(f => f.startsWith(NAME));
    assert.equal(old.length, 1);
    assert.equal(fs.readFileSync(path.join(ROOT, 'moves', 'history', old[0]), 'utf8'), one);
    for (const n of ['..%2fevil', '..%5cevil', 'a%2fb', 'c:evil'])
      assert.equal((await ask('PUT', '/api/move/' + n, { body: one })).status, 400, n);
    assert.equal((await ask('PUT', '/api/move/' + NAME, { body: 'no json' })).status, 500);
    assert.equal(fs.readFileSync(file, 'utf8'), two);
  }
);

test('only the three known jobs can be started', async () => {
  for (const [job, move] of [['rm', 'reload'], ['verify', '../x'], ['export', '--help'], ['solve', '']])
    assert.equal((await ask('POST', '/api/run/' + job, { body: JSON.stringify({ move }) })).status, 400, `${job} ${move}`);
});
