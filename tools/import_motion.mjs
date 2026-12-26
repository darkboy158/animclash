// Body motion from a BVH file, put on the performer: 60 frames a second, our proportions, the feet on our ground.
// Every joint's turn away from the file's own rest pose is given to the same joint of the performer, so any size of
// skeleton works.
import fs from 'fs';
import path from 'path';
import { v3, Q, T, clamp } from '../engine/math.js';
import { loadRig, ROOT } from '../engine/node.js';
import { pretty } from '../engine/pretty.js';
const HELP = `animclash import <file.bvh> [options]    body motion for the editor

  --name walk        name of the clip, else the file's name
  --start 1.5        first second to use        --end 4       last second
  --turn 90          turn the walk by so many degrees, if it does not go forward
  --rest first       the file's first frame is its T-pose (default: found by itself)
  --map joints.json  your own joint names, such as { "thigh_l": "LHip", "hips": "Bip" }
  --move             also make a move with it, ready to open in the editor

Works with Mixamo, CMU, Rokoko, SOMA, 3ds Max and most other joint names. Check the licence of the motion before you share it.`;

export function readBvh(text) {
  const L = text.split(/\r?\n/), joints = [], stack = [];
  let cur = null, i = 0;
  for (; i < L.length; i++) {
    const w = L[i].trim().split(/\s+/);
    if (w[0] === 'MOTION') break;
    if (['ROOT', 'JOINT', 'End'].includes(w[0])) {
      joints.push({
        name: w[0] === 'End' ? joints[cur].name + '_end' : w.slice(1).join(' '),
        parent: cur,
        channels: [],
        offset: [0, 0, 0],
        end: w[0] === 'End'
      });
      stack.push(cur);
      cur = joints.length - 1;
    } else if (w[0] === 'OFFSET') joints[cur].offset = w.slice(1, 4).map(Number);
    else if (w[0] === 'CHANNELS') joints[cur].channels = w.slice(2);
    else if (w[0] === '}') cur = stack.pop();
  }
  if (i >= L.length || !joints.length) throw Error('This is not a BVH file: it has no HIERARCHY or no MOTION part.');
  const find = re => {
      const l = L.slice(i, i + 6).find(l => re.test(l));
      return l && +l.split(':')[1];
    },
    dt = find(/^\s*Frame Time:/i),
    first = i + 1 + L.slice(i + 1).findIndex(l => /^\s*Frame Time:/i.test(l)) + 1,
    width = joints.reduce((n, j) => n + j.channels.length, 0);
  const rows = L.slice(first).filter(l => l.trim()).map(l => l.trim().split(/\s+/).map(Number));
  if (!(dt > 0) || !rows.length) throw Error('The MOTION part has no frames.');
  const bad = rows.findIndex(r => r.length < width || !r.slice(0, width).every(Number.isFinite));
  if (bad >= 0) throw Error(`Frame ${bad + 1} should hold ${width} numbers, but does not.`);
  return { joints, dt, rows };
}

// ---- which joint is which ----
const plain = s => s.replace(/^.*[:|]/, '').replace(/[^a-z0-9]/gi, '').toLowerCase();

const sideOf = raw => {
  const n = raw.replace(/^.*[:|]/, '').replace(/^Bip\d+[ _]/, '');
  for (
    const [s, re] of [
      ['l', [/^left/i, /^l[_. -]/i, /^l(?=[A-Z])/, /[_. -]l$/i, /left$/i]],
      ['r', [/^right/i, /^r[_. -]/i, /^r(?=[A-Z])/, /[_. -]r$/i, /right$/i]]
    ]
  )
    for (const r of re) if (r.test(n)) return [s, plain(n.replace(r, ''))];
  return ['', plain(n)];
};

export function matchJoints(joints, own = {}) {
  const by = { l: {}, r: {}, '': {} },
    out = {},
    exact = n => {
      const i = joints.findIndex(j => j.name === n);
      if (i < 0) throw Error(`--map names a joint "${n}" that is not in the file.`);
      return i;
    };
  joints.forEach((j, i) => {
    if (j.end) return;
    const [s, n] = sideOf(j.name);
    by[s][n] ??= i;
  });
  const first = (o, names) => {
    for (const n of names) if (o[n] !== undefined) return o[n];
  };
  for (const s of ['l', 'r']) {
    const o = by[s],
      shin = first(o, ['lowerleg', 'lowleg', 'calf', 'shin', 'knee']),
      arm = first(o, ['upperarm', 'uparm', 'arm', 'shldr']);
    out['thigh_' + s] = first(o, ['upleg', 'upperleg', 'thigh']) ?? (shin !== undefined ? first(o, ['leg', 'hip']) : o.hip);
    out['calf_' + s] = shin ?? o.leg;
    out['foot_' + s] = first(o, ['foot', 'ankle']);
    out['ball_' + s] = first(o, ['toebase', 'toe', 'toes', 'toe0', 'ball']);
    out['upperarm_' + s] = arm ?? o.shoulder;
    out['clavicle_' + s] = first(o, ['clavicle', 'collar']) ?? (arm !== undefined ? o.shoulder : undefined);
    out['lowerarm_' + s] = first(o, ['forearm', 'lowerarm', 'lowarm', 'elbow']);
    out['hand_' + s] = first(o, ['hand', 'wrist']);
    out['finger_' + s] = first(
      o,
      ['handmiddle1', 'middle1', 'middle01', 'handindex1', 'index1', 'index01', 'finger1', 'fingerbase']
    );
  }
  out.hips = first(by[''], ['hips', 'pelvis', 'hip', 'root']) ?? joints.findIndex(j => j.parent === null);
  out.head = by[''].head;
  for (const [k, n] of Object.entries(own)) out[k] = exact(n);
  const need = [
    'hips',
    'head',
    ...['thigh', 'calf', 'foot', 'upperarm', 'lowerarm', 'hand'].flatMap(b => [b + '_l', b + '_r'])
  ].filter(k => out[k] === undefined);
  if (need.length)
    throw Error(
      `Could not find these joints: ${need.join(', ')}.\nThe file has: ${joints.filter(j => !j.end).map(j => j.name).join(', ')}\nName them yourself with --map joints.json`
    );
  const chain = [];
  for (let i = joints[out.head].parent; i !== null && i !== out.hips; i = joints[i].parent) chain.unshift(i);
  out.neck = chain.filter(i => /neck/i.test(joints[i].name));
  out.spine = chain.filter(i => !out.neck.includes(i));
  for (const s of ['l', 'r'])
    if (out['finger_' + s] === undefined) {
      const c = joints.findIndex(j => j.parent === out['hand_' + s]);
      if (c >= 0) out['finger_' + s] = c;
    }
  return out;
}

// ---- turns ----
const mul3 = (a, b) => {
  const r = Array(9).fill(0);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++) r[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return r;
};

const about = (axis, d) => {
  const a = d * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
  return axis === 'X' ? [1, 0, 0, 0, c, -s, 0, s, c] : axis === 'Y' ? [c, 0, s, 0, 1, 0, -s, 0, c] : [c, -s, 0, s, c, 0, 0, 0, 1];
};

const quat = ([a, b, c, d, e, f, g, h, i]) => {
  const t = a + e + i;
  let s;
  if (t > 0) {
    s = Math.sqrt(t + 1) * 2;
    return Q.norm([(h - f) / s, (c - g) / s, (d - b) / s, s / 4]);
  }
  if (a > e && a > i) {
    s = Math.sqrt(1 + a - e - i) * 2;
    return Q.norm([s / 4, (b + d) / s, (c + g) / s, (h - f) / s]);
  }
  if (e > i) {
    s = Math.sqrt(1 + e - a - i) * 2;
    return Q.norm([(b + d) / s, s / 4, (f + h) / s, (c - g) / s]);
  }
  s = Math.sqrt(1 + i - a - e) * 2;
  return Q.norm([(c + g) / s, (f + h) / s, s / 4, (d - b) / s]);
};

const softTurns = (q, s) => {
  const R = Math.ceil(s * 3);
  return s < .3
    ? q
    : q.map((c, i) => {
      let e = [0, 0, 0], W = 0;
      const inv = Q.inv(c);
      for (let k = -R; k <= R; k++) {
        const w = Math.exp(-k * k / (2 * s * s));
        let d = Q.mul(inv, q[clamp(i + k, 0, q.length - 1)]);
        if (d[3] < 0) d = d.map(v => -v);
        e = v3.mad(e, Q.log(d), w);
        W += w;
      }
      return Q.norm(Q.mul(c, Q.exp(v3.mul(e, 1 / W))));
    });
};

const softPoints = (a, s) => {
  const R = Math.ceil(s * 3);
  return s < .3
    ? a
    : a.map((c, i) => {
      let e = c.map(() => 0), W = 0;
      for (let k = -R; k <= R; k++) {
        const w = Math.exp(-k * k / (2 * s * s)), x = a[clamp(i + k, 0, a.length - 1)];
        e = e.map((v, n) => v + x[n] * w);
        W += w;
      }
      return e.map(v => v / W);
    });
};

const KEEP = [
  'root',
  'pelvis',
  'spine_01',
  'spine_02',
  'spine_03',
  'spine_04',
  'spine_05',
  'neck_01',
  'neck_02',
  'head',
  ...['l', 'r'].flatMap(s => ['clavicle', 'upperarm', 'lowerarm', 'hand', 'thigh', 'calf', 'foot', 'ball'].map(b => `${b}_${s}`))
];

export function convert(
  { joints, dt, rows },
  { name = 'clip', start = 0, end = Infinity, turn = null, rest = 'auto', map = {}, rig = loadRig().rig } = {}
) {
  const J = matchJoints(joints, map),
    axisOf = v => {
      const k = v.map(Math.abs), i = k.indexOf(Math.max(...k));
      return [0, 1, 2].map(c => c === i ? Math.sign(v[i]) : 0);
    };
  // the file's rest pose: all turns zero, or its first frame
  const local = row => {
    let c = 0;
    return joints.map(j => {
      let m = [1, 0, 0, 0, 1, 0, 0, 0, 1];
      const p = j.parent === null ? [0, 0, 0] : j.offset.slice();
      for (const h of j.channels) {
        const v = row ? row[c] : 0;
        c++;
        if (/position$/i.test(h)) { if (row && j.parent === null) p['XYZ'.indexOf(h[0].toUpperCase())] = v; } else
          m = mul3(m, about(h[0].toUpperCase(), v));
      }
      return { m, p };
    });
  };
  const world = L => {
    const o = [];
    joints.forEach((j, i) => {
      const P = o[j.parent];
      o.push(
        P ? { p: v3.add(P.p, [0, 1, 2].map(r => v3.dot(P.m.slice(r * 3, r * 3 + 3), L[i].p))), m: mul3(P.m, L[i].m) } : L[i]
      );
    });
    return o;
  };
  const stands = W => {
    const p = k => W[J[k]].p,
      hips = v3.mul(v3.add(p('thigh_l'), p('thigh_r')), .5),
      feet = v3.mul(v3.add(p('foot_l'), p('foot_r')), .5),
      up = v3.sub(p('head'), hips),
      leg = v3.sub(feet, hips);
    return v3.len(leg) > 1e-6 && v3.dot(v3.norm(up), v3.norm(leg)) < -.9;
  };
  const zero = world(local(null)),
    one = world(local(rows[0])),
    R0 = rest === 'first' ? one : rest === 'zero' || stands(zero) ? zero : stands(one) ? one : null;
  if (!R0)
    throw Error(
      'Neither the zero pose nor the first frame of this file stands upright, so its rest pose is not known. Try --rest first or --rest zero.'
    );
  const p0 = k => R0[J[k]].p,
    up = axisOf(v3.sub(p0('head'), v3.mul(v3.add(p0('foot_l'), p0('foot_r')), .5))),
    left0 = v3.sub(p0('thigh_l'), p0('thigh_r')),
    left = axisOf(v3.mad(left0, up, -v3.dot(left0, up))),
    ahead = v3.cross(left, up),
    S = [ahead, v3.mul(left, -1), up];
  // the file's axes into ours: X ahead, Y right, Z up
  const toP = p => S.map(a => v3.dot(a, p)), toQ = m => quat(mul3(mul3(S.flat(), m), [0, 1, 2].flatMap(r => S.map(a => a[r]))));
  const T0 = R0.map(x => ({ p: toP(x.p), q: toQ(x.m) })),
    G0 = Object.fromEntries(KEEP.map(b => [b, rig.bind[rig.idx[b]]])),
    parent = Object.fromEntries(KEEP.map(b => [b, rig.bones[rig.parent[rig.idx[b]]]]));
  // read the frames we need, take the shake of the markers out, then bring them to 60 a second
  const from = rest === 'first' || R0 === one ? 1 : 0,
    a = clamp(Math.round(start / dt), from, rows.length - 1),
    b = clamp(Math.round(end / dt), a, rows.length - 1);
  if (b - a < 2) throw Error('Less than three frames are left between --start and --end.');
  const raw = rows.slice(a, b + 1).map(local),
    smooth = .011 / dt,
    turns = joints.map((_, k) => softTurns(raw.map(f => toQ(f[k].m)), smooth)),
    hip = softPoints(raw.map(f => toP(f[0].p)), smooth),
    offs = joints.map(j => toP(j.offset)),
    n60 = Math.floor((b - a) * dt * 60 + 1e-6) + 1;
  const length = (A, k1, k2) => v3.dist(A[J[k1]].p, A[J[k2]].p),
    gd = (x, y) => v3.dist(G0[x].p, G0[y].p),
    legs = ['l', 'r'].reduce((s, x) => s + length(T0, 'thigh_' + x, 'calf_' + x) + length(T0, 'calf_' + x, 'foot_' + x), 0) / 2,
    scale = (gd('thigh_l', 'calf_l') + gd('calf_l', 'foot_l')) / legs;
  const frames = Array.from({ length: n60 }, (_, i) => {
    const x = Math.min(i / 60 / dt, raw.length - 1), k = Math.min(Math.floor(x), raw.length - 2), u = x - k, W = [];
    joints.forEach((j, c) => {
      const l = { p: j.parent === null ? v3.lerp(hip[k], hip[k + 1], u) : offs[c], q: Q.slerp(turns[c][k], turns[c][k + 1], u) };
      W.push(j.parent === null ? l : T.mul(W[j.parent], l));
    });
    return W;
  });
  // which way is forward: the way it travels, or the way it faces when it stays in place
  const pelvisTurn = f => Q.mul(f[J.hips].q, Q.inv(T0[J.hips].q)), go = v3.sub(frames.at(-1)[J.hips].p, frames[0][J.hips].p);
  let yaw = turn;
  if (yaw === null) {
    if (Math.hypot(go[0], go[1]) * scale > 60) yaw = -Math.atan2(go[1], go[0]) * 180 / Math.PI;
    else {
      let x = 0, y = 0;
      for (const f of frames.slice(0, 36)) {
        const d = Q.rot(pelvisTurn(f), [1, 0, 0]);
        x += d[0];
        y += d[1];
      }
      yaw = -Math.atan2(y, x) * 180 / Math.PI;
    }
  }
  const spin = Q.euler(0, yaw, 0), F = frames.map(f => f.map(x => ({ p: Q.rot(spin, v3.mul(x.p, scale)), q: Q.mul(spin, x.q) })));
  // each bone: the turn away from rest, after its rest direction is laid on ours
  const D = (f, i) => Q.mul(f[i].q, Q.inv(T0[i].q)),
    dirT = (i, k) => v3.norm(v3.sub(T0[k].p, T0[i].p)),
    dirG = (x, y) => v3.norm(v3.sub(G0[y].p, G0[x].p)),
    lay = {};
  for (const s of ['l', 'r']) {
    for (const [x, y] of [['upperarm', 'lowerarm'], ['lowerarm', 'hand'], ['thigh', 'calf'], ['calf', 'foot']])
      lay[`${x}_${s}`] = Q.between(dirG(`${x}_${s}`, `${y}_${s}`), dirT(J[`${x}_${s}`], J[`${y}_${s}`]));
    const f = J['finger_' + s];
    lay['hand_' + s] = f === undefined
      ? lay['lowerarm_' + s]
      : Q.between(v3.norm(v3.sub(rig.bind[rig.idx['middle_01_' + s]].p, G0['hand_' + s].p)), dirT(J['hand_' + s], f));
  }
  const column = [J.hips, ...J.spine],
    along = (f, u) => {
      const x = u * (column.length - 1), i = Math.min(Math.floor(x), column.length - 1), k = Math.min(i + 1, column.length - 1);
      return Q.slerp(D(f, column[i]), D(f, column[k]), x - i);
    };
  const turnOf = (f, b) => {
    if (b === 'pelvis') return D(f, J.hips);
    const sp = b.match(/^spine_0(\d)$/);
    if (sp) return along(f, sp[1] / 5);
    if (b === 'head') return D(f, J.head);
    if (b === 'neck_01') return J.neck.length ? D(f, J.neck[0]) : Q.slerp(along(f, 1), D(f, J.head), .33);
    if (b === 'neck_02') return Q.slerp(J.neck.length ? D(f, J.neck.at(-1)) : along(f, 1), D(f, J.head), .5);
    const i = J[b];
    return i !== undefined ? D(f, i) : b.startsWith('ball') ? D(f, J['foot_' + b.slice(-1)]) : along(f, 1);
  };
  // the ground: where the front of the feet rests while it rests
  const toe = (f, s) => J['ball_' + s] !== undefined
      ? f[J['ball_' + s]].p
      : T.pt({ p: f[J['foot_' + s]].p, q: D(f, J['foot_' + s]) }, v3.sub(G0['ball_' + s].p, G0['foot_' + s].p)),
    low = [];
  for (const s of ['l', 'r'])
    for (let i = 1; i < F.length - 1; i++) if (v3.dist(toe(F[i + 1], s), toe(F[i - 1], s)) * 30 < 25) low.push(toe(F[i], s)[2]);
  low.sort((x, y) => x - y);
  const ground = (
    low.length ? low[Math.floor(low.length * .3)] : Math.min(...F.map(f => Math.min(toe(f, 'l')[2], toe(f, 'r')[2])))
  )
    - G0.ball_l.p[2];
  const mid = f => v3.mul(v3.add(f[J.thigh_l].p, f[J.thigh_r].p), .5),
    pelvis0 = v3.sub(G0.pelvis.p, v3.mul(v3.add(G0.thigh_l.p, G0.thigh_r.p), .5)),
    track = softPoints(F.map(f => mid(f).slice(0, 2)), .13 * 60),
    out = [],
    root = [];
  F.forEach((f, i) => {
    const R = [...track[i], 0], o = {};
    for (const b of KEEP) {
      if (b === 'root') {
        o[b] = { p: [0, 0, 0], q: G0.root.q };
        continue;
      }
      const d = turnOf(f, b), q = Q.norm(Q.mul(Q.mul(d, lay[b] || Q.id()), G0[b].q));
      let p;
      // our shoe is laid on the front of the foot, the ankle follows
      if (b === 'pelvis') p = v3.add(v3.sub(v3.sub(mid(f), R), [0, 0, ground]), Q.rot(d, pelvis0));
      else if (b.startsWith('foot')) {
        const s = b.slice(-1),
          at = v3.sub(v3.sub(f[J[b]].p, R), [0, 0, ground]),
          ball = v3.sub(v3.sub(toe(f, s), R), [0, 0, ground]);
        p = [at[0], at[1], v3.sub(ball, Q.rot(d, v3.sub(G0['ball_' + s].p, G0[b].p)))[2]];
      } else {
        const P = o[parent[b]], P0 = G0[parent[b]];
        p = v3.add(P.p, Q.rot(Q.mul(P.q, Q.inv(P0.q)), v3.sub(G0[b].p, P0.p)));
      }
      o[b] = { p, q };
    }
    out.push(
      KEEP.map(b => {
        const P = o[parent[b]], l = P ? T.mul(T.inv(P), o[b]) : { p: [0, 0, 0], q: Q.id() };
        return [...l.p.map(v => +v.toFixed(3)), ...l.q.map(v => +v.toFixed(5))];
      })
    );
    root.push([R[0] - track[0][0], R[1] - track[0][1], 0, 0].map(v => +v.toFixed(3)));
  });
  return {
    clip: { name, fps: 60, bones: KEEP, loop: false, speed: [0, 0, 0], root, frames: out },
    joints: J,
    scale,
    yaw,
    ground,
    seconds: (n60 - 1) / 60,
    travel: Math.hypot(...root.at(-1).slice(0, 2))
  };
}

export async function run(args) {
  const opt = n => {
      const i = args.indexOf('--' + n);
      return i >= 0 ? args[i + 1] : undefined;
    },
    num = (n, d) => {
      const v = opt(n);
      if (v === undefined) return d;
      if (!Number.isFinite(+v)) throw Error(`--${n} needs a number.`);
      return +v;
    },
    file = args.find(
      (a, i) => !a.startsWith('--') && (!i || !['--name', '--start', '--end', '--turn', '--rest', '--map'].includes(args[i - 1]))
    );
  if (!file || args.includes('--help')) {
    console.log(HELP);
    return args.includes('--help') ? 0 : 2;
  }
  if (!fs.existsSync(file)) throw Error(`There is no file ${file}`);
  const name = (opt('name') || path.basename(file, path.extname(file))).toLowerCase().replace(/[^a-z0-9_]+/g, '_'),
    r = convert(
      readBvh(fs.readFileSync(file, 'utf8')),
      {
        name,
        start: num('start', 0),
        end: num('end', Infinity),
        turn: num('turn', null),
        rest: opt('rest') || 'auto',
        map: opt('map') ? JSON.parse(fs.readFileSync(opt('map'))) : {}
      }
    );
  fs.mkdirSync(path.join(ROOT, 'assets/clips'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, 'assets/clips', name + '.json'), JSON.stringify(r.clip));
  console.log(
    `assets/clips/${name}.json  ${r.seconds.toFixed(2)} s, travels ${(r.travel / 100).toFixed(1)} m, size x ${r.scale.toFixed(3)}, turned ${r.yaw.toFixed(0)} degrees`
  );
  if (args.includes('--move')) {
    const f = path.join(ROOT, 'moves', name + '.json');
    if (fs.existsSync(f)) throw Error(`moves/${name}.json exists already.`);
    fs.writeFileSync(
      f,
      pretty({
        name: name[0].toUpperCase() + name.slice(1).replace(/_/g, ' '),
        length: +r.seconds.toFixed(2),
        seed: 1,
        body: { clips: [{ name }] },
        props: {},
        tracks: {
          handR: [{ t: 0, p: [31, 13, -23], e: [20, -7, -32] }],
          handL: [{ t: 0, p: [31, -13, -23], e: [20, 7, 32] }],
          fingersR: [{ t: 0, pose: 'relaxed' }],
          fingersL: [{ t: 0, pose: 'relaxed' }]
        },
        events: []
      })
    );
    console.log(`moves/${name}.json  open it in the editor`);
  }
  return 0;
}
