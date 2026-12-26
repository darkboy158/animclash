import { makeRig, newPose, finishPose } from '../engine/rig.js';
import { v3, Q, T } from '../engine/math.js';
import * as P from '../engine/performer.js';
import { bake, poseFrame } from '../engine/bake.js';
import { Gfx, propMat } from './gfx.js';
import * as Env from './env.js';
import { propParts, KINDS } from '../engine/props.js';
const $ = s => document.querySelector(s), j = u => fetch(u, { cache: 'no-store' }).then(r => r.json());
const app = window.CLASH = { t: 0, cam: 'fp', view: 0, samples: 1, w: 1280, h: 720 };
const [rj, rb, lib] = await Promise.all([
  j('/assets/rig.json'),
  fetch('/assets/rig.bin').then(r => r.arrayBuffer()),
  j('/lib.json')
]);
lib.clips = {};
Object.assign(lib.fingers, await j('/poses.json'));
app.lib = lib;
const rig = app.rig = makeRig(rj, rb), A = app.A = P.buildAnatomy(rig), gfx = app.gfx = new Gfx($('#view'));
gfx.setRig(rig);
app.envs = { street: Env.street(), square: Env.street(860), stage: Env.stage() };
app.setEnv = n => {
  app.envName = n;
  gfx.setEnv(app.envs[n]);
};
app.setEnv('street');
gfx.resize(app.w, app.h);
app.solid = move => {
  const k = JSON.stringify(move?.set || []);
  if (k === app.solidKey) return;
  app.solidKey = k;
  gfx.setSolid(Env.pieces(move?.set));
};
app.set = (move, o) => {
  app.solid(move);
  const t0 = performance.now();
  app.move = move;
  app.M = bake(rig, A, move, lib, o);
  app.bakeMs = performance.now() - t0;
  // a dive to the side needs a wider street
  if (/street|square/.test(app.envName)) {
    const far = app.M.F.reduce((a, f) => Math.max(a, Math.abs(f.V.p[1])), 0), n = far > 170 && !move.wall ? 'square' : 'street';
    if (n !== app.envName) app.setEnv(n);
  }
  return app.bakeMs;
};
app.need = async m => {
  for (const c of m.body?.clips || []) if (!lib.clips[c.name]) lib.clips[c.name] = await j(`/assets/clips/${c.name}.json`);
};
app.load = async n => {
  const m = await j(`/moves/${n}.json`);
  await app.need(m);
  return app.set(m);
};
const pose = newPose(rig);
app.row = i => {
  const M = app.M;
  poseFrame(M, i, pose);
  finishPose(rig, pose);
  const props = [];
  for (const [id, x] of Object.entries(M.F[i].prop || {})) {
    if (x.hide) continue;
    const k = M.C.props[id].kind, left = M.C.props[id].left, at = M.C.props[id].keys[x.key].at;
    for (const q of propParts(k, x, x.slide || 0, M.F[i].trigger?.[at] || 0, left))
      props.push({ meshes: [q.mesh], mat: propMat(q.t) });
  }
  return { mats: pose.mats.slice(), props };
};
app.camera = f => {
  const c = app.cam;
  if (c.side)
    return {
      p: [f.R.p[0] + (c.dx || 0), f.R.p[1] - c.side * (c.dist || 360), (c.z || 75) + (f.floor || 0)],
      q: [0, 0, Math.sin(c.side * Math.PI / 4), Math.cos(c.side * Math.PI / 4)],
      fov: c.fov || 40
    };
  if (c === 'fp') return { p: f.cam.p, q: f.cam.q, fov: f.cam.fov || app.fov || 82, hands: app.handsFov ?? 66 };
  const d = c.dir, o = v3.add(v3.add(f.V.p, Q.rot(Q.euler(0, 0, 0), c.at || [25, 0, -18])), v3.mul(v3.norm(d), -c.dist));
  const X = v3.norm(d), Y = v3.norm(v3.cross([0, 0, 1], X)), Z = v3.cross(X, Y);
  return { p: o, q: Q.basis(X, Y, Z), fov: c.fov || 40 };
};
app.scene = i => {
  const M = app.M, f = M.F[i], row = app.row(i), fl = [];
  for (const e of M.C.events)
    if (e.type === 'fire') {
      const x = f.t - e.t;
      if (x >= -.001 && x < .034) {
        const s = e.hand || 'r',
          id = Object.keys(M.C.props).find(
            k => f.prop[k] && KINDS[M.C.props[k].kind].fires && M.C.props[k].keys[f.prop[k].key].at === s
          ),
          pr = f.prop[id];
        if (pr) fl.push({ p: T.pt(pr, lib.muzzle[M.C.props[id].kind]), k: x < .017 ? 1 : .35, seed: e.t * 37 });
      }
    }
  return {
    rows: [row],
    cam: app.camera(f),
    focus: v3.add(f.V.p, Q.rot(f.V.q, [30, 0, -20])),
    view: app.view,
    hide: null,
    flash: fl[0],
    dof: app.dof,
    look: app.look
  };
};
app.draw = (t = app.t, o) => {
  app.t = t;
  const M = app.M, i = Math.max(0, Math.min(M.N - 1, Math.round(t * M.fps))), S = [];
  const n = app.samples;
  for (let k = 0; k < n; k++) S.push(app.scene(Math.max(0, Math.min(M.N - 1, i + (k - (n >> 1))))));
  gfx.render(S, { time: t, ...app.grade, ...o });
};
app.png = (q = .9) => new Promise(r => gfx.canvas.toBlob(b => r(b), 'image/jpeg', q));
app.shot = async (n, t, o) => {
  app.draw(t, o);
  const b = await app.png();
  await fetch('/api/shot/' + n, { method: 'POST', body: b });
  return n;
};
app.sheet = async (name, times, cols = 4, w = 640) => {
  const h = Math.round(w * app.h / app.w), c = document.createElement('canvas');
  c.width = w * cols;
  c.height = h * Math.ceil(times.length / cols);
  const g = c.getContext('2d');
  g.font = '14px monospace';
  for (const [k, t] of times.entries()) {
    app.draw(t);
    g.drawImage(gfx.canvas, (k % cols) * w, Math.floor(k / cols) * h, w, h);
    g.fillStyle = '#ffd34d';
    g.fillText(t.toFixed(3), (k % cols) * w + 6, Math.floor(k / cols) * h + 16);
  }
  const b = await new Promise(r => c.toBlob(r, 'image/jpeg', .88));
  await fetch('/api/shot/' + name, { method: 'POST', body: b });
  return name;
};
// contact sheets for judging a move by eye: app.fp('dive', 'name', .2, 1.4, 24) through the eyes, app.side(...) from
// the side; saved in captures/
app.R = (a, b, n) => Array.from({ length: n }, (_, i) => +(a + (b - a) * i / Math.max(1, n - 1)).toFixed(3));
app.fp = async (n, f, a, b, k = 24, c = 6, w = 320) => {
  await app.load(n);
  app.setEnv('street');
  app.cam = 'fp';
  await app.sheet(f + '_fp.jpg', app.R(a, b, k), c, w);
};
app.side = async (n, f, a, b, k = 12) => {
  await app.load(n);
  app.setEnv('stage');
  app.cam = { side: 1, dist: 430, fov: 40, z: 105 };
  await app.sheet(f + '_side.jpg', app.R(a, b, k), 6, 320);
  app.cam = 'fp';
};
const bare = new URLSearchParams(location.search).has('bare');
document.body.classList.toggle('bare', bare);
app.ready = true;
if (!bare)
  try {
    await import('./ui/ui.js');
  } catch (e) {
    const t = document.querySelector('#toast');
    t.textContent = 'The editor did not load completely. Is its server still running? Reload the page to try again.';
    t.className = 'on bad';
    throw e;
  }
