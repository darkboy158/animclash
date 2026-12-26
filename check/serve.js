// What a worker does, in Node and in the browser: hold one model and test the moments it is asked for.
import { readGltf } from './gltf.js';
import { Checker, joinSamples, sampleTimes } from './clash.js';

/**
 * @param {(message: object, transfer?: ArrayBuffer[]) => void} send @returns a function that takes each message from
 * the owner
 */
export function serve(send) {
  let checker = null, model = null;
  const pack = sample => { for (const p of sample.patches) p.wet = null; return sample; };
  return message => {
    try {
      if (message.type === 'open') { // files: other files of the same model, such as { "hero.bin": Uint8Array }
        model = readGltf(message.bytes, uri => message.files?.[uri] || message.files?.[uri.split('/').pop()]);
        checker = null;
        if (message.options) checker = new Checker(model, message.options);
        send({ type: 'opened', job: message.job, describe: checker?.describe() });
      } else if (message.type === 'options') {
        checker = checker && same(checker.options, message.options) ? checker : new Checker(model, message.options);
        checker.setRules(message.options.allow || []);
        checker.options.minDepth = message.options.minDepth || 0;
        checker.options.rate = message.options.rate || checker.options.rate;
        send({ type: 'opened', job: message.job, describe: checker.describe() });
      }
      else if (message.type === 'test') {
        const clip = model.clips[message.clip], times = sampleTimes(clip, message.rate), out = [];
        for (let i = message.from; i < Math.min(message.to, times.length); i++) out.push(pack(checker.sample(clip, times[i])));
        send(
          { type: 'tested', job: message.job, from: message.from, samples: out },
          out.flatMap(s => s.patches.flatMap(p => [p.A.buffer, p.B.buffer]))
        );
      }
      else if (message.type === 'join')
        send({
          type: 'joined',
          job: message.job,
          clip: joinSamples(checker, model.clips[message.clip], message.samples, message.rate)
        });
    } catch (error) { send({ type: 'error', job: message.job, message: error.message, name: error.name, stack: error.stack }); }
  };
}

// Only these settings change the slow preparation. Allowed contacts, rate and smallest depth can change without it.
const same = (a, b) => a.rest === (b.rest || a.rest) && a.joint === (b.joint ?? a.joint);
