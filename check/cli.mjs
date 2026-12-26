#!/usr/bin/env node
// Command line: node check/cli.mjs hero.glb --rate 240 --allow "hand*:gun*" --html report.html
// Exit codes: 0 no clash found, 1 clashes found, 2 could not run.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { checkFile, openFile } from './node.mjs';
import { Checker, ruleText } from './clash.js';
import { byEvent, clipText, depthText, pairText, plural, timeText } from './words.js';

const HELP = `Finds places where an animated 3D character cuts through itself, its clothes or its props.

  node check/cli.mjs hero.glb [options]

  --clip NAME        test only this clip (* and ? may be used). Without it, all clips are tested
  --rate 240         moments tested per second. Default 60, a first look. Use 240 for the final check
  --allow A:B        a contact that is meant to be there, such as "hand*:gun*". Can be used many times.
                     Names are of meshes, materials or bones. "arm/*" is the bone arm and all bones below it.
                     "Jacket[arm]" is the part of the mesh Jacket that the bone arm moves.
                     "hand*:gun*@1" allows it only up to 1 cm deep
  --config FILE      settings from a JSON file: { "rate": 240, "allow": ["hand*:gun*"] }
  --min-depth CM     leave out clashes that are less deep than this
  --rest file        use the pose stored in the file as the rest pose, not the bind pose of the skin
  --joint 1          how far from a joint an overlap counts as a normal fold, compared with the usual reach
  --json FILE        write the full report
  --html FILE        write a report that opens in a browser, offline
  --list             show the clips, parts and bones of the file, and stop
  --workers N        number of threads (default: up to 6)
  --quiet            print only the result line of each clip

Exit codes: 0 no clash found, 1 clashes found, 2 could not run.`;

const VALUE = { '--clip': 'clip', '--rate': 'rate', '--min-depth': 'minDepth', '--rest': 'rest', '--joint': 'joint' };

/** Runs the command. Returns the exit code. */
export async function run(args, { out = console.log, err = console.error } = {}) {
  try {
    const given = {}, allow = [];
    let file = null, config = null, json = null, html = null, list = false, quiet = false, workers;
    for (let i = 0; i < args.length; i++) {
      const eq = args[i].startsWith('--') ? args[i].indexOf('=') : -1,
        name = eq > 0 ? args[i].slice(0, eq) : args[i],
        value = () => {
          const v = eq > 0 ? args[i].slice(eq + 1) : args[++i];
          if (v === undefined || (eq < 0 && v.startsWith('--'))) throw new Error(`${name} needs a value.`);
          return v;
        };
      if (name === '--help' || name === '-h') {
        out(HELP);
        return 0;
      } else if (VALUE[name])
        given[VALUE[name]] = value();
      else if (name === '--allow')
        allow.push(value());
      else if (name === '--config')
        config = value();
      else if (name === '--json')
        json = value();
      else if (name === '--html')
        html = value();
      else if (name === '--workers') {
        workers = Number(value());
        if (!(workers >= 1)) throw new Error('--workers needs a number of 1 or more.');
      } else if (name === '--list')
        list = true;
      else if (name === '--quiet') quiet = true;
      else if (name.startsWith('-'))
        throw new Error(`Unknown option ${name}. Use --help to see all options.`);
      else if (file) throw new Error(`Only one file at a time: "${file}" and "${args[i]}".`); else file = args[i];
    }
    if (!file) { err(HELP); return 2; }
    if (list) { describe(openFile(file), out); return 0; }
    let options = {};
    if (config) {
      let text;
      try {
        text = readFileSync(config, 'utf8');
      } catch { throw new Error(`The settings file "${config}" could not be read.`); }
      try {
        options = JSON.parse(text.replace(/^\uFEFF/, ''));
      } catch (e) { throw new Error(`The settings file "${config}" is not valid JSON: ${e.message}`); }
    }
    options = { ...options, ...given, allow: [...(options.allow || []), ...allow] };
    const live = process.stderr.isTTY && !quiet,
      began = performance.now(),
      { report, checker, samples, clips } = await checkFile(file, options, {
        workers,
        keep: true,
        progress: live
          ? (clip, done, all) => process.stderr.write(`\r  ${clip}: ${Math.floor(done / all * 100)} %   `)
          : undefined
      });
    if (live) process.stderr.write('\r' + ' '.repeat(60) + '\r');
    const { model } = report;
    if (!quiet)
      out(`${report.file}: ${plural(model.triangles, 'triangle')} in ${plural(model.parts.length, 'part')}. Tested in ${((performance.now() - began) / 1000).toFixed(1)} s.`);
    for (const clip of report.clips) {
      out(`${quiet ? '' : '\n'}${clip.name}, ${clip.start.toFixed(2)} to ${clip.end.toFixed(2)} s: ${clipText(clip)}.`);
      if (quiet) continue;
      const events = byEvent(clip);
      events.slice(0, 20)
        .forEach(([c, ...more], i) => {
          out(`\n  ${String(i + 1).padStart(2)}  ${pairText(c)}${c.kind === 'inside' ? ', completely inside' : ''}\n      ${timeText(c)}, worst at ${c.worst.toFixed(3)} s, ${depthText(c)}, ${c.triangles} triangles, near x ${c.at[0].toFixed(2)} y ${c.at[1].toFixed(2)} z ${c.at[2].toFixed(2)}`);
          for (const m of more.slice(0, 4)) out(`      also ${pairText(m)}, ${depthText(m)}`);
          if (more.length > 4) out(`      and ${more.length - 4} more pairs of surfaces in the same place`);
        });
      if (events.length > 20) out(`\n  and ${events.length - 20} more places. See --json or --html for all of them.`);
      if (clip.allowedSamples) out(`\n  Allowed contacts touched in ${clip.allowedSamples} of ${clip.samples} moments.`);
    }
    if (!quiet) {
      if (model.always.length) {
        out('\nAlready in the rest pose, so not a fault of the animation:');
        for (const c of model.always.slice(0, 12)) out(`  ${pairText(c)}${c.kind === 'inside' ? ', completely inside' : ''}`);
        if (model.always.length > 12) out(`  and ${model.always.length - 12} more`);
      }
      for (const n of model.notes) out(`\nNote: ${n}`);
      const low = report.clips.some(c => c.rate < 240);
      if (low)
        out(`\nThis was a look at ${report.settings.rate} moments per second. Very short clashes can be missed. Use --rate 240 for the final check.`);
    }
    if (json) { writeFileSync(json, JSON.stringify(report, null, 1)); if (!quiet) out(`\nReport written to ${json}`); }
    if (html) {
      const { htmlReport, picture } = await import('./report.js'),
        pictures = new Map(),
        order = report.clips.flatMap((clip, k) => byEvent(clip).map(([c]) => ({ k, c })))
          .sort((a, b) => (b.c.depthCm ?? 0) - (a.c.depthCm ?? 0))
          .slice(0, 40);
      const chosen = new Set(order.map(o => `${o.k}/${o.c.id}`));
      report.clips.forEach((clip, k) => {
        for (const c of clip.clashes)
          if (chosen.has(`${k}/${c.id}`)) {
            const p = picture(checker, clips[k], c, samples[k][c.worstSample].patches);
            if (p) pictures.set(`${k}/${c.id}`, p);
          }
      });
      writeFileSync(html, htmlReport(report, pictures, readFileSync(new URL('./view.js', import.meta.url), 'utf8')));
      if (!quiet) out(`${json ? '' : '\n'}Page written to ${html}`);
    }
    return report.clips.some(c => c.clashes.length) ? 1 : 0;
  } catch (error) {
    err(`animclash could not run: ${error.message}`);
    if (!['GltfError', 'OptionError', 'Error'].includes(error.name)) err(error.stack);
    return 2;
  }
}

function describe({ model, name }, out) {
  const checker = new Checker(model), used = new Set(checker.surface.boneOf);
  out(`${name}\n\nClips`);
  for (const c of model.clips) out(`  ${c.name}  ${c.start.toFixed(2)} to ${c.end.toFixed(2)} s`);
  if (!model.clips.length) out('  none');
  out('\nParts (mesh, material)');
  checker.parts.forEach((_, i) => {
    const p = checker.part(i);
    out(`  ${p.name}  ${p.mesh && p.mesh !== p.name ? `mesh ${p.mesh}, ` : ''}${p.material ? `material ${p.material}, ` : ''}${plural(p.triangles, 'triangle')}${p.skinned ? '' : ', not skinned'}`);
  });
  out('\nBones that move triangles');
  out('  ' + ([...used].filter(b => checker.poser.isJoint[b]).map(b => checker.surface.bones[b]).join(', ') || 'none'));
  for (const n of model.notes) out(`\nNote: ${n}`);
}

export { ruleText };

if (process.argv[1]
  && fileURLToPath(import.meta.url).toLowerCase() === (await import('node:path')).resolve(process.argv[1]).toLowerCase())
  process.exitCode = await run(process.argv.slice(2));
