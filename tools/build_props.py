"""Builds the things the hands hold: a pistol with its magazine (modelled by tools/model_pistol.py), its case, a flashlight and a phone (drawn here).

    python tools/build_props.py          then run tools/build_body.py, which packs them with the body

Every prop has its own space in centimetres: X forward, Z up. A name ending in _l is the mirrored twin for the left hand."""
import json, os
import numpy as np
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__))); meshes, blob = [], bytearray()
def put(a):
    while len(blob) % 4: blob.append(0)
    o = len(blob); blob.extend(a.tobytes()); return [o, int(a.size)]
def add(name, mat, v, f, n, uv, mirror=False):   # one normal and one uv per point
    v, n, uv, f = np.asarray(v, float), np.asarray(n, float), np.asarray(uv, float), np.asarray(f, int); d = v[f]; fn = np.cross(d[:, 1] - d[:, 0], d[:, 2] - d[:, 0]); ok = np.linalg.norm(fn, axis=1) > 1e-7; f, fn = f[ok], fn[ok]
    if (fn * n[f].sum(1)).sum() < 0: f = f[:, ::-1]
    n = n / (np.linalg.norm(n, axis=1, keepdims=True) + 1e-12); pid = np.unique(np.round(v / 1e-3).astype(np.int64), axis=0, return_inverse=True)[1].ravel()
    for nm, V, N, F in ((name, v, n, f),) + (((name + '_l', v * [1, -1, 1], n * [1, -1, 1], f[:, ::-1]),) if mirror else ()): meshes.append(dict(name=nm, material=mat, tag=nm, prop=True, verts=len(V), tris=len(F), pos=put(V.astype('<f4')), nrm=put(N.astype('<f4')), uv=put(uv.astype('<f4')), idx=put(F.astype('<u4')), bi=put(np.zeros((len(V), 4), '<u2')), bw=put(np.tile(np.array([1, 0, 0, 0], '<f4'), (len(V), 1))), pid=put(pid.astype('<u4')))); print(f'{nm:16s} {len(V):6d} points {len(F):6d} triangles  size', (V.max(0) - V.min(0)).round(1))
def facet(v, f, crease=32):                      # shades smooth surfaces smooth and keeps hard edges hard
    v, f = np.asarray(v, float), np.asarray(f, int); d = v[f]; fn = np.cross(d[:, 1] - d[:, 0], d[:, 2] - d[:, 0]); un = fn / (np.linalg.norm(fn, axis=1, keepdims=True) + 1e-12); by = {}
    for t, x in enumerate(f):
        for i in x: by.setdefault(int(i), []).append(t)
    V, N, F, seen = [], [], [], {}; c = np.cos(np.radians(crease))
    for t, x in enumerate(f):
        r = []
        for i in x:
            q = np.array(by[int(i)]); n = fn[q][un[q] @ un[t] > c].sum(0); n /= np.linalg.norm(n) + 1e-12; k = (int(i),) + tuple(np.round(n, 2)); 
            if k not in seen: seen[k] = len(V); V.append(v[i]); N.append(n)
            r.append(seen[k])
        F.append(r)
    return np.array(V), np.array(F), np.array(N)
def lathe(prof, seg=56, relief=None):            # prof: (x, radius) from the back to the front, closed at both ends
    a = np.arange(seg) / seg * 2 * np.pi; v = [[prof[0][0], 0, 0]]; f = []
    for x, r in prof:
        for j, t in enumerate(a): q = r + (relief(x, t) if relief else 0); v.append([x, q * np.cos(t), q * np.sin(t)])
    v.append([prof[-1][0], 0, 0]); m = len(prof)
    for j in range(seg):
        k = (j + 1) % seg; f.append([0, 1 + j, 1 + k]); e = 1 + (m - 1) * seg; f.append([len(v) - 1, e + k, e + j])
        for i in range(m - 1): p = 1 + i * seg; f += [[p + j, p + seg + j, p + seg + k], [p + j, p + seg + k, p + k]]
    f = np.array(f); v = np.array(v); d = v[f]; return v, f if (d[:, 0] * np.cross(d[:, 1], d[:, 2])).sum() > 0 else f[:, ::-1]

Z = np.load(os.path.join(ROOT, 'sources', 'props', 'pistol.npz'))
for n in ('pistol_frame', 'pistol_slide', 'mag'): V, F, N = facet(Z[n + '.v'], Z[n + '.f'].astype(int), 30); add(n, 'steel', V, F, N, V[:, [0, 2]] * .1, True)
# empty case, open at the front
v, f = lathe([(-.96, .44), (-.94, .49), (-.86, .5), (-.84, .49), (-.83, .42), (-.72, .42), (-.66, .485), (.93, .475), (.96, .465), (.96, .435), (.93, .425), (-.5, .42)], 40); V, F, N = facet(v, f, 38); add('case', 'brass', V, F, N, V[:, [0, 2]])

# flashlight: 15 cm long, the beam leaves along +X, the switch is at the tail
kn = lambda x, t: -.035 * (np.sin(12 * t + x * 9) > .2) * (np.sin(12 * t - x * 9) > .2) if -5.6 < x < 1.6 else (-.12 * (np.cos(8 * t) > .55) if 4.3 < x < 6.0 else 0)
xs = [-7.4, -7.4, -7.3, -6.9, -6.7, -6.6, -6.3, -6.2, -6.1, -5.7] + list(np.linspace(-5.6, 1.6, 73)) + [1.7, 2.0, 2.1, 2.5, 2.6, 3.0, 3.6, 4.1, 4.3, 4.4, 5.9, 6.0, 6.2, 7.3, 7.5, 7.6, 7.6, 7.45, 7.0]
rs = [.55, 1.12, 1.24, 1.32, 1.32, 1.22, 1.22, 1.32, 1.32, 1.3] + [1.3] * 73 + [1.3, 1.3, 1.18, 1.18, 1.3, 1.42, 1.72, 1.86, 1.86, 1.86, 1.86, 1.86, 1.9, 1.9, 1.84, 1.72, 1.6, 1.52, 1.42]
v, f = lathe(list(zip(xs, rs)), 64, kn); V, F, N = facet(v, f, 38); add('light_body', 'anodised', V, F, N, V[:, [0, 2]] * .2)
v, f = lathe([(-7.75, .2), (-7.72, .42), (-7.6, .5), (-7.38, .5)], 28); V, F, N = facet(v, f, 50); add('light_switch', 'rubber', V, F, N, V[:, [1, 2]])
v, f = lathe([(6.98, 1.40), (7.05, 1.40), (7.10, .9), (7.12, .3)], 40); V, F, N = facet(v, f, 50); add('light_lens', 'lamp', V, F, N, V[:, [1, 2]])

# phone: 7.1 x 14.8 x 0.82 cm, the screen faces +X, the top is +Z
def slab(w, h, d, r, bev, seg=10, x0=0.):
    c = []
    for q, (cx, cy) in enumerate(((1, 1), (-1, 1), (-1, -1), (1, -1))):
        for k in range(seg + 1): t = (q + k / seg) * np.pi / 2; c.append((cx * (w / 2 - r) + r * np.cos(t), cy * (h / 2 - r) + r * np.sin(t), np.cos(t), np.sin(t)))
    c = np.array(c); m = len(c); rows = [(-d / 2, bev), (-d / 2 + bev * .3, bev * .3), (-d / 2 + bev, 0), (d / 2 - bev, 0), (d / 2 - bev * .3, bev * .3), (d / 2, bev)]; v = [[x0 - d / 2, 0, 0]]
    for x, i in rows: v += [[x0 + x, p[0] - p[2] * i, p[1] - p[3] * i] for p in c]
    v.append([x0 + d / 2, 0, 0]); f = []
    for j in range(m):
        k = (j + 1) % m; f.append([0, 1 + k, 1 + j]); e = 1 + 5 * m; f.append([len(v) - 1, e + j, e + k])
        for i in range(5): p = 1 + i * m; f += [[p + j, p + k, p + m + k], [p + j, p + m + k, p + m + j]]
    f = np.array(f); v = np.array(v); q = v[f]; return v, f if (q[:, 0] * np.cross(q[:, 1], q[:, 2])).sum() > 0 else f[:, ::-1]
v, f = slab(7.1, 14.8, .82, .95, .14); V, F, N = facet(v, f, 40); add('phone_body', 'anodised', V, F, N, V[:, [1, 2]] * .1)
v, f = slab(6.7, 14.4, .03, .8, .008, x0=.42); V, F, N = facet(v, f, 40); add('phone_screen', 'screen', V, F, N, np.stack([.5 - V[:, 1] / 6.7, .5 - V[:, 2] / 14.4], 1))
v, f = slab(2.6, 2.9, .16, .6, .05, x0=-.47); V, F, N = facet(v + [0, 1.75, 5.2], f, 40); add('phone_camera', 'steel', V, F, N, V[:, [1, 2]] * .2)
json.dump(meshes, open(os.path.join(ROOT, 'assets', 'props.json'), 'w')); open(os.path.join(ROOT, 'assets', 'props.bin'), 'wb').write(bytes(blob)); print(round(len(blob) / 1e6, 1), 'MB')
