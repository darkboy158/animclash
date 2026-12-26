// The browser page. It draws and plays the character; the testing itself runs in Web Workers (page-worker.js).
// Nothing is sent anywhere: the page has no network code, and its security policy forbids connections.
import { readGltf } from './gltf.js';
import { Poser } from './pose.js';
import { View } from './view.js';
import { ruleText } from './clash.js';
import { byEvent, clipText, depthText, pairText, plural, ruleFor, timeText } from './words.js';

const $ = id => document.getElementById(id),
  body = document.body,
  make = (tag, props = {}, ...children) => {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...children);
    return e;
  };
document.documentElement.classList.add('ready');
const TINTS = [
  [.70, .67, .63],
  [.33, .46, .48],
  [.80, .62, .30],
  [.52, .58, .44],
  [.58, .47, .52],
  [.44, .50, .62],
  [.68, .54, .42],
  [.42, .42, .42]
];

const view = new View($('canvas'), { onError: message => { $('legend').textContent = message; } }),
  night = matchMedia('(prefers-color-scheme: dark)');
const setTheme = () => { view.dark = night.matches; view.changed(); };
setTheme();
night.addEventListener('change', setTheme);

// ---- state
let file = null; // { name, bytes, files, model, poser, positions, world }
let pool = [], ticket = 0, about = null, rules = [], results = new Map(), run = null, chosen = null;
let time = 0, playing = false, before = 0;
const clip = () => file.model.clips[Number($('clip').value) || 0],
  state = name => { body.dataset.state = name; },
  paint = () => new Promise(r => requestAnimationFrame(() => setTimeout(r)));

// ---- opening a file
async function open(list) {
  const all = [...list], main = all.find(f => /\.glb$/i.test(f.name)) || all.find(f => /\.gltf$/i.test(f.name));
  if (!all.length) return;
  if (!main)
    return trouble(/\.fbx$/i.test(all[0].name)
      ? 'This is an FBX file. Open it in a 3D program, for example Blender, and export it as .glb.'
      : 'There is no .glb or .gltf file here. Export your character as glTF 2.0 (.glb) with its animation.');
  busy('Reading the file');
  await paint();
  const files = {};
  for (const f of all) if (f !== main) files[f.name] = new Uint8Array(await f.arrayBuffer());
  try {
    await load(main.name, new Uint8Array(await main.arrayBuffer()), files);
  } catch (error) { trouble(error.message, error); }
}

async function example() {
  busy('Making the example character');
  const worker = new Worker(new URL('./page-worker.js', import.meta.url), { type: 'module' });
  try {
    const bytes = await new Promise((ok, no) => {
      worker.onmessage = e => e.data.type === 'example' ? ok(e.data.bytes) : no(new Error(e.data.message));
      worker.onerror = () => no(new Error('The worker of this page could not start.'));
      worker.postMessage({ type: 'example' });
    });
    await load('example.glb', bytes, {});
  } catch (error) { trouble(error.message, error); } finally {
    worker.terminate();
  }
}

function busy(text) {
  stop();
  ticket++;
  for (const w of pool) w.terminate();
  pool = [];
  state('loading');
  $('loadingText').textContent = text;
}

function trouble(text, error) {
  if (error && !/GltfError|OptionError|^Error$/.test(error.name)) console.error(error);
  ticket++;
  for (const w of pool) w.terminate();
  pool = [];
  view.count = 0;
  view.changed();
  state('error');
  $('errorText').textContent = text;
  $('file').textContent = '';
  $('result').hidden = true;
  $('intro').hidden = false;
}

async function load(name, bytes, files) {
  const model = readGltf(bytes, uri => files[uri] || files[uri.split('/').pop()]);
  if (!model.clips.length)
    throw new Error('This file has a shape but no animation clip, so there is nothing to check over time. Export it together with its animation.');
  const poser = new Poser(model),
    count = poser.parts.reduce((s, p) => s + p.count, 0),
    triangles = poser.parts.reduce((s, p) => s + p.prim.F.length / 3, 0);
  if (!triangles) throw new Error('This file has no surface, so there is nothing to check.');
  const index = new Uint32Array(triangles * 3), parts = [];
  let v = 0, t = 0;
  poser.parts.forEach((p, i) => {
    const { F, color } = p.prim, plain = color.every(c => c > .78);
    index.set(v ? F.map(x => x + v) : F, t * 3);
    parts.push({
      first: t,
      count: F.length / 3,
      color: plain ? TINTS[i % TINTS.length] : color.slice(0, 3).map(c => Math.max(0, Math.min(1, c)) ** (1 / 2.2) * .96 + .02)
    });
    p.at = v * 3;
    v += p.count;
    t += F.length / 3;
  });
  file = {
    name,
    bytes,
    files,
    model,
    poser,
    positions: new Float32Array(count * 3),
    world: new Float64Array(model.nodes.length * 16)
  };
  rules = [];
  results = new Map();
  chosen = null;
  about = null;
  run = null;
  $('clip').replaceChildren(...model.clips.map((c, i) => make('option', { value: i, textContent: c.name })));
  $('file').textContent = `${name}, ${plural(triangles, 'triangle')}`;
  time = clip().start;
  pose();
  view.setMesh({ positions: file.positions, index, parts });
  frameAll();
  $('loadingText').textContent = `Measuring ${plural(triangles, 'triangle')}`;
  await paint();
  const mine = ++ticket;
  // each thread holds its own copy of the file; four are enough for a page
  pool = Array.from(
    { length: Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) },
    () => new Worker(new URL('./page-worker.js', import.meta.url), { type: 'module' })
  );
  about = await prepare({ type: 'open', bytes, files, options: options() }, mine);
  if (mine !== ticket) return;
  $('intro').hidden = true;
  $('result').hidden = false;
  state('ready');
  view.changed();
  test();
  play();
}

const options = () => ({ allow: rules });

// Sends the same message to all threads and waits for all of them.
function prepare(message, mine) {
  return Promise.all(pool.map(w =>
    new Promise((ok, no) => {
      w.onerror = e => no(new Error(e.message || 'The worker of this page could not start.'));
      w.onmessage = e => {
        const m = e.data;
        if (m.job !== mine) return;
        if (m.type === 'error') no(new Error(m.message)); else ok(m.describe);
      };
      w.postMessage({ ...message, job: mine });
    })))
    .then(all => all[0]);
}

// ---- testing one clip
async function test() {
  const c = clip(), rate = Number($('rate').value), key = `${c.index} ${rate}`;
  if (results.has(key)) { run = results.get(key); show(); return; }
  const mine = ++ticket, n = Math.ceil((c.end - c.start) * rate - 1e-4) + 1;
  run = { clip: c, rate, samples: new Array(n), done: 0, result: null };
  chosen = null;
  show();
  const current = run, size = Math.max(4, Math.min(24, Math.ceil(n / pool.length / 6))), jobs = [];
  for (let from = 0; from < n; from += size) jobs.push(from);
  jobs.reverse();
  try {
    await Promise.all(pool.map(w => new Promise((ok, no) => {
      const next = () => {
        if (mine !== ticket || !jobs.length) return ok();
        const from = jobs.pop();
        w.postMessage({ type: 'test', job: mine, clip: c.index, rate, from, to: from + size });
      };
      w.onmessage = e => {
        const m = e.data;
        if (m.job !== mine) return mine === ticket ? undefined : ok();
        if (m.type === 'error') return no(new Error(m.message));
        m.samples.forEach((s, i) => { current.samples[m.from + i] = s; });
        current.done += m.samples.length;
        progress(current);
        next();
      };
      next();
    })));
    if (mine !== ticket) return;
    current.result = await new Promise((ok, no) => {
      pool[0].onmessage = e => {
        if (e.data.job !== mine) return;
        e.data.type === 'joined' ? ok(e.data.clip) : no(new Error(e.data.message));
      };
      pool[0].postMessage({ type: 'join', job: mine, clip: c.index, rate, samples: current.samples });
    });
    if (mine !== ticket) return;
    results.set(key, current);
    show();
  } catch (error) { if (mine === ticket) trouble(`The test stopped: ${error.message}`, error); }
}

async function retest() {
  const mine = ++ticket;
  results = new Map();
  try {
    about = await prepare({ type: 'options', options: options() }, mine);
    if (mine === ticket) test();
  } catch (error) { if (mine === ticket) trouble(error.message, error); }
}

function progress(r) {
  if (r !== run) return;
  const part = r.done / r.samples.length;
  $('tested').style.width = `${part * 100}%`;
  $('verdict').textContent = `Testing, ${Math.floor(part * 100)} %`;
  graph();
  if (!playing) light();
}

// ---- showing the result
function show() {
  const { result, clip: c, rate } = run, list = $('list');
  $('tested').style.width = result ? '100%' : '0';
  ruler(c);
  graph();
  list.replaceChildren();
  $('lanes').replaceChildren();
  $('next').replaceChildren();
  $('saveReport').disabled = !result;
  $('allowedBox').hidden = !rules.length;
  $('allowed')
    .replaceChildren(...rules.map((r, i) =>
      make(
        'li',
        {},
        make('span', { textContent: `${short(r.a)} with ${short(r.b)}` }),
        make('button', {
          className: 'plain small',
          type: 'button',
          textContent: 'Remove',
          ariaLabel: `Remove ${short(r.a)} with ${short(r.b)}`,
          onclick: () => { rules = rules.filter((_, k) => k !== i); retest(); }
        })
      )));
  if (about) {
    const { always, notes } = about;
    $('alwaysBox').hidden = !always.length;
    $('alwaysBox').querySelector('summary').textContent = `Already in the rest pose (${always.length})`;
    $('always')
      .replaceChildren(...always.map(a =>
        make('li', { textContent: pairText(a) + (a.kind === 'inside' ? ', completely inside' : '') })));
    $('noteBox').hidden = !notes.length;
    $('notes').replaceChildren(...notes.map(n => make('li', { textContent: n })));
  }
  if (!result) {
    $('verdict').textContent = 'Testing';
    $('detail').textContent = `${c.name}, ${rate} moments per second.`;
    $('legend').textContent = 'The character plays while the test runs.';
    light();
    return;
  }
  const events = byEvent(result);
  $('verdict').textContent = result.clashes.length ? clipText(result) : `${clipText(result)}.`;
  $('detail').textContent = `${plural(result.samples, 'moment')} of “${c.name}” tested.${result.allowedSamples ? ` Allowed contacts touched in ${result.allowedSamples} of them.` : ''}`;
  if (rate < 240)
    $('next')
      .append(make('button', {
        className: result.clashes.length ? 'plain' : 'solid',
        type: 'button',
        textContent: 'Test at 240 per second',
        onclick: () => { $('rate').value = '240'; test(); }
      }));
  $('legend').textContent = result.clashes.length
    ? `Red: how deep the clashes go, up to ${Math.max(0, ...result.clashes.map(x => x.depthCm || 0)).toFixed(1)} cm. One line below for each place.`
    : 'Nothing red: no clash in the tested moments.';
  const span = c.end - c.start || 1;
  events.forEach((group, i) => {
    const [first, ...more] = group, from = Math.min(...group.map(g => g.from)), to = Math.max(...group.map(g => g.to));
    const bar = make('button', { type: 'button', title: pairText(first), onclick: e => { e.stopPropagation(); choose(i); } });
    bar.setAttribute('aria-label', `${pairText(first)}, ${timeText({ from, to })}`);
    bar.style.left = `${(from - c.start) / span * 100}%`;
    bar.style.width = `${(to - from) / span * 100}%`;
    $('lanes').append(make('div', { className: 'lane' }, bar));
    const box = make('div', { className: 'more', hidden: true });
    if (more.length)
      box.append(make(
        'ul',
        {},
        ...more.slice(0, 12)
          .map(m =>
            make(
              'li',
              {},
              make('span', { textContent: `${pairText(m)}, ${depthText(m)}` }),
              make('button', {
                className: 'plain small',
                type: 'button',
                textContent: 'Allow',
                ariaLabel: `Allow ${pairText(m)}`,
                onclick: () => allow([m])
              })
            ))
      ));
    box.append(make('button', {
      className: 'plain small',
      type: 'button',
      textContent: more.length ? 'Allow all contacts here' : 'Allow this contact',
      onclick: () => allow(group)
    }));
    const jump = make(
      'button',
      { className: 'jump', type: 'button', onclick: () => choose(i) },
      make('b', { textContent: pairText(first) }),
      make(
        'span',
        {},
        `${timeText({ from, to })}, `,
        make('span', { className: 'deep', textContent: depthText(first) }),
        first.kind === 'inside' ? ', completely inside' : '',
        more.length ? `, ${plural(more.length, 'more pair')} of surfaces` : ''
      )
    );
    list.append(make('li', {}, jump, box));
  });
  light();
}

const short = names => {
  const parts = new Map();
  for (const n of names) {
    const m = /^(.+)\[(.+)\]$/.exec(n), k = m ? m[1] : n;
    if (!parts.has(k)) parts.set(k, []);
    if (m) parts.get(k).push(m[2]);
  }
  return [...parts].map(([k, b]) =>
    b.length ? `${k} (${b.slice(0, 3).join(', ')}${b.length > 3 ? ` and ${b.length - 3} more` : ''})` : k)
    .join(', ');
};

function allow(clashes) {
  for (const c of clashes) { const rule = ruleFor(c); if (!rules.some(r => ruleText(r) === ruleText(rule))) rules.push(rule); }
  retest();
}

function choose(i) {
  const group = byEvent(run.result)[i], c = group[0];
  chosen = i;
  stop();
  [...$('list').children].forEach((li, k) => { li.toggleAttribute('data-chosen', k === i); li.lastChild.hidden = k !== i; });
  [...$('lanes').children].forEach((l, k) => l.firstChild.setAttribute('aria-pressed', k === i));
  goTo(c.worst);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], P = file.positions;
  for (let q = 0; q < P.length; q++) { const k = q % 3; if (P[q] < lo[k]) lo[k] = P[q]; if (P[q] > hi[k]) hi[k] = P[q]; }
  const dx = c.at[0] - (lo[0] + hi[0]) / 2,
    dz = c.at[2] - (lo[2] + hi[2]) / 2,
    off = Math.hypot(dx, dz); // look from the side on which the clash lies
  view.goTo(c.at, Math.max(view.size * .1, (c.depthCm || 0) / 100 * 2.4), off > view.size * .01 ? [dx, off * .22, dz] : null);
  const li = $('list').children[i], side = $('side');
  if (side.scrollHeight > side.clientHeight + 4) li.scrollIntoView({ block: 'nearest' });
}

// ---- timeline
function ruler(c) {
  const long = c.end - c.start || 1,
    wide = $('track').clientWidth || 800,
    step = [.01, .02, .05, .1, .2, .5, 1, 2, 5, 10, 20, 60].find(s => s / long * wide > 58) || 60,
    out = [];
  for (let t = Math.ceil(c.start / step - 1e-6) * step; t <= c.end - step * .3; t += step) {
    const s = make('span', { textContent: `${Number(t.toFixed(3))} s` });
    s.style.left = `${(t - c.start) / long * 100}%`;
    out.push(s);
  }
  $('ruler').replaceChildren(...out);
}

function graph() { // depth over time
  const { samples } = run,
    n = samples.length,
    depth = s => s ? s.patches.reduce((m, p) => Math.max(m, p.depth ?? 0, p.depth === null ? 1e-9 : 0), 0) : 0,
    d = samples.length ? Array.from(samples, depth) : [],
    top = Math.max(1e-6, ...d);
  let path = '', open = false;
  $('graph').setAttribute('viewBox', '0 0 1000 44');
  for (let i = 0; i < n; i++) {
    const x = i / Math.max(1, n - 1) * 1000, w = 500 / n, y = 44 - Math.max(3, d[i] / top * 38);
    if (d[i] > 0) {
      path += open
        ? `L${x.toFixed(1)} ${y.toFixed(1)}`
        : `M${Math.max(0, x - w).toFixed(1)} 44L${x.toFixed(1)} ${y.toFixed(1)}`;
      open = true;
      if (i === n - 1 || !(d[i + 1] > 0)) { path += `L${Math.min(1000, x + w).toFixed(1)} 44Z`; open = false; }
    }
  }
  $('graph').innerHTML = path ? `<path d="${path}"/>` : '';
}

function light() {
  const s = run?.samples[Math.min(run.samples.length - 1, Math.max(0, Math.round((time - run.clip.start) * run.rate)))],
    out = [];
  if (s)
    for (const p of s.patches) { for (const t of p.A) out.push(t); if (p.kind !== 'inside') for (const t of p.B) out.push(t); }
  view.light(out);
  view.changed();
}

function pose() {
  const { poser, positions, world } = file;
  poser.prepare(poser.world(clip(), time, world));
  for (const p of poser.parts) poser.place(p, positions, p.at);
}

function goTo(t) {
  const c = clip(), long = c.end - c.start || 1;
  time = Math.max(c.start, Math.min(c.end, t));
  pose();
  view.upload(file.positions);
  light();
  $('clock').textContent = `${time.toFixed(3)} of ${c.end.toFixed(2)} s`;
  $('head').style.left = `${(time - c.start) / long * 100}%`;
  const track = $('track');
  track.setAttribute('aria-valuemin', c.start.toFixed(3));
  track.setAttribute('aria-valuemax', c.end.toFixed(3));
  track.setAttribute('aria-valuenow', time.toFixed(3));
  track.setAttribute('aria-valuetext', `${time.toFixed(3)} seconds`);
}

function frameAll() {
  const c = clip(), lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], keep = time;
  for (let i = 0; i <= 8; i++) {
    time = c.start + (c.end - c.start) * i / 8;
    pose();
    const P = file.positions;
    for (let q = 0; q < P.length; q++) { const k = q % 3; if (P[q] < lo[k]) lo[k] = P[q]; if (P[q] > hi[k]) hi[k] = P[q]; }
  }
  time = keep;
  view.frame(lo, hi);
  goTo(time);
}

function play() {
  if (playing || !file) return;
  playing = true;
  $('time').classList.add('playing');
  $('play').setAttribute('aria-label', 'Pause');
  before = performance.now();
  requestAnimationFrame(tick);
}

function stop() { playing = false; $('time').classList.remove('playing'); $('play').setAttribute('aria-label', 'Play'); }

function tick(now) {
  if (!playing) return;
  const c = clip(), long = c.end - c.start;
  let t = time + Math.min(.1, (now - before) / 1000) * Number($('speed').value);
  before = now;
  if (t > c.end) t = long > 0 ? c.start + (t - c.start) % long : c.start;
  goTo(t);
  requestAnimationFrame(tick);
}

// ---- controls
const pick = () => { $('pick').value = ''; $('pick').click(); };
for (const id of ['open', 'choose', 'again']) $(id).onclick = pick;
for (const id of ['example', 'example2']) $(id).onclick = example;
$('pick').onchange = e => open(e.target.files);
$('play').onclick = () => playing ? stop() : play();
$('rate').onchange = test;
$('clip').onchange = () => { chosen = null; time = clip().start; frameAll(); test(); };
$('whole').onclick = frameAll;
$('xray').onclick = e => {
  view.clear = !view.clear;
  e.currentTarget.setAttribute('aria-pressed', view.clear);
  view.changed();
};
const scrub = e => {
  const r = $('track').getBoundingClientRect(), c = clip();
  stop();
  goTo(c.start + (e.clientX - r.left) / r.width * (c.end - c.start));
};
$('track')
  .addEventListener('pointerdown', e => {
    if (e.target.closest('button')) return;
    $('track').setPointerCapture(e.pointerId);
    scrub(e);
  });
$('track').addEventListener('pointermove', e => { if (e.buttons && $('track').hasPointerCapture(e.pointerId)) scrub(e); });
$('track')
  .addEventListener('keydown', e => {
    const c = clip(),
      step = 1 / Number($('rate').value),
      to = {
        ArrowRight: time + step,
        ArrowLeft: time - step,
        PageUp: time + step * 10,
        PageDown: time - step * 10,
        Home: c.start,
        End: c.end
      }[e.key];
    if (to === undefined || e.target !== e.currentTarget) return;
    e.preventDefault();
    stop();
    goTo(to);
  });
addEventListener('keydown', e => {
  if (e.key === ' ' && body.dataset.state === 'ready' && !e.target.closest('button, select, input, summary')) {
    e.preventDefault();
    $('play').click();
  }
});
addEventListener('resize', () => { if (run) ruler(run.clip); });
let deep = 0;
addEventListener('dragenter', e => { e.preventDefault(); deep++; body.classList.add('dragging'); });
addEventListener('dragleave', () => { if (--deep <= 0) { deep = 0; body.classList.remove('dragging'); } });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); deep = 0; body.classList.remove('dragging'); open(e.dataTransfer.files); });

const save = (name, data) => {
  const a = make('a', {
    href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' })),
    download: name
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
},
  stem = () => file.name.replace(/\.\w+$/, '');
$('saveSettings').onclick = () => save(`${stem()}.animclash.json`, { rate: Number($('rate').value), allow: rules });
$('saveReport').onclick = () =>
  save(`${stem()}.report.json`, {
    tool: 'animclash',
    format: 1,
    file: file.name,
    settings: { rate: run.rate, allow: rules, rest: 'bind', joint: 1, minDepth: 0 },
    model: about,
    clips: [run.result]
  });

// from here on a click does something
for (const id of ['open', 'choose', 'example']) $(id).disabled = false;

/** For the other pages of this project, and for tests: animclash.open([File]) opens a file as if it were dropped here. */
window.animclash = { open, example, get report() { return run?.result || null; } };
