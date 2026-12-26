// Local-only server for animclash. No dependencies. Binds to this computer only.
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { spawn } from 'child_process';
import { hashMove, hashEngine } from './engine/hash.js';
const ROOT = path.dirname(fileURLToPath(import.meta.url)), PORT = +(process.env.PORT || 4177);
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.bin': 'application/octet-stream', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4',
  '.svg': 'image/svg+xml', '.wav': 'audio/wav'
};
const read = q => new Promise((ok, no) => {
  const c = [];
  let n = 0;
  q.on('data', d => {
    n += d.length;
    if (n > 256e6) {
      q.destroy();
      no(Error('too large'));
    }
    c.push(d);
  });
  q.on('end', () => ok(Buffer.concat(c)));
  q.on('error', no);
});
const safe = s => /^[\w][\w .()-]{0,80}$/.test(s) && !s.includes('..');

function send(q, r, file) {
  fs.stat(file, (e, st) => {
    if (e || !st.isFile()) {
      r.writeHead(404);
      return r.end('not found');
    }
    const h = {
        'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'no-cache',
        'Last-Modified': st.mtime.toUTCString()
      },
      m = /bytes=(\d*)-(\d*)/.exec(q.headers.range || '');
    if (m) {
      const a = m[1] ? +m[1] : st.size - +m[2], b = m[1] && m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1;
      r.writeHead(206, { ...h, 'Content-Range': `bytes ${a}-${b}/${st.size}`, 'Content-Length': b - a + 1 });
      return fs.createReadStream(file, { start: a, end: b }).pipe(r);
    }
    r.writeHead(200, { ...h, 'Content-Length': st.size });
    fs.createReadStream(file).pipe(r);
  });
}

const json = (r, o, c = 200) => {
  r.writeHead(c, { 'Content-Type': 'application/json' });
  r.end(JSON.stringify(o));
};

// only this tool's own page may talk to the server, never another website
const OWN = new Set([`localhost:${PORT}`, `127.0.0.1:${PORT}`]);
http.createServer(async (q, r) => {
  if (!OWN.has(q.headers.host) || (q.headers.origin && !OWN.has(q.headers.origin.replace(/^https?:\/\//, '')))) {
    r.writeHead(403);
    return r.end();
  }
  try {
    const u = new URL(q.url, 'http://x'), p = decodeURIComponent(u.pathname);
    if (p === '/api/moves') {
      const eng = hashEngine();
      return json(
        r,
        fs.readdirSync(path.join(ROOT, 'moves')).filter(f => f.endsWith('.json')).map(f => {
          const n = f.slice(0, -5),
            raw = fs.readFileSync(path.join(ROOT, 'moves', f)),
            m = JSON.parse(raw),
            o = { file: n, name: m.name, length: m.length };
          try { o.thumb = fs.statSync(path.join(ROOT, 'moves', n + '.jpg')).mtimeMs; } catch {}
          try {
            const q = JSON.parse(fs.readFileSync(path.join(ROOT, 'reports', n + '.json')));
            o.report = { fps: q.fps, frames: q.frames, bad: q.bad, stale: q.hash !== hashMove(raw) || q.engine !== eng };
          } catch {}
          return o;
        })
      );
    }
    if (p === '/api/clips')
      return json(
        r,
        fs.readdirSync(path.join(ROOT, 'assets/clips')).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)).sort()
      );
    if (p.startsWith('/api/pose/') && q.method === 'PUT') {
      const n = p.slice(10), v = JSON.parse(await read(q));
      if (!/^[a-z0-9_]{1,40}$/.test(n) || !Array.isArray(v) || v.length !== 21 || !v.every(Number.isFinite))
        return json(r, { error: 'bad pose' }, 400);
      const f = path.join(ROOT, 'poses.json');
      let a = {};
      try { a = JSON.parse(fs.readFileSync(f)); } catch {}
      a[n] = v;
      fs.writeFileSync(f, JSON.stringify(a, null, 0).replace(/\],/g, '],\n'));
      return json(r, { ok: true });
    }
    if (p === '/poses.json' && !fs.existsSync(path.join(ROOT, 'poses.json'))) return json(r, {});
    if (p.startsWith('/api/move/') && q.method === 'PUT') {
      const n = p.slice(10);
      if (!safe(n)) return json(r, { error: 'bad name' }, 400);
      const b = await read(q);
      JSON.parse(b);
      const f = path.join(ROOT, 'moves', n + '.json');
      if (fs.existsSync(f)) {
        const h = path.join(ROOT, 'moves', 'history');
        fs.mkdirSync(h, { recursive: true });
        fs.copyFileSync(f, path.join(h, `${n}.${Date.now()}.json`));
      }
      fs.writeFileSync(f, b);
      return json(r, { ok: true });
    }
    // the picture in the list
    if (p.startsWith('/api/thumb/') && q.method === 'POST') {
      const n = p.slice(11);
      if (!safe(n) || !fs.existsSync(path.join(ROOT, 'moves', n + '.json'))) return json(r, { error: 'bad name' }, 400);
      fs.writeFileSync(path.join(ROOT, 'moves', n + '.jpg'), await read(q));
      return json(r, { ok: true });
    }
    if (p.startsWith('/api/shot/') && q.method === 'POST') {
      const n = p.slice(10);
      if (!safe(n)) return json(r, { error: 'bad name' }, 400);
      fs.mkdirSync(path.join(ROOT, 'captures'), { recursive: true });
      fs.writeFileSync(path.join(ROOT, 'captures', n), await read(q));
      return json(r, { ok: true });
    }
    if (p.startsWith('/api/run/') && q.method === 'POST') {
      // verify / export jobs, fixed command list
      const job = p.slice(9), body = JSON.parse((await read(q)).toString() || '{}'), name = body.move || '';
      if (!['verify', 'export', 'solve'].includes(job) || !safe(name)) return json(r, { error: 'unknown job' }, 400);
      const c = spawn(
        process.execPath,
        ['cli.mjs', job, name],
        { cwd: ROOT, windowsHide: true, env: { ...process.env, CLASH_EDITOR: '1' } }
      );
      r.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
      c.stdout.pipe(r, { end: false });
      c.stderr.pipe(r, { end: false });
      c.on('close', k => r.end(`\n[exit ${k}]`));
      return;
    }
    const f = path.normalize(path.join(ROOT, p === '/' ? 'app/index.html' : p === '/check/' ? 'check/index.html' : p));
    if (!f.startsWith(ROOT + path.sep)) {
      r.writeHead(403);
      return r.end();
    }
    send(q, r, f);
  } catch (e) {
    if (!r.headersSent) json(r, { error: String(e.message || e) }, 500);
    else r.end();
  }
}).on('error', async e => {
  // started twice: the first one is still serving, so just say so
  if (e.code !== 'EADDRINUSE') throw e;
  let ours = false;
  try { ours = (await (await fetch(`http://localhost:${PORT}/`)).text()).includes('animclash'); } catch {}
  console.log(
    ours
      ? `The editor is already running. Use the browser tab: http://localhost:${PORT}`
      : `Another program is using port ${PORT}. Close it, or choose another port: node cli.mjs --port 4180`
  );
  process.exit(ours ? 0 : 1);
}).listen(
  PORT,
  '127.0.0.1',
  () => console.log(
    `animclash is running.\nOpen  http://localhost:${PORT}\nLeave this window open while you work. Close it to stop.`
  )
);
