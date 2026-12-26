#!/usr/bin/env node
// animclash on the command line. Run it without a command to open the editor.
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { ROOT } from './engine/node.js';
const HELP = `animclash: finds the moments where hands, sleeves and props go through each other, and clears them.

  animclash [--port 4177] [--no-open]      open the editor in your browser
  animclash check <file.glb> [options]     test the animations in any GLB file (animclash check --help)
  animclash verify <move|all> [rate]       test a move of the editor, 240 times a second by default
  animclash solve <move> [--save]          move the nearest keys until nothing touches
  animclash export <move|all> [--fps 60]   write exports/<move>.glb, tested between its keys as well
  animclash join <new_move> <a,b*2,c>      several moves as one take
  animclash import <file.bvh> [options]    body motion for the editor (animclash import --help)
  animclash list                           the moves in this folder

Exit code: 0 all clean, 1 something clashes, 2 it could not run.`;
const given = process.argv.slice(2),
  // options without a command belong to the editor
  [cmd, ...rest] = /^--(port|no-open)$/.test(given[0]) ? ['open', ...given] : given,
  flag = n => rest.includes('--' + n),
  opt = (n, d) => {
    const i = rest.indexOf('--' + n);
    return i >= 0 ? rest[i + 1] : d;
  },
  words = rest.filter((w, i) => !w.startsWith('--') && !['--fps', '--from', '--to', '--title'].includes(rest[i - 1]));
const moves = () => fs.readdirSync(path.join(ROOT, 'moves')).filter(f => f.endsWith('.json') && f[0] !== '_').map(
  f => f.slice(0, -5)
);

const pick = w => {
  const all = moves(), list = w === 'all' ? all.filter(m => !read(m).draft) : (w || '').split(',').filter(Boolean);
  if (!list.length) throw Error('Name a move, or "all". You have: ' + all.join(', '));
  for (const m of list)
    if (!fs.existsSync(path.join(ROOT, 'moves', m + '.json')))
      throw Error(`There is no move called ${m}. You have: ${all.join(', ')}`);
  return list;
};

const read = m => JSON.parse(fs.readFileSync(path.join(ROOT, 'moves', m + '.json'))),
  seconds = t => `(${((Date.now() - t) / 1000).toFixed(1)} s)`;

const commands = {
  async verify() {
    const { verifyMove, report } = await import('./engine/verify_all.mjs'),
      rate = +(words[1] || opt('fps', 240)),
      list = pick(words[0]);
    let fail = 0;
    if (!(rate >= 10 && rate <= 2000)) throw Error('The rate is a number of tests a second, from 10 to 2000.');
    const from = opt('from'), to = opt('to'), part = from !== undefined || to !== undefined;
    for (const m of list) {
      const t = Date.now(),
        r = report(m, await verifyMove(m, rate, part ? { from: +(from || 0), to: +(to || 1e9) } : {}), rate, { save: !part });
      console.log(r.text, seconds(t));
      fail += !r.clean;
    }
    if (list.length > 1) console.log(fail ? `${fail} of ${list.length} moves clash` : `All ${list.length} moves are clean`);
    return fail ? 1 : 0;
  },
  async solve() {
    const [m] = pick(words[0]),
      { fixMove } = await import('./engine/fix.mjs'),
      { loadLib, loadMove } = await import('./engine/node.js'),
      { pretty } = await import('./engine/pretty.js'),
      t = Date.now(),
      r = await fixMove(m, loadMove(m, loadLib()), s => console.log(s));
    fs.mkdirSync(path.join(ROOT, 'reports'), { recursive: true });
    // the editor shows this before it is used
    fs.writeFileSync(
      path.join(ROOT, 'reports', m + '.fix.json'),
      JSON.stringify({ move: r.move, log: r.log, left: r.left.length })
    );
    if (flag('save') && r.log.length) fs.writeFileSync(path.join(ROOT, 'moves', m + '.json'), pretty(r.move));
    const first = r.left[0];
    console.log(
      first
        ? `${r.left.length} moments still touch, first at ${first.t.toFixed(2)} s: ${first.hits.map(h => h.a + ' and ' + h.b).join(', ')}. This moment needs a new pose.`
        : r.log.length
          ? `Clear after ${r.log.length} change${r.log.length > 1 ? 's' : ''}${flag('save') || process.env.CLASH_EDITOR ? '' : `. Add --save to keep ${r.log.length > 1 ? 'them' : 'it'} in moves/${m}.json`}`
        : 'There was nothing to clear.',
      seconds(t)
    );
    return first ? 1 : 0;
  },
  async export() {
    const { loadRig, loadLib, loadMove } = await import('./engine/node.js'),
      { bake } = await import('./engine/bake.js'),
      { writeGlb } = await import('./engine/export.js'),
      { verifyMove, report } = await import('./engine/verify_all.mjs'),
      { rig, A } = loadRig(),
      lib = loadLib(),
      list = pick(words[0]),
      fps = +opt('fps', 60);
    let fail = 0;
    if (!(fps >= 10 && fps <= 480)) throw Error('--fps is a number of keys a second, from 10 to 480.');
    for (const m of list)
      for (let k = fps, t = Date.now();; k *= 2) {
        const M = bake(rig, A, loadMove(m, lib), lib, { fps: k }),
          w = writeGlb(M, path.join(ROOT, 'exports', m + '.glb'), { assets: path.join(ROOT, 'assets') });
        console.log(`exports/${m}.glb  ${(w.bytes / 1e6).toFixed(1)} MB, ${k} keys a second on ${w.bones} bones`);
        if (flag('no-check')) break;
        // what an engine shows between two keys is a blend, so that is tested too
        const rate = Math.max(240, k * 4), r = report(m, await verifyMove(m, rate, { keys: k }), rate, { save: false });
        if (r.clean) {
          console.log(`   clean, also between its keys (${rate} tests a second)`, seconds(t));
          break;
        }
        if (k > fps) {
          console.log(r.text, seconds(t));
          fail++;
          break;
        }
        console.log(`   ${r.bad} of its blends between keys touch. Once more with twice as many keys.`);
      }
    return fail ? 1 : 0;
  },
  async join() {
    const [name, spec] = words;
    if (!/^[a-z0-9_]+$/.test(name || '') || !spec)
      throw Error('animclash join <new_move> <a,b*2,c>    the new name: small letters, digits and _');
    const { joinMoves } = await import('./engine/join.js'),
      { loadLib, loadMove } = await import('./engine/node.js'),
      { pretty } = await import('./engine/pretty.js'),
      lib = loadLib(),
      f = path.join(ROOT, 'moves', name + '.json');
    if (fs.existsSync(f) && !flag('replace')) throw Error(`moves/${name}.json exists. Pick another name, or add --replace`);
    const parts = spec.split(',').map(x => {
        const [n, c] = x.split('*');
        pick(n);
        return { move: loadMove(n, lib), times: +c || 1 };
      }),
      m = joinMoves(parts, { name: opt('title', name.replace(/_/g, ' ')) });
    fs.writeFileSync(f, pretty(m));
    console.log(`moves/${name}.json  ${m.length.toFixed(2)} s`);
    for (const x of m.joined) console.log(`   ${x.t.toFixed(2)} s  ${x.name}`);
    return 0;
  },
  async list() {
    for (const m of moves()) {
      const j = read(m);
      console.log(m.padEnd(20), `${j.length} s`.padEnd(8), j.name || '');
    }
    return 0;
  },
  async check() { return (await import('./check/cli.mjs')).run(rest); },
  async import() { return (await import('./tools/import_motion.mjs')).run(rest); },
  async open() {
    const port = +opt('port', process.env.PORT || 4177), url = `http://localhost:${port}`;
    if (!(port > 0 && port < 65536)) throw Error('--port is a number, such as 4180.');
    process.env.PORT = String(port);
    await import('./server.mjs');
    if (flag('no-open')) return null;
    const [cmd, args] = process.platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
    // without a browser the address on the screen is enough
    spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true }).on('error', () => {}).unref();
    return null;
  }
};

const name = cmd || 'open';
if (['help', '--help', '-h'].includes(name)) console.log(HELP);
else if (['--version', '-v'].includes(name)) console.log(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'))).version);
else if (!Object.hasOwn(commands, name)) {
  console.error(`There is no command "${name}".\n\n${HELP}`);
  process.exitCode = 2;
} else {
  try {
    const code = await commands[name]();
    if (code !== null) process.exit(code);
  } catch (e) {
    console.error(process.env.CLASH_DEBUG ? e : e.message);
    process.exit(2);
  }
}
