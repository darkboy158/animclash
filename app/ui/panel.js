// The inspector on the right: exact numbers for the picked key, or settings for the whole move.
import { TYPES, EASES, SPACES, PROP_NAME } from './model.js';
import { PHYS } from '../../engine/bake.js';

export const h = (tag, at = {}, ...ch) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(at)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') e.style.cssText = v;
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of ch.flat(9)) if (c !== null && c !== undefined && c !== false) e.append(c);
  return e;
};

const fmt = v => String(Math.round(v * 100) / 100);

export function num({ label, unit = '', value, step = .1, color, min = -1e9, max = 1e9, mixed, on, done }) {
  // drag sideways to change, click to type
  const i = h(
    'input',
    { type: 'text', inputMode: 'decimal', value: mixed ? '—' : fmt(value), 'aria-label': label, spellcheck: false }
  );
  let v = value, D = null;
  const set = (x, live) => {
    v = Math.min(max, Math.max(min, x));
    i.value = fmt(v);
    on(v);
    if (!live) done?.();
  };
  const parse = () => {
    const s = i.value.replace(',', '.').trim(), m = /^([+*/-])=\s*(-?[\d.]+)$/.exec(s);
    const n = m ? ({ '+': v + +m[2], '-': v - +m[2], '*': v * +m[2], '/': v / +m[2] })[m[1]] : parseFloat(s);
    if (Number.isFinite(n)) set(n);
    else i.value = fmt(v);
  };
  i.addEventListener('pointerdown', e => {
    if (document.activeElement === i) return;
    e.preventDefault();
    D = { x: e.clientX, v, moved: false };
    i.setPointerCapture(e.pointerId);
  });
  i.addEventListener('pointermove', e => {
    if (!D) return;
    const dx = e.clientX - D.x;
    if (!D.moved && Math.abs(dx) < 3) return;
    D.moved = true;
    set(D.v + Math.round(dx / 2) * step * (e.shiftKey ? 5 : e.altKey ? .1 : 1), true);
  });
  const up = () => {
    if (!D) return;
    const m = D.moved;
    D = null;
    if (m) done?.();
    else {
      i.focus();
      i.select();
    }
  };
  i.addEventListener('pointerup', up);
  i.addEventListener('pointercancel', up);
  i.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      parse();
      i.blur();
    } else if (e.key === 'Escape') {
      i.value = fmt(v);
      i.blur();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      set(v + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1));
    }
    e.stopPropagation();
  });
  i.addEventListener('change', parse);
  const el = h(
    'label',
    { class: 'num' },
    h('span', { class: 'nl' }, color ? h('i', { style: `background:${color}` }) : null, label),
    h('span', { class: 'nv' }, i, unit ? h('em', {}, unit) : null)
  );
  el.update = x => {
    if (document.activeElement !== i && !D) {
      v = x;
      i.value = fmt(x);
    }
  };
  return el;
}

export const slider = ({ label, value, min, max, step = .01, on, done, hint, zero }) => {
  const o = h('output', {}, fmt(value)),
    r = h(
      'input',
      {
        type: 'range',
        min,
        max,
        step,
        value,
        'aria-label': label,
        oninput: () => {
          o.textContent = fmt(+r.value);
          on(+r.value);
        },
        onchange: () => done?.(),
        ondblclick: () => {
          if (zero !== undefined) {
            r.value = zero;
            o.textContent = fmt(zero);
            on(zero);
            done?.();
          }
        }
      }
    );
  return h('label', { class: 'sl', title: hint }, h('span', {}, label), r, o);
};

export const pick = (opts, value, on, label) => {
  const s = h(
    'select',
    { 'aria-label': label, onchange: () => on(s.value) },
    opts.map(([v, l]) => h('option', { value: v, selected: v === value }, l))
  );
  return s;
};

export const btn = (label, on, o = {}) => h(
  'button',
  { type: 'button', class: o.class || '', title: o.title, onclick: on, disabled: o.disabled },
  label
);
const sec = (title, ...c) => h('section', {}, h('h3', {}, title), ...c),
  nice = n => {
    const s = String(n).replace(/_/g, ' ');
    return s[0].toUpperCase() + s.slice(1);
  };
const DIG = [['Index', 0], ['Middle', 4], ['Ring', 8], ['Little', 12]],
  JN = ['Knuckle', 'Spread', 'Middle joint', 'Tip'],
  TH = ['Reach', 'Oppose', 'Twist', 'Knuckle', 'Tip'];
const PH = [
  ['inertia', 'Weight', 0, 1.2, 'How far the hands trail when the body moves'],
  ['posF', 'Arm firmness', 3, 14, 'Low is loose and heavy, high is sharp'],
  ['posZ', 'Arm settle', .35, 1.1, 'Low overshoots, high arrives without a bounce'],
  ['rotF', 'Wrist firmness', 3, 16, 'How tightly the wrist follows its keys'],
  ['rotZ', 'Wrist settle', .35, 1.1, 'Low lets the gun wobble after a move'],
  ['overlap', 'Overlap', 0, 2, 'Shoulders start first, fingers finish last'],
  ['body', 'Body counter-move', 0, 2, 'Chest turns against the reaching arm'],
  ['recoil', 'Recoil', 0, 2.5, 'Strength of every shot'],
  ['camera', 'Camera kick', 0, 2, 'How much shots and impacts move the view'],
  ['breath', 'Breath', 0, 3, 'Chest and hands rise and fall'],
  ['tremor', 'Tension', 0, 3, 'Small muscle noise while aiming'],
  ['cloth', 'Cloth', 0, 2, 'How much the sleeves lag']
];

export class Panel {
  constructor(el, app) {
    this.el = el;
    this.app = app;
    this.open = new Set();
  }

  draw() {
    const a = this.app, m = a.model.move;
    if (!m) return;
    const y = this.el.scrollTop, t = a.model.track(a.sel.track), ks = t ? [...a.sel.keys].filter(k => t.keys.includes(k)) : [];
    this.nums = [];
    this.el.replaceChildren(...(ks.length ? this.key(t, ks) : t ? this.empty(t) : this.moveSet()));
    this.el.scrollTop = y;
  }

  tick() {
    for (const [n, f] of this.nums || []) n.update(f());
  }

  empty(t) {
    const a = this.app;
    return [
      h(
        'header',
        {},
        h('h2', {}, t.label),
        h(
          'p',
          {},
          t.fixed
            ? 'This stays in the hand for the whole move. Add a key to drop, throw or swap it.'
            : `${t.keys.length || 'No'} key${t.keys.length === 1 ? '' : 's'}. Pick one on the timeline${TYPES[t.type].pos || TYPES[t.type].rot ? ', or drag the handle in the picture to add one here' : ''}.`
        )
      ),
      h('div', { class: 'row' }, btn('Add key at playhead', () => a.addKey(t.id, a.t), { class: 'pri' })),
      t.type !== 'event' && t.keys.length > 1
        ? sec('All keys on this track', h('div', { class: 'row' }, btn('Select all', () => a.select(t.id, t.keys.slice()))))
        : null,
      h('div', { class: 'row foot' }, btn('Whole move settings', () => a.select(null, [])))
    ].filter(Boolean);
  }

  key(t, ks) {
    const a = this.app,
      k = ks[0],
      ty = TYPES[t.type],
      many = ks.length > 1,
      out = [],
      N = o => {
        const n = num(o);
        return n;
      },
      done = () => a.commit('Edit ' + t.label.toLowerCase());
    out.push(
      h(
        'header',
        {},
        h('h2', {}, t.label),
        h(
          'p',
          {},
          many
            ? `${ks.length} keys picked. Changes apply to all of them.`
            : `Key at ${k.t.toFixed(3)} s, frame ${Math.round(k.t * 60)}`
        )
      )
    );
    const T1 = N({
      label: 'Time',
      unit: 's',
      value: k.t,
      step: 1 / 60,
      min: 0,
      max: a.model.move.length,
      mixed: many,
      on: v => {
        const d = v - k.t;
        for (const x of ks) x.t = Math.max(0, Math.min(a.model.move.length, Math.round((x.t + d) * 1e4) / 1e4));
        a.model.sort(t.id);
        a.live();
      },
      done
    });
    this.nums.push([T1, () => k.t]);
    const grid = h('div', { class: 'grid' }, T1);
    if (t.type !== 'event' && t.type !== 'prop')
      out.push(
        sec(
          'Timing',
          grid,
          h(
            'div',
            { class: 'seg', role: 'group', 'aria-label': 'How the motion passes this key' },
            EASES.map(
              ([v, l, d]) => h(
                'button',
                {
                  type: 'button',
                  title: d,
                  class: ks.every(x => (x.ease || 'auto') === v) ? 'on' : '',
                  onclick: () => {
                    for (const x of ks)
                      if (v === 'auto') delete x.ease;
                      else x.ease = v;
                    done();
                  }
                },
                l
              )
            )
          )
        )
      );
    else out.push(sec('Timing', grid));
    if (t.type === 'hand')
      out.push(
        sec(
          'Attached to',
          pick(
            SPACES,
            k.space || 'view',
            v => {
              a.changeSpace(t.id, ks, v);
              done();
            },
            'What this hand key follows'
          ),
          ['gunR', 'gunL', 'handR', 'handL'].includes(k.space)
            ? h(
              'label',
              { class: 'chk' },
              h(
                'input',
                {
                  type: 'checkbox',
                  checked: !!k.pin,
                  onchange: e => {
                    for (const x of ks)
                      if (e.target.checked) x.pin = true;
                      else delete x.pin;
                    done();
                  }
                }
              ),
              'Hold contact exactly'
            )
            : null
        )
      );
    const chan = (list, title, sub) => {
      const g = h('div', { class: 'grid g3' });
      for (const c of list) {
        const d = ks.some(x => Math.abs(c.get(x) - c.get(k)) > .005),
          n = N({
            label: c.label,
            unit: c.unit,
            color: c.color,
            step: c.step,
            value: c.get(k),
            mixed: d,
            on: v => {
              const old = c.get(k);
              for (const x of ks) c.set(x, Math.round((many ? c.get(x) + v - old : v) * 100) / 100);
              a.live(true);
            },
            done
          });
        this.nums.push([n, () => c.get(k)]);
        g.append(n);
      }
      return sec(title, sub ? h('p', { class: 'hint' }, sub) : null, g);
    };
    if (t.type === 'event') out.push(...this.event(t, k, ks, done));
    else if (t.type === 'prop') out.push(...this.prop(t, k, ks, done));
    else if (t.type === 'fingers') out.push(...this.fingers(t, k, ks, done));
    else {
      const p = ty.ch.filter(c => ['Forward', 'Right', 'Up'].includes(c.label)),
        e = ty.ch.filter(c => ['Pitch', 'Yaw', 'Roll'].includes(c.label)),
        r = ty.ch.filter(c => !p.includes(c) && !e.includes(c));
      if (p.length) out.push(chan(p, 'Position'));
      if (e.length) out.push(chan(e, 'Rotation'));
      if (r.length) out.push(chan(r, p.length || e.length ? 'More' : 'Value'));
    }
    if (t.type === 'hand' && !many) {
      const D = a.data, i = Math.round(k.t * (D?.fps || 60));
      if (D && i < D.N) {
        const s = t.id === 'handR' ? 0 : 1, reach = D.info[i * 6 + s], mv = D.info[i * 6 + 4 + s], w = D.info[i * 6 + 2 + s],
          L = [];
        L.push(['Arm stretch', Math.round(reach * 100) + '%', reach > .97 ? 'warn' : '']);
        if (w > .5) L.push(['Wrist held back', w.toFixed(0) + '°', 'warn']);
        if (mv > .3) L.push(['Moved to stay clear', mv.toFixed(1) + ' cm', mv > 4 ? 'warn' : '']);
        out.push(
          sec('In this pose', h('dl', { class: 'facts' }, L.map(([x, y, c]) => [h('dt', {}, x), h('dd', { class: c }, y)])))
        );
      }
    }
    out.push(
      h(
        'div',
        { class: 'row foot' },
        btn('Duplicate at playhead', () => a.duplicate(), { title: 'Ctrl+D' }),
        btn('Delete', () => a.deleteKeys(), { title: 'Delete' })
      )
    );
    return out;
  }

  fingers(t, k, ks, done) {
    const a = this.app,
      lib = a.lib,
      names = Object.keys(lib.fingers),
      custom = Array.isArray(k.pose),
      base = custom ? k.pose : lib.fingers[k.pose],
      out = [];
    const cur = () => {
      let v = (Array.isArray(k.pose) ? k.pose : lib.fingers[k.pose]).slice();
      if (k.mix) {
        const b = Array.isArray(k.mix[0]) ? k.mix[0] : lib.fingers[k.mix[0]];
        v = v.map((x, i) => x + (b[i] - x) * k.mix[1]);
      }
      return v;
    };
    out.push(
      sec(
        'Pose',
        pick(
          [...(custom ? [['', 'Custom shape']] : []), ...names.map(n => [n, nice(n)])],
          custom ? '' : k.pose,
          v => {
            if (!v) return;
            for (const x of ks) {
              x.pose = v;
              delete x.mix;
            }
            done();
          },
          'Finger pose'
        ),
        h(
          'div',
          { class: 'two' },
          pick(
            [['', 'Blend with nothing'], ...names.map(n => [n, 'Blend with ' + nice(n).toLowerCase()])],
            k.mix?.[0] || '',
            v => {
              for (const x of ks)
                if (v) x.mix = [v, x.mix?.[1] ?? .5];
                else delete x.mix;
              done();
            },
            'Blend pose'
          )
        ),
        k.mix
          ? slider({
            label: 'Blend',
            min: 0,
            max: 1,
            value: k.mix[1],
            on: v => {
              for (const x of ks) if (x.mix) x.mix[1] = v;
              a.live(true);
            },
            done
          })
          : null
      )
    );
    const edit = f => {
        const v = cur();
        f(v);
        for (const x of ks) {
          x.pose = v.map(q => Math.round(q * 10) / 10);
          delete x.mix;
        }
        a.live(true);
      },
      v0 = cur(),
      curl = o => (v0[o] + v0[o + 2] + v0[o + 3]) / 3;
    const S = h('div', { class: 'stack' });
    for (const [n, o] of DIG) {
      let last = curl(o);
      S.append(
        slider({
          label: n + ' curl',
          min: -20,
          max: 85,
          step: .5,
          value: last,
          on: v => {
            const d = v - last;
            last = v;
            edit(q => {
              q[o] += d * .9;
              q[o + 2] += d * 1.25;
              q[o + 3] += d * .85;
            });
          },
          done
        })
      );
    }
    {
      let last = v0[17];
      S.append(
        slider({
          label: 'Thumb across',
          min: -40,
          max: 60,
          step: .5,
          value: last,
          on: v => {
            const d = v - last;
            last = v;
            edit(q => { q[17] += d; });
          },
          done
        })
      );
    }
    out.push(sec('Shape', S));
    const all = h(
      'details',
      { open: this.open.has('joints'), ontoggle: e => e.target.open ? this.open.add('joints') : this.open.delete('joints') },
      h('summary', {}, 'Every joint')
    );
    for (const [n, o] of [...DIG, ['Thumb', 16]]) {
      const g = h('div', { class: 'grid g2' });
      (o === 16 ? TH : JN).forEach(
        (l, j) => g.append(num({ label: l, unit: '°', value: v0[o + j], step: 1, on: v => edit(q => { q[o + j] = v; }), done }))
      );
      all.append(h('h4', {}, n), g);
    }
    out.push(h('section', {}, all));
    const nm = h(
      'input',
      { type: 'text', placeholder: 'Name this pose', 'aria-label': 'Name for this pose', onkeydown: e => e.stopPropagation() }
    );
    out.push(
      sec(
        'Keep it',
        h(
          'div',
          { class: 'row' },
          nm,
          btn('Save pose', async () => {
            const n = nm.value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_');
            if (!n) {
              nm.focus();
              return;
            }
            await a.savePose(n, cur());
            for (const x of ks) {
              x.pose = n;
              delete x.mix;
            }
            done();
          })
        )
      )
    );
    return out;
  }

  event(t, k, ks, done) {
    const a = this.app,
      out = [],
      set = (f, v) => {
        for (const x of ks) x[f] = v;
        done();
      };
    out.push(
      sec(
        'Beat',
        pick(
          [['fire', 'Shot'], ['impact', 'Body impact'], ['bump', 'Hand impact'], ['slide', 'Rack the slide']],
          k.type,
          v => set('type', v),
          'Kind of beat'
        ),
        k.type !== 'impact'
          ? h(
            'div',
            { class: 'seg' },
            [['r', 'Right hand'], ['l', 'Left hand']].map(
              ([v, l]) => h(
                'button',
                { type: 'button', class: (k.hand || 'r') === v ? 'on' : '', onclick: () => set('hand', v) },
                l
              )
            )
          )
          : null,
        slider({
          label: 'Power',
          min: 0,
          max: 3,
          value: k.power ?? 1,
          zero: 1,
          on: v => {
            for (const x of ks) x.power = v;
            a.live();
          },
          done
        }),
        k.type === 'fire'
          ? slider({
            label: 'Wrist whip',
            min: 0,
            max: 40,
            step: .5,
            value: k.whip || 0,
            hint: 'Extra muzzle climb in degrees, for a one-handed shot',
            on: v => {
              for (const x of ks)
                if (v) x.whip = v;
                else delete x.whip;
              a.live();
            },
            done
          })
          : null
      )
    );
    return out;
  }

  prop(t, k, ks, done) {
    const a = this.app,
      id = t.id.slice(5),
      pr = a.model.move.props[id],
      out = [],
      o = [
        ['r', 'Right hand'],
        ['l', 'Left hand'],
        ['handR', 'Right palm, placed'],
        ['handL', 'Left palm, placed'],
        ...Object
          .entries(a.model.move.props)
          .filter(([i]) => i !== id)
          .map(([i, p]) => [i, `In the ${(PROP_NAME[p.kind] || p.kind).toLowerCase()} ${i}`]),
        ['free', 'In the air'],
        ['drop', 'Dropped'],
        ['chest', 'On the chest'],
        ['root', 'On the body'],
        ['world', 'In the world']
      ];
    out.push(
      sec(
        'Where it is from here on',
        pick(
          o,
          k.at,
          v => {
            for (const x of ks) {
              x.at = v;
              if (v === 'drop' && a.lib.release?.[pr.kind]) x.rel = true;
            }
            done();
          },
          'Holder'
        ),
        ['r', 'l'].includes(k.at) && a.lib.release?.[pr.kind]
          ? h(
            'label',
            { class: 'chk' },
            h(
              'input',
              {
                type: 'checkbox',
                checked: !!k.catch,
                onchange: e => {
                  for (const x of ks)
                    if (e.target.checked) x.catch = true;
                    else delete x.catch;
                  done();
                }
              }
            ),
            'Caught out of the air'
          )
          : null,
        h(
          'label',
          { class: 'chk' },
          h(
            'input',
            {
              type: 'checkbox',
              checked: !!k.hide,
              onchange: e => {
                for (const x of ks)
                  if (e.target.checked) x.hide = true;
                  else delete x.hide;
                done();
              }
            }
          ),
          'Hidden'
        )
      )
    );
    if (!['r', 'l'].includes(k.at) || k.p) {
      const f = (n, l, u, st) => h(
        'div',
        { class: 'grid g3' },
        l.map(
          (x, i) => num({
            label: x,
            unit: u,
            step: st,
            value: k[n]?.[i] || 0,
            on: v => {
              for (const q of ks) (q[n] ||= [0, 0, 0])[i] = v;
              a.live();
            },
            done
          })
        )
      );
      out.push(sec('Offset', f('p', ['Forward', 'Right', 'Up'], 'cm', .1), f('e', ['Pitch', 'Yaw', 'Roll'], '°', 1)));
    }
    return out;
  }

  moveSet() {
    const a = this.app, m = a.model.move, done = l => () => a.commit(l), P = { ...PHYS, ...(m.physics || {}) }, out = [];
    const txt = (f, l) => h(
      'label',
      { class: 'txt' },
      h('span', {}, l),
      h(
        'input',
        {
          type: 'text',
          value: m[f] || '',
          onkeydown: e => e.stopPropagation(),
          onchange: e => {
            m[f] = e.target.value;
            a.commit('Rename');
            a.library();
          }
        }
      )
    );
    out.push(
      h('header', {}, h('h2', {}, 'Whole move')),
      sec(
        'About',
        txt('name', 'Name'),
        h(
          'div',
          { class: 'grid' },
          num({
            label: 'Length',
            unit: 's',
            step: .05,
            min: .3,
            max: 30,
            value: m.length,
            on: v => {
              m.length = Math.round(v * 60) / 60;
              a.live();
            },
            done: done('Length')
          })
        ),
        h(
          'label',
          { class: 'chk' },
          h(
            'input',
            {
              type: 'checkbox',
              checked: !!m.loop,
              onchange: e => {
                if (e.target.checked) m.loop = true;
                else delete m.loop;
                a.commit('Loop');
              }
            }
          ),
          'Loops without a seam'
        )
      )
    );
    out.push(
      sec(
        'Feel',
        h('p', { class: 'hint' }, 'These act on the whole performance. Double-click a slider to reset it.'),
        h(
          'div',
          { class: 'stack' },
          PH.map(
            ([f, l, lo, hi, d]) => slider({
              label: l,
              min: lo,
              max: hi,
              value: P[f],
              hint: d,
              zero: PHYS[f],
              on: v => {
                m.physics ||= {};
                if (Math.abs(v - PHYS[f]) < 1e-6) delete m.physics[f];
                else m.physics[f] = v;
                a.live(true);
              },
              done: done(l)
            })
          )
        )
      )
    );
    const cl = m.body?.clips || [];
    out.push(
      sec(
        'Motion capture under it',
        h('p', { class: 'hint' }, 'Legs, hips and head bob from your captured clips. Hands stay yours.'),
        cl.map(
          (c, i) => h(
            'div',
            { class: 'clip' },
            h(
              'div',
              { class: 'row' },
              pick(
                (a.clipNames || [c.name]).map(n => [n, n.replace(/^M[FM]_/, '').replace(/_/g, ' ')]),
                c.name,
                v => {
                  c.name = v;
                  a.commit('Clip');
                },
                'Captured clip'
              ),
              btn('Remove', () => {
                cl.splice(i, 1);
                a.commit('Remove clip');
              })
            ),
            h(
              'div',
              { class: 'grid g3' },
              num({
                label: 'From',
                unit: 's',
                step: .02,
                value: c.t0 || 0,
                on: v => {
                  c.t0 = v;
                  a.live();
                },
                done: done('Clip')
              }),
              num({
                label: 'To',
                unit: 's',
                step: .02,
                value: Math.min(c.t1 ?? m.length, 999),
                on: v => {
                  c.t1 = v;
                  a.live();
                },
                done: done('Clip')
              }),
              num({
                label: 'Speed',
                unit: '×',
                step: .02,
                value: c.rate ?? 1,
                on: v => {
                  c.rate = v;
                  a.live();
                },
                done: done('Clip')
              })
            )
          )
        ),
        h(
          'div',
          { class: 'row' },
          btn('Add a clip', () => {
            (m.body ||= {}).clips ||= [];
            m.body.clips.push({ name: (a.clipNames || ['MF_Unarmed_Jog_Fwd'])[0], t0: 0, t1: m.length, travel: 0 });
            a.commit('Add clip');
          })
        )
      )
    );
    out.push(h('div', { class: 'row foot' }, btn('Swap left and right', () => a.mirror())));
    return out;
  }
}
