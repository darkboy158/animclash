// Writes the HTML report: one file that opens offline, with a small 3D picture of each clash at its worst moment.
import { byEvent, clipText, depthText, pairText, plural, timeText } from './words.js';

const safe = s =>
  String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const base64 = bytes => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
};

/**
 * The part of the character around a clash, small enough to store: positions as whole numbers from 0 to 65535 inside a box.
 * @param {import('./clash.js').Checker} checker @param {object} clip clip of the model @param {object} clash one clash
 * of the report @param {object[]} patches of the worst sample
 */
export function picture(checker, clip, clash, patches) {
  checker.sample(clip, clash.worst);
  const s = checker.surface,
    X = checker.X,
    [x, y, z] = clash.at,
    reach = Math.max(s.size * .13, (clash.depthCm || 0) / 100 * 2.2),
    use = new Map(),
    F = [],
    parts = [],
    P = [];
  checker.parts.forEach(part => {
    const first = F.length / 3;
    for (let t = part.t0; t < part.t0 + part.triangles; t++) {
      const a = s.F[t * 3] * 3;
      if ((X[a] - x) ** 2 + (X[a + 1] - y) ** 2 + (X[a + 2] - z) ** 2 > reach * reach) continue;
      use.set(t, F.length / 3);
      F.push(s.F[t * 3], s.F[t * 3 + 1], s.F[t * 3 + 2]);
    }
    if (F.length / 3 > first) parts.push({ first, count: F.length / 3 - first, color: part.prim.color.slice(0, 3) });
  });
  const at = new Map(),
    index = F.map(v => {
      let i = at.get(v);
      if (i === undefined) { at.set(v, i = at.size); P.push(X[v * 3], X[v * 3 + 1], X[v * 3 + 2]); }
      return i;
    }),
    lo = [0, 1, 2].map(k => P.reduce((m, v, i) => i % 3 === k && v < m ? v : m, Infinity)),
    hi = [0, 1, 2].map(k => P.reduce((m, v, i) => i % 3 === k && v > m ? v : m, -Infinity));
  if (P.length / 3 > 65535 || !P.length) return null;
  const Q = Uint16Array.from(P, (v, i) => Math.round((v - lo[i % 3]) / (hi[i % 3] - lo[i % 3] || 1) * 65535)), lit = new Set();
  for (const p of patches)
    if (checker.parts[p.a].label === clash.a.part && checker.parts[p.b].label === clash.b.part) {
      for (const t of p.A) if (use.has(t)) lit.add(use.get(t));
      if (p.kind !== 'inside') for (const t of p.B) if (use.has(t)) lit.add(use.get(t));
    }
  const bytes = a => base64(new Uint8Array(a.buffer));
  return { lo, hi, at: clash.at, reach, parts, P: bytes(Q), F: bytes(Uint16Array.from(index)), lit: [...lit] };
}

const STYLE = `
:root { color-scheme: light dark; --paper: #f1f3f2; --stage: #dfe4e2; --ink: #17201e; --soft: #4c5955; --line: #c5cdca; --red: #c5291a; }
@media (prefers-color-scheme: dark) {
  :root { --paper: #141918; --stage: #1d2422; --ink: #e7ecea; --soft: #9aa8a3; --line: #34403c; --red: #ff6350; }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--paper); color: var(--ink); font: 16px/1.5 "Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif; }
main { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.1fr); min-height: 100vh; }
main.text { display: block; }
article { padding: 32px clamp(16px, 3vw, 44px) 64px; min-width: 0; overflow-wrap: anywhere; }
aside { position: sticky; top: 0; height: 100vh; background: var(--stage); }
aside p { position: absolute; left: 20px; right: 20px; bottom: 12px; margin: 0; color: var(--soft); font-size: 14px; }
canvas { width: 100%; height: 100%; display: block; touch-action: none; cursor: grab; }
h1 { font-size: 28px; line-height: 1.2; margin: 0 0 4px; font-weight: 600; }
h2 { font-size: 18px; margin: 32px 0 2px; font-weight: 600; }
p { margin: 0 0 10px; }
article > p, section > p { color: var(--soft); max-width: 62ch; }
ol, ul { margin: 8px 0; padding: 0; list-style: none; }
ul li { padding: 3px 0; }
ol > li { border-top: 1px solid var(--line); }
ol > li:last-child { border-bottom: 1px solid var(--line); }
button { display: block; width: 100%; padding: 12px 8px; border: 0; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
button b { display: block; font-weight: 600; }
button span { color: var(--soft); font-size: 15px; font-variant-numeric: tabular-nums; }
button:disabled { cursor: default; }
button[aria-pressed=true] { background: var(--stage); }
button:focus-visible, summary:focus-visible, canvas:focus-visible { outline: 2px solid var(--ink); outline-offset: -2px; }
.bar { display: block; position: relative; height: 6px; margin-top: 8px; background: var(--line); }
.bar i { position: absolute; top: 0; bottom: 0; background: var(--red); }
details { padding: 0 8px 12px; font-size: 15px; color: var(--soft); }
summary { cursor: pointer; }
@media (max-width: 820px) { main { display: block; } aside { height: 52vh; z-index: 1; } article { padding-top: 20px; } }
@media print { aside { display: none; } main { display: block; } }
`;

// This part runs in the finished page, after the text of view.js.
const SCRIPT = `
const numbers = (text, Type) => new Type(Uint8Array.from(atob(text), c => c.charCodeAt(0)).buffer);
const buttons = [...document.querySelectorAll('[data-picture]')], hint = document.querySelector('#hint');
const view = new View(document.querySelector('canvas'), { onError: message => { hint.textContent = message; } });
const night = matchMedia('(prefers-color-scheme: dark)'), theme = () => { view.dark = night.matches; view.changed(); };
theme();
night.addEventListener('change', theme);
function show(id) {
  const p = pictures[id];
  const P = Float32Array.from(numbers(p.P, Uint16Array), (v, i) => p.lo[i % 3] + v / 65535 * (p.hi[i % 3] - p.lo[i % 3]));
  view.setMesh({ positions: P, index: Uint32Array.from(numbers(p.F, Uint16Array)), parts: p.parts });
  view.light(p.lit);
  view.frame(p.lo, p.hi, true);
  view.floor = -1e9; // only a piece of the figure is shown, so there is no ground
  view.camera.target = p.at.slice();
  for (const b of buttons) b.setAttribute('aria-pressed', b.dataset.picture === id);
}
for (const b of buttons) b.addEventListener('click', () => show(b.dataset.picture));
show(Object.keys(pictures)[0]);
`;

const inside = c => c.kind === 'inside' ? ', completely inside' : '';
const listOf = (items, text) => `<ul>${items.map(x => `<li>${safe(text(x))}</li>`).join('')}</ul>`;
const chapter = (title, note, body) => `<section><h2>${title}</h2>${note ? `<p>${note}</p>` : ''}${body}</section>`;

function clashRow(clip, [first, ...more], id, hasPicture) {
  const long = clip.end - clip.start || 1, left = Math.min(99.4, (first.from - clip.start) / long * 100);
  const wide = Math.max(.6, (first.to - first.from) / long * 100);
  const others = more.length
    ? `<details><summary>${plural(more.length, 'more pair')} of surfaces in the same place</summary>`
      + `${listOf(more, m => `${pairText(m)}: ${timeText(m)}, ${depthText(m)}`)}</details>`
    : '';
  return `<li><button data-picture="${id}"${hasPicture ? '' : ' disabled'}><b>${safe(pairText(first))}</b>`
    + `<span>${timeText(first)}, worst at ${first.worst.toFixed(3)} s, ${depthText(first)}${inside(first)}</span>`
    + `<span class="bar" aria-hidden="true"><i style="left:${left.toFixed(2)}%;width:${wide.toFixed(2)}%"></i></span></button>${others}</li>`;
}

/**
 * @param {object} report
 * @param {Map<string, object>} pictures from picture(), under the key "clip number / clash id"
 * @param {string} viewSource the text of view.js
 * @returns {string} the page
 */
export function htmlReport(report, pictures, viewSource) {
  const { model, settings, clips } = report, places = clips.reduce((s, c) => s + c.events, 0);
  const rates = [...new Set(clips.map(c => c.rate))].join(', ');
  const verdict = places ? `${plural(places, 'place')} where something cuts through` : `No clash found at ${rates} samples per second`;
  const chapters = clips.map((clip, k) => {
    const note = `${safe(clipText(clip))}. Clip from ${clip.start.toFixed(2)} to ${clip.end.toFixed(2)} s, ${plural(clip.samples, 'moment')} tested.`;
    const rows = byEvent(clip).map(group => clashRow(clip, group, `${k}/${group[0].id}`, pictures.has(`${k}/${group[0].id}`)));
    return chapter(safe(clip.name), note, rows.length ? `<ol>${rows.join('')}</ol>` : '');
  });
  if (settings.allow.length) {
    const names = x => [].concat(x).join(', '), limit = r => r.depth === undefined ? '' : `, up to ${r.depth} cm`;
    chapters.push(chapter('Allowed contacts', '', listOf(settings.allow, r => `${names(r.a)} and ${names(r.b)}${limit(r)}`)));
  }
  if (model.always.length) {
    const note = 'These surfaces cross before anything moves. This is part of the model, not a fault of the animation.';
    chapters.push(chapter('Already in the rest pose', note, listOf(model.always, c => pairText(c) + inside(c))));
  }
  if (model.notes.length) chapters.push(chapter('Notes', '', listOf(model.notes, n => n)));
  chapters.push(chapter('What this test can miss', 'Only the listed moments were tested. Something that happens between two of them is not seen. '
    + 'Overlaps close to a bending joint are not reported, because they are normal there. '
    + 'Depth is the distance from the deepest corner of one mesh to the nearest place on the other surface.', ''));

  const has3D = pictures.size > 0, data = JSON.stringify(Object.fromEntries(pictures)).replace(/</g, '\\u003c');
  const code = viewSource.replace(/^export /gm, '').replace(/<\/script/gi, '<\\/script');
  const stage = '<aside><canvas tabindex="0" aria-label="3D picture of the chosen clash. Drag or use the arrow keys to turn it."></canvas>'
    + '<p id="hint">Drag to turn. The crossing triangles are red.</p></aside>';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'">
<title>${safe(report.file)}: ${places ? plural(places, 'clash', 'clashes') : 'no clash found'}</title>
<style>${STYLE}</style>
</head>
<body>
<main${has3D ? '' : ' class="text"'}>
${has3D ? stage : ''}
<article>
<h1>${safe(report.file)}</h1>
<p>${verdict}. ${plural(model.triangles, 'triangle')} in ${plural(model.parts.length, 'part')}.</p>
${chapters.join('\n')}
</article>
</main>
${has3D ? `<script>\n${code}\nconst pictures = ${data};\n${SCRIPT}</script>` : ''}
</body>
</html>
`;
}
