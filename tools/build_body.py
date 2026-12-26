"""Builds the performer: skeleton, hands, clothes and shoes.

    python tools/build_body.py            needs Python 3 and numpy, nothing else

Reads   sources/body/skin_standard.npz    a neutral body (Apache-2.0, see ASSETS.md)
        sources/hands/Hand_Nails_R.gltf   a right hand   (CC0, see ASSETS.md)
Writes  assets/rig.json, assets/rig.bin

Space: centimetres, Z up, left handed, the figure faces +Y, its right side is at -X. The clothes are cut here, from the body itself."""
import base64, json, os
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC, OUT = os.path.join(ROOT, 'sources'), os.path.join(ROOT, 'assets')
SOLE = 2.4            # the shoes lift the body by this much
HAND = .90            # the free hand is a little large for this body
rng = np.random.default_rng(7)


# ---- small helpers -----------------------------------------------------------------------------
def sm(a, b, x): t = np.clip((np.asarray(x, float) - a) / (b - a), 0, 1); return t * t * (3 - 2 * t)
def unit(v): v = np.asarray(v, float); return v / (np.linalg.norm(v, axis=-1, keepdims=True) + 1e-12)
def qmat(q):
    x, y, z, w = q; return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
def matq(m):
    t = np.trace(m)
    if t > 0: s = np.sqrt(t + 1) * 2; q = [(m[2, 1] - m[1, 2]) / s, (m[0, 2] - m[2, 0]) / s, (m[1, 0] - m[0, 1]) / s, s / 4]
    else:
        i = int(np.argmax(np.diag(m))); j, k = (i + 1) % 3, (i + 2) % 3; s = np.sqrt(1 + m[i, i] - m[j, j] - m[k, k]) * 2; q = [0] * 4
        q[i] = s / 4; q[j] = (m[j, i] + m[i, j]) / s; q[k] = (m[k, i] + m[i, k]) / s; q[3] = (m[k, j] - m[j, k]) / s
    q = np.array(q); return q / np.linalg.norm(q)
def frame(x, z):      # x is kept, z is made square to it
    x = unit(x); y = unit(np.cross(z, x)); return np.stack([x, y, np.cross(x, y)], 1)
def kabsch(A, B, w):
    w = w / w.sum(); a, b = w @ A, w @ B; U, s, V = np.linalg.svd(((A - a) * w[:, None]).T @ (B - b)); d = np.sign(np.linalg.det(V.T @ U.T)); R = V.T @ np.diag([1, 1, d]) @ U.T; return R, b - R @ a
def groups(v, tol): return np.unique(np.round(v / tol).astype(np.int64), axis=0, return_inverse=True)[1].ravel()
def normals(v, f, key=None):
    n = np.zeros_like(v); d = v[f]; fn = np.cross(d[:, 1] - d[:, 0], d[:, 2] - d[:, 0])
    if key is None: key = np.arange(len(v))
    a = np.zeros((key.max() + 1, 3))
    for k in range(3): np.add.at(a, key[f[:, k]], fn)
    return unit(a)[key]
def compact(f, *arrays):
    used, inv = np.unique(f, return_inverse=True); return (inv.reshape(-1, 3),) + tuple(a[used] for a in arrays)
def edges(f): e = np.sort(np.r_[f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]], 1); return np.unique(e, axis=0)
def smooth(x, f, n, lam=.5, weight=None, keep=None):   # moves every point towards its neighbours
    e = edges(f); x = x.copy(); cnt = np.zeros(len(x)); np.add.at(cnt, e[:, 0], 1); np.add.at(cnt, e[:, 1], 1); cnt = np.maximum(cnt, 1)
    for _ in range(n):
        a = np.zeros_like(x); np.add.at(a, e[:, 0], x[e[:, 1]]); np.add.at(a, e[:, 1], x[e[:, 0]]); a /= cnt.reshape((-1,) + (1,) * (x.ndim - 1)); w = lam if weight is None else lam * weight.reshape((-1,) + (1,) * (x.ndim - 1)); y = x + (a - x) * w
        if keep is not None: y[keep] = x[keep]
        x = y
    return x
def cut(v, f, data, d):  # keeps the side where d > 0 and cuts triangles exactly along d = 0
    v, d = list(map(np.asarray, v)), list(d); data = [list(a) for a in data]; new = {}; out = []
    def mid(a, b):
        k = (min(a, b), max(a, b))
        if k not in new:
            a, b = k; t = d[a] / (d[a] - d[b]); v.append(v[a] + (v[b] - v[a]) * t); d.append(0.); [q.append(q[a] + (q[b] - q[a]) * t) for q in data]; new[k] = len(v) - 1
        return new[k]
    for t in f:
        s = [d[i] > 0 for i in t]; c = sum(s)
        if c == 3: out.append(t)
        elif c == 1: i = s.index(True); a, b, e = t[i], t[(i + 1) % 3], t[(i + 2) % 3]; out.append([a, mid(a, b), mid(a, e)])
        elif c == 2: i = s.index(False); a, b, e = t[i], t[(i + 1) % 3], t[(i + 2) % 3]; p, q = mid(a, b), mid(a, e); out += [[p, b, e], [p, e, q]]
    return np.array(v), np.array(out), [np.array(q) for q in data]
def rims(f):             # the open borders of a surface, each as an ordered loop
    seen = {}
    for t in f:
        for k in range(3): seen[(t[k], t[(k + 1) % 3])] = 1
    nxt = {a: b for a, b in seen if (b, a) not in seen}; loops = []
    while nxt:
        a = next(iter(nxt)); L = []
        while a in nxt: L.append(a); a = nxt.pop(a)
        loops.append(L)
    return sorted(loops, key=len, reverse=True)
def noise(p, s):         # smooth value noise
    p = np.asarray(p, float) + 100; i = np.floor(p).astype(np.int64); u = p - i; u = u * u * (3 - 2 * u); r = 0
    for c in np.ndindex(*(2,) * p.shape[-1]):
        c = np.array(c); h = ((i + c) * np.array([374761393, 668265263, 2147483647 // 7])[:p.shape[-1]]).sum(-1) + s * 7919; h = (h ^ (h >> 13)) * 1103515245 & 0x7fffffff; h = (h ^ (h >> 16)) & 0xffff; r = r + (h / 65535.) * np.prod(np.where(c == 1, u, 1 - u), -1)
    return r * 2 - 1


# ---- sources -----------------------------------------------------------------------------------
Z = np.load(os.path.join(SRC, 'body', 'skin_standard.npz'), allow_pickle=True)
JN = [str(x) for x in Z['rig_joint_names']]; TO = lambda p: np.stack([p[..., 0], p[..., 2], p[..., 1]], -1) * 100
BV = TO(np.asarray(Z['bind_vertices'], float)); BF = np.asarray(Z['faces']).astype(int)[:, ::-1]; JP = TO(np.asarray(Z['bind_rig_transform'], float)[:, :3, 3])
z = BV[:, 2]; k = (np.abs(z - 112) < 3) & (np.abs(BV[:, 0]) < 16); shift = np.array([0, .8 - (BV[k, 1].max() + BV[k, 1].min()) / 2, SOLE - BV[:, 2].min()]); BV += shift; JP += shift
J = {n: JP[i] for i, n in enumerate(JN)}
for a in list(J):        # the body is measured as symmetrical
    if a.startswith('Left'): b = 'Right' + a[4:]; m = (J[a] + J[b] * [-1, 1, 1]) / 2; J[a] = m; J[b] = m * [-1, 1, 1]
for a in ('Hips', 'Spine1', 'Spine2', 'Chest', 'Neck1', 'Neck2', 'Head', 'HeadEnd'): J[a] = J[a] * [0, 1, 1]
BW = np.zeros((len(BV), len(JN))); np.add.at(BW, (np.arange(len(BV))[:, None], np.asarray(Z['lbs_indices']).astype(int)), np.asarray(Z['lbs_weights'], float)); BW /= BW.sum(1, keepdims=True)

G = json.load(open(os.path.join(SRC, 'hands', 'Hand_Nails_R.gltf'), encoding='utf-8')); BUF = [base64.b64decode(b['uri'].split(',')[1]) for b in G['buffers']]
def acc(i):
    a = G['accessors'][i]; bv = G['bufferViews'][a['bufferView']]; n = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}[a['type']]; t = {5121: 'u1', 5123: '<u2', 5125: '<u4', 5126: '<f4'}[a['componentType']]; o = bv.get('byteOffset', 0) + a.get('byteOffset', 0); st = bv.get('byteStride') or n * np.dtype(t).itemsize; raw = np.frombuffer(BUF[bv['buffer']], 'u1'); r = np.stack([np.frombuffer(raw[o + k * st:o + k * st + n * np.dtype(t).itemsize].tobytes(), t) for k in range(a['count'])]); return r.astype(float) / (255 if a.get('normalized') and t == 'u1' else 65535 if a.get('normalized') and t == '<u2' else 1)
pr = G['meshes'][0]['primitives'][0]; at = pr['attributes']; skin = G['skins'][0]; HN = [G['nodes'][j]['name'] for j in skin['joints']]; IB = np.linalg.inv(acc(skin['inverseBindMatrices']).reshape(-1, 4, 4).transpose(0, 2, 1))
GRIP = lambda p: np.stack([-p[..., 2], p[..., 0], p[..., 1]], -1)   # fingers along +X, back of the hand +Y, thumb side +Z
WRIST = np.array([-6.3, 1.4, .58]); hj = {n[:-2]: GRIP(IB[i][:3, 3]) * 100 * HAND for i, n in enumerate(HN)}; off = WRIST - hj['Wrist']; hj = {k: v + off for k, v in hj.items()}; hx = {n[:-2]: -unit(GRIP(IB[i][:3, 2])) for i, n in enumerate(HN)}   # bending axis of each joint
hv = GRIP(acc(at['POSITION'])) * 100 * HAND + off; hf = acc(pr['indices']).astype(int).reshape(-1, 3)[:, ::-1]; huv = acc(at['TEXCOORD_0']); HWT = np.zeros((len(hv), len(HN))); np.add.at(HWT, (np.arange(len(hv))[:, None], acc(at['JOINTS_0']).astype(int)), acc(at['WEIGHTS_0'])); HWT /= HWT.sum(1, keepdims=True)

# ---- skeleton ----------------------------------------------------------------------------------
bones, parent, GP, idx = [], [], [], {}
def bone(n, p, pos, R=None): idx[n] = len(bones); bones.append(n); parent.append(-1 if p is None else idx[p]); GP.append(np.r_[pos, matq(np.eye(3) if R is None else R)]); return idx[n]
P = lambda n: GP[idx[n]][:3]
UP, FW = np.array([0, 0, 1.]), np.array([0, 1., 0])
bone('root', None, np.zeros(3)); bone('pelvis', 'root', J['Hips'], frame(UP, FW))
c0, c1 = J['Chest'], J['Neck1']; sp = [J['Spine1'], J['Spine2'], c0, c0 + (c1 - c0) * .34, c0 + (c1 - c0) * .70]
for i, p in enumerate(sp): bone(f'spine_0{i + 1}', 'pelvis' if not i else f'spine_0{i}', p, frame((sp + [c1])[i + 1] - p, FW))
bone('neck_01', 'spine_05', J['Neck1'], frame(J['Neck2'] - J['Neck1'], FW)); bone('neck_02', 'neck_01', J['Neck2'], frame(J['Head'] - J['Neck2'], FW)); bone('head', 'neck_02', J['Head'], frame(UP, FW))
DIG = {'index': 'Index', 'middle': 'Middle', 'ring': 'Ring', 'pinky': 'Little', 'thumb': 'Thumb'}; SEG = {d: ['Proximal', 'Intermediate', 'Distal'] if d != 'thumb' else ['Metacarpal', 'Proximal', 'Distal'] for d in DIG}
handfit, axes, names = {}, {}, []
for s, side, S in (('l', 'Left', 1.), ('r', 'Right', -1.)):
    A, E, W = J[side + 'Arm'], J[side + 'ForeArm'], J[side + 'Hand']; hinge = unit(np.cross(E - A, W - E))
    bone('clavicle_' + s, 'spine_05', J[side + 'Shoulder'], frame(A - J[side + 'Shoulder'], UP)); bone('upperarm_' + s, 'clavicle_' + s, A, frame(E - A, hinge)); bone('lowerarm_' + s, 'upperarm_' + s, E, frame(W - E, hinge))
    for k, u in ((1, .34), (2, .67)): bone(f'upperarm_twist_0{k}_{s}', 'upperarm_' + s, A + (E - A) * u, frame(E - A, hinge)); bone(f'lowerarm_twist_0{3 - k}_{s}', 'lowerarm_' + s, E + (W - E) * u, frame(W - E, hinge))
    # the hand is laid on the body's own hand: wrist and forearm first, then the knuckles
    M = np.array([1, -S, 1.]); far = WRIST + np.array([-np.linalg.norm(W - E), 0, 0]); a, b, w = [WRIST * M, far * M], [W, E], [60., 26.]
    for d, D in DIG.items():
        for u, g in enumerate(SEG[d]): a.append(hj[f'{D}_{g}'] * M); b.append(J[f'{side}Hand{"Pinky" if D == "Little" else D}{u + 1 if D == "Thumb" else u + 2}']); w.append(1.)
    R, t = kabsch(np.array(a), np.array(b), np.array(w)); t = W - R @ (WRIST * M); handfit[s] = (R, t); print(s, 'hand on the body: the forearm end is off by', np.linalg.norm(np.array(a)[1] @ R.T + t - E).round(2), 'cm')
    at_ = lambda n: R @ (hj[n] * M) + t; turn = lambda n: R @ (hx[n] * M) * -S     # an axis of rotation changes sign in a mirror
    bone('hand_' + s, 'lowerarm_' + s, W, frame(at_('Middle_Proximal') - W, turn('Middle_Proximal'))); axes[s] = {}
    for d, D in DIG.items():
        p = 'hand_' + s; js = [f'{D}_{g}' for g in SEG[d]] + [D + '_Tip']
        if d != 'thumb': p = f'{d}_metacarpal_{s}'; bone(p, 'hand_' + s, at_(D + '_Metacarpal'), frame(at_(js[0]) - at_(D + '_Metacarpal'), turn(js[0])))
        for u in range(3): n = f'{d}_0{u + 1}_{s}'; bone(n, p, at_(js[u]), frame(at_(js[u + 1]) - at_(js[u]), turn(js[u]))); p = n
        axes[s][d] = [(unit(hx[j if d != 'thumb' or k else js[1]]) * M * -S).round(5).tolist() for k, j in enumerate(js[:3])]
for s, side, S in (('l', 'Left', 1.), ('r', 'Right', -1.)):
    H, K, F, B, E = (J[side + n] for n in ('Leg', 'Shin', 'Foot', 'ToeBase', 'ToeEnd')); kn = unit(np.cross(K - H, F - K))
    bone('thigh_' + s, 'pelvis', H, frame(K - H, kn)); bone('calf_' + s, 'thigh_' + s, K, frame(F - K, kn)); bone('foot_' + s, 'calf_' + s, F, frame(B - F, kn)); bone('ball_' + s, 'foot_' + s, B, frame(E - B, kn))
    for k, u in ((1, .34), (2, .67)): bone(f'thigh_twist_0{k}_{s}', 'thigh_' + s, H + (K - H) * u, frame(K - H, kn)); bone(f'calf_twist_0{k}_{s}', 'calf_' + s, K + (F - K) * u, frame(F - K, kn))
MAIN = len(bones)
half = {}
for s in 'rl':
    for d in DIG:
        for u in (1, 2, 3): n = f'{d}_0{u}_{s}'; k = idx[n]; half[n] = bone(f'{d}_0{u}_half_{s}', bones[parent[k]], GP[k][:3], qmat(GP[k][3:]))
FORE, UPPER = float(np.linalg.norm(P('lowerarm_r') - P('hand_r'))), float(np.linalg.norm(P('lowerarm_r') - P('upperarm_r')))
ringS = [.5, 4., 9., 14., 18.5, 22., 25., 28., 31., 35., 40., 46., 53.]; ring = {}
for s in 'rl':
    R, t = handfit[s]; W, E = P('hand_' + s), P('lowerarm_' + s); F = frame(W - E, R @ UP); ring[s] = (W, F, [bone(f'sleeve_{k:02d}_{s}', 'root', W - F[:, 0] * a, F) for k, a in enumerate(ringS)])

# ---- writing meshes ----------------------------------------------------------------------------
meshes, blob = [], bytearray()
def put(a):
    while len(blob) % 4: blob.append(0)
    o = len(blob); blob.extend(a.tobytes()); return [o, int(a.size)]
def add(name, mat, v, f, uv, W, tag, n=None):  # uv per corner; W: weights over all bones, per point
    key = groups(v, 1e-3); vn = normals(v, f, key) if n is None else n; d = v[f]; flat = np.linalg.norm(np.cross(d[:, 1] - d[:, 0], d[:, 2] - d[:, 0]), axis=1) < 1e-7; f, uv = f[~flat], uv[~flat]; c = f.reshape(-1); q = np.c_[c, np.round(uv.reshape(-1, 2) * 4096)]; _, ix, inv = np.unique(q, axis=0, return_index=True, return_inverse=True); src = c[ix]; F = inv.reshape(-1, 3); w = W[src]; I = np.argsort(-w, 1)[:, :4]; w = np.take_along_axis(w, I, 1); w /= w.sum(1, keepdims=True); I[w < 1e-6] = 0
    meshes.append(dict(name=name, material=mat, tag=tag, verts=len(src), tris=len(F), pos=put(v[src].astype('<f4')), nrm=put(vn[src].astype('<f4')), uv=put(uv.reshape(-1, 2)[ix].astype('<f4')), idx=put(F.astype('<u4')), bi=put(I.astype('<u2')), bw=put(w.astype('<f4')), pid=put(key[src].astype('<u4')))); print(f'{name:12s} {len(src):6d} points {len(F):6d} triangles')
def outward(v, f): d = v[f]; return f if (d[:, 0] * np.cross(d[:, 1], d[:, 2])).sum() > 0 else f[:, ::-1]


# ---- hands -------------------------------------------------------------------------------------
def loop_subdivide(v, f, W, uv):     # one step of Loop subdivision; uv per corner stays linear
    e, inv = np.unique(np.sort(np.r_[f[:, [0, 1]], f[:, [1, 2]], f[:, [2, 0]]], 1), axis=0, return_inverse=True); inv = inv.ravel(); n = len(f); opp = np.r_[f[:, 2], f[:, 0], f[:, 1]]; cnt = np.bincount(inv, minlength=len(e)); X = np.c_[v, W]; so = np.zeros((len(e), X.shape[1])); np.add.at(so, inv, X[opp]); ends = X[e[:, 0]] + X[e[:, 1]]; mid = np.where((cnt == 2)[:, None], ends * .375 + so * .125, ends * .5)
    val = np.zeros(len(v)); nb = np.zeros_like(X); np.add.at(val, e.ravel(), 1); np.add.at(nb, e[:, 0], X[e[:, 1]]); np.add.at(nb, e[:, 1], X[e[:, 0]]); b = np.where(val == 3, 3 / 16, 3 / (8 * np.maximum(val, 1)))[:, None]; Y = X * (1 - val[:, None] * b) + nb * b; be = e[cnt == 1]; border = np.zeros(len(v), bool); border[be.ravel()] = True; bs = np.zeros_like(X); np.add.at(bs, be[:, 0], X[be[:, 1]]); np.add.at(bs, be[:, 1], X[be[:, 0]]); Y[border] = X[border] * .75 + bs[border] * .125
    m = len(v) + inv.reshape(3, n).T; F = np.concatenate([np.stack([f[:, 0], m[:, 0], m[:, 2]], 1), np.stack([m[:, 0], f[:, 1], m[:, 1]], 1), np.stack([m[:, 2], m[:, 1], f[:, 2]], 1), m]); a, b_, c = uv[:, 0], uv[:, 1], uv[:, 2]; ab, bc, ca = (a + b_) / 2, (b_ + c) / 2, (c + a) / 2; U = np.concatenate([np.stack(x, 1) for x in ((a, ab, ca), (ab, b_, bc), (ca, bc, c), (ab, bc, ca))]); X = np.r_[Y, mid]; return X[:, :3], F, X[:, 3:], U
key = groups(hv, 1e-3); first = np.unique(key, return_index=True)[1]; uvc = huv[hf]; v, f, W = hv[first], key[hf], HWT[first]; ok = (f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 2] != f[:, 0]); f, uvc = f[ok], uvc[ok]; f = f if (lambda d: (d[:, 0] * np.cross(d[:, 1], d[:, 2])).sum())(v[f]) > 0 else f[:, ::-1]
if not np.array_equal(f, key[hf][ok]): uvc = uvc[:, ::-1]
d = v[f]; fn = unit(np.cross(d[:, 1] - d[:, 0], d[:, 2] - d[:, 0])); cap = (fn[:, 0] < -.85) & (d[:, :, 0].max(1) < v[:, 0].min() + 1.0); print('cut wrist: flat cap of', int(cap.sum()), 'triangles taken off'); f, uvc = f[~cap], uvc[~cap]; f, v, W = compact(f, v, W); v, f, W, uvc = loop_subdivide(v, f, W, uvc)
# the forearm goes on inside the sleeve
rim = [L for L in rims(f) if v[L, 0].mean() < -5][0]; cu = {}
for t, u in zip(f, uvc):
    for a in range(3): cu.setdefault(t[a], u[a])
c = v[rim].mean(0); last = list(rim); base = np.array([v[i] for i in rim])
for k, x in enumerate((-9., -11., -13.5, -16.)):
    n0 = len(v); r = base - c; r[:, 0] = 0; s_ = 1 + .05 * k; v = np.r_[v, np.c_[np.full(len(rim), x) + (base[:, 0] - c[0]) * max(0, 1 - .4 * k), c[1:] + r[:, 1:] * s_]]; W = np.r_[W, W[rim]]; now = list(range(n0, n0 + len(rim))); m = len(rim); F2, U2 = [], []
    for i in range(m): a, b = last[i], last[(i + 1) % m]; p, q = now[i], now[(i + 1) % m]; F2 += [[b, a, p], [b, p, q]]; g = cu[rim[i]]; U2 += [[g, g, g]] * 2
    f = np.r_[f, F2]; uvc = np.r_[uvc, U2]; last = now
f = outward(v, f); vol = (lambda d: (d[:, 0] * np.cross(d[:, 1], d[:, 2])).sum() / 6)(v[f]); print('hand volume', round(vol), 'cm3, length from wrist', round(v[:, 0].max() - WRIST[0], 1), 'cm')
hand_v, hand_f, hand_uv = v, f, uvc; ALL = lambda n: np.zeros((n, len(bones)))
wrist_skin = v[(v[:, 0] > -10) & (v[:, 0] < -6.6)] - WRIST; WCEN = (wrist_skin.min(0) + wrist_skin.max(0)) / 2; print('wrist', (wrist_skin.max(0) - wrist_skin.min(0))[1:].round(1), 'cm, centre', WCEN[1:].round(2))
NB = 700
def hand_weights(s):
    O = np.zeros((len(W), NB)); H = {n[:-2]: W[:, i] for i, n in enumerate(HN)}; O[:, idx['hand_' + s]] += H['Wrist'] + H['Palm']
    for d, D in DIG.items():
        ch = [idx['hand_' + s] if d == 'thumb' else idx[f'{d}_metacarpal_{s}']] + [idx[f'{d}_0{u}_{s}'] for u in (1, 2, 3)]; g = [H[f'{D}_{x}'].copy() for x in SEG[d]]; g[2] = g[2] + H[D + '_Tip']; base_ = np.zeros(len(W)) if d == 'thumb' else H[D + '_Metacarpal'].copy()
        lead = np.maximum(0, base_ + O[:, idx['hand_' + s]]) if d == 'thumb' else base_; c_ = [lead] + g
        for u in (3, 2, 1): # where two bones share a point, a half-way bone carries it: the joint bends round instead of pinching
            m = np.minimum(c_[u], c_[u - 1]) if u > 1 else np.minimum(c_[1], c_[0]); c_[u] = c_[u] - m; c_[u - 1] = c_[u - 1] - m; O[:, half[f'{d}_0{u}_{s}']] += 2 * m
        if d == 'thumb': O[:, idx['hand_' + s]] = c_[0]
        else: O[:, ch[0]] += c_[0]
        for u in (1, 2, 3): O[:, ch[u]] += c_[u]
    fore = (1 - sm(-9.2, -4.6, v[:, 0]))[:, None]; O = O / O.sum(1, keepdims=True) * (1 - fore); O[:, idx['lowerarm_twist_01_' + s]] += fore[:, 0]; return O
for s, S in (('r', 1.), ('l', -1.)):
    R, t = handfit[s]; V = (hand_v * [1, S, 1]) @ R.T + t; F = hand_f if S > 0 else hand_f[:, ::-1]; U = hand_uv if S > 0 else hand_uv[:, ::-1]
    if not np.array_equal(outward(V - V.mean(0), F), F): F, U = F[:, ::-1], U[:, ::-1]
    add('hand_' + s, 'hand', V, F, U, hand_weights(s), 'hand_' + s)


# ---- sleeves: cloth round a straight arm, folds at the elbow and above the cuff --------------------
def tube(rows, cols, point, uv, close=True):
    a = np.arange(cols + 1) / cols * 2 * np.pi; V = np.concatenate([point(i, a[:-1]) for i in range(rows)]); F, U = [], []
    for i in range(rows - 1):
        for j in range(cols): p, q = i * cols + j, i * cols + (j + 1) % cols; F += [[p, q, q + cols], [p, q + cols, p + cols]]; x = lambda i_, j_: uv(i_, j_ / cols); U += [[x(i, j), x(i, j + 1), x(i + 1, j + 1)], [x(i, j), x(i + 1, j + 1), x(i + 1, j)]]
    return V, np.array(F), np.array(U, float)
smax = min(53., FORE + UPPER - 2.6); COLS = 88; outer = np.r_[np.linspace(.45, 5, 16), np.linspace(5, smax, 150)[1:]]
def sleeve_radius(s, a, S):
    s = np.full(np.shape(a), float(s))
    r = 4.25 + .75 * sm(3, 24, s) + .25 * sm(24, 34, s) + .15 * sm(40, 52, s); r += .10 * np.cos(2 * a) * sm(5, 12, s)   # a sleeve is a little wider than deep
    band = 1 - sm(4.2, 4.5, s); r += .13 * band - .05 * np.exp(-((s - 1.1) / .10) ** 2) - .05 * np.exp(-((s - 3.7) / .10) ** 2)                      # the cuff and its two seams
    w = noise(np.stack([np.cos(a) * 1.3, np.sin(a) * 1.3, s * .16], -1), 3); el = np.exp(-((s - FORE) / 7.5) ** 2); cu_ = np.exp(-((s - 8.5) / 4.2) ** 2); hi = np.exp(-((s - 47) / 6) ** 2)
    ph = s * .95 + 1.5 * np.cos(a - .7 * S) + 2.6 * w; ridge = (.5 + .5 * np.sin(ph)) ** 1.6; ph2 = s * 1.35 - 1.1 * np.sin(a) + 3.2 * w + 1.; ridge2 = (.5 + .5 * np.sin(ph2)) ** 1.8
    r += (.34 * el * (.55 + .45 * np.cos(a)) + .10 + .16 * hi) * ridge * (1 - band) + .30 * cu_ * ridge2 * (.65 + .35 * noise(np.stack([np.cos(a), np.sin(a)], -1), 9)) * (1 - band); r += .16 * noise(np.stack([np.cos(a) * 2.6, np.sin(a) * 2.6, s * .42], -1), 5) * sm(4, 8, s); return r
rings = np.array(ringS)
def ring_weights(sl, ids, S0):
    O = np.zeros((len(sl), NB)); rs = np.array(S0)
    for i, a in enumerate(np.clip(sl, rs[0], rs[-1])):
        k = min(len(rs) - 2, max(0, int(np.searchsorted(rs, a) - 1))); u = (a - rs[k]) / (rs[k + 1] - rs[k]); c_ = k if u < .5 else k + 1; h = u if u < .5 else u - 1
        for j, x in ((c_ - 1, .5 * (.5 - h) ** 2), (c_, .75 - h * h), (c_ + 1, .5 * (.5 + h) ** 2)): O[i, ids[min(len(rs) - 1, max(0, j))]] += x
    return O
for s, S in (('r', 1.), ('l', -1.)):
    W0, F0, rb = ring[s]; M = np.array([1, S, 1.]); cen = WCEN * M   # the flesh of the wrist is not centred on its bone
    prof = [(a, 0.) for a in outer[::-1]] + [(.30, .10), (.22, .24), (.30, .38), (.6, .46), (2., .5), (4., .5), (7., .5), (11., .5)]; SL = np.array([p[0] for p in prof])
    def point(i, a, S=S, cen=cen): sl, dp = prof[i]; r = sleeve_radius(max(sl, .45), a * S, S) if dp == 0 else sleeve_radius(.8, a * S, S) + .25 * sm(4, 11, sl) - dp; of = 1 - sm(8, 24, sl); return np.stack([np.full(len(a), -sl), r * np.cos(a) + cen[1] * of, r * np.sin(a) + cen[2] * of], 1)
    L, F, U = tube(len(prof), COLS, point, lambda i, x: ((i if prof[i][1] else 0) * .01 + x * 30, prof[i][0]))
    # clearance between skin and cloth where the hand leaves the sleeve
    V = L @ F0.T + W0; F = outward(L - L.mean(0), F); U = U if np.array_equal(F[0], outward(L - L.mean(0), F)[0]) else U[:, ::-1]; add('sleeve_' + s, 'cloth', V, F, U, ring_weights(np.repeat(SL, COLS), rb, ringS), 'sleeve_' + s)


# ---- body parts the clothes are cut from -------------------------------------------------------------
def to_bones(W, z):       # the source body's joints -> this skeleton
    O = np.zeros((len(W), NB)); C = dict(zip(JN, W.T)); put_ = lambda n, w: O.__setitem__((slice(None), idx[n]), O[:, idx[n]] + w)
    put_('pelvis', C['Hips']); put_('spine_01', C['Spine1']); put_('spine_02', C['Spine2']); zz = [P(f'spine_0{k}')[2] for k in (3, 4, 5)]; a = sm(zz[0] + 1, zz[1] + 3, z); b = sm(zz[1] + 1, zz[2] + 3, z); put_('spine_03', C['Chest'] * (1 - a)); put_('spine_04', C['Chest'] * a * (1 - b)); put_('spine_05', C['Chest'] * a * b); put_('neck_01', C['Neck1']); put_('neck_02', C['Neck2'])
    put_('head', sum(C[n] for n in ('Head', 'HeadEnd', 'Jaw', 'LeftEye', 'RightEye')))
    for s, side in (('l', 'Left'), ('r', 'Right')):
        put_('clavicle_' + s, C[side + 'Shoulder']); put_('upperarm_' + s, C[side + 'Arm']); put_('lowerarm_' + s, C[side + 'ForeArm']); put_('hand_' + s, sum(C[n] for n in JN if n.startswith(side + 'Hand'))); put_('thigh_' + s, C[side + 'Leg']); put_('calf_' + s, C[side + 'Shin']); put_('foot_' + s, C[side + 'Foot']); put_('ball_' + s, C[side + 'ToeBase'] + C[side + 'ToeEnd'])
    return O / O.sum(1, keepdims=True)
sub = lambda *n: BW[:, [JN.index(x) for x in n]].sum(1)
BN = normals(BV, BF); arms = sum(BW[:, i] for i, n in enumerate(JN) if n.startswith(('LeftForeArm', 'RightForeArm', 'LeftHand', 'RightHand'))); headw = sub('Head', 'HeadEnd', 'Jaw', 'LeftEye', 'RightEye')
if (BN * (BV - [0, BV[:, 1].mean(), BV[:, 2].mean()])).sum() < 0: BF = BF[:, ::-1]; BN = -BN
BO = to_bones(BW, BV[:, 2])

# ---- jacket: the body's own outline, eased and smoothed, with a stand-up collar -----------------------
HEM, NECK = 92.5, 149.5
keepf = (arms[BF].max(1) < .5) & (headw[BF].max(1) < .5) & (BV[BF][:, :, 2].min(1) > HEM - 9) & (BV[BF][:, :, 2].max(1) < 162); f, v, n, w = compact(BF[keepf], BV, BN, BO)
v = smooth(v, f, 24, .6); n = smooth(normals(v, f), f, 10); n = unit(n); ease = 2.0 + 1.0 * (1 - sm(96, 112, v[:, 2])) + .4 * sm(0, 10, v[:, 1]) * sm(118, 130, v[:, 2]) - 1.0 * sm(145, 150, v[:, 2]); v = v + n * ease[:, None]; v = smooth(v, f, 6, .5)
# folds: soft diagonal drags from the shoulders and a little slack above the hem
fold = .22 * (noise(np.c_[v[:, 0] * .16 + v[:, 2] * .05, v[:, 1] * .12, v[:, 2] * .11], 21)) + .16 * noise(np.c_[v[:, 0] * .3, v[:, 1] * .3, v[:, 2] * .42], 22) * (1 - sm(98, 112, v[:, 2])); v = v + normals(v, f) * fold[:, None]; w = smooth(w, f, 6, .5)
low = (1 - sm(97, 109, v[:, 2]))[:, None]; w = w * (1 - low) + smooth(w, f, 80, .5) * low     # the skirt of the jacket follows the legs softly, without sharp folds
v, f, (w,) = cut(v, f, [w], v[:, 2] - HEM); slope = lambda p: NECK + p[:, 1] * -.32 + .02 * np.abs(p[:, 0]) - p[:, 2]; v, f, (w,) = cut(v, f, [w], slope(v)); f, v, w = compact(f, v, w)
ARMW = lambda w: sum(w[:, i] for n_, i in idx.items() if n_.startswith(('upperarm', 'lowerarm', 'hand_')))
def along(v): return np.where(v[:, 0] < 0, (v - P('upperarm_r')) @ unit(P('lowerarm_r') - P('upperarm_r')), (v - P('upperarm_l')) @ unit(P('lowerarm_l') - P('upperarm_l')))
al, aw = along(v), ARMW(w); v, f, (w, al, aw) = cut(v, f, [w, al, aw], 8.6 - al * sm(.12, .45, aw)); f, v, w, al, aw = compact(f, v, w, al, aw)
def cap_close(v, al):     # the shoulder closes onto the sleeve
    out = v.copy()
    for s, S in (('r', -1.), ('l', 1.)):
        sh, ax = P('upperarm_' + s), unit(P('lowerarm_' + s) - P('upperarm_' + s)); k = (v[:, 0] * S > 12) & (al > -4) & (aw > .12); a = al[k]; r = v[k] - sh - a[:, None] * ax; q = r[a > 5]; mid = (q.max(0) + q.min(0)) / 2; g = sm(-3, 6, a) * sm(.12, .5, aw[k]); r = r - mid * g[:, None]; l = np.linalg.norm(r, axis=1); tgt = 5.62 + .12 * np.clip(8.6 - a, 0, 9); out[k] = sh + a[:, None] * ax + r / l[:, None] * (l + (tgt - l) * g)[:, None]
    return out
v = cap_close(v, al)
planar = lambda v, f: np.stack([np.arctan2(v[f][:, :, 0], v[f][:, :, 1] - 1) * 15, v[f][:, :, 2]], -1)
def hem(v, f, w, loop, inn, up, steps=3):          # turns a border inwards, so cloth has a thickness
    n = normals(v, f)[loop] * [1, 1, 0]
    for _ in range(12): n = unit((np.roll(n, 1, 0) + n * 2 + np.roll(n, -1, 0)) * [1, 1, 0])
    c = v[loop]; b = c - n * inn; rows = [loop]; V, Wt = [v], [w]; n0 = len(v)
    def over(p):     # the inside moves with the cloth it lies behind, or the two would cross when the cloth bends
        O = np.zeros((len(p), w.shape[1]))
        for i, q in enumerate(p): d = ((v - q) ** 2).sum(1); k = np.argsort(d)[:4]; x = 1 / (d[k] + .02); x /= x.sum(); O[i] = (w[k] * x[:, None]).sum(0)
        return O
    for k in range(steps): u = (k + 1) / steps; at = c + np.array(up) * u; V.append(at - n * inn * min(1, u * 1.6)); Wt.append(over(at)); rows.append(list(range(n0, n0 + len(loop)))); n0 += len(loop)
    F = []
    for a, b_ in zip(rows, rows[1:]):
        for i in range(len(loop)): j = (i + 1) % len(loop); F += [[a[j], a[i], b_[i]], [a[j], b_[i], b_[j]]]
    return np.concatenate(V), np.r_[f, F], np.concatenate(Wt)
def lining(v, f, w, loop, thick, up):     # a second layer behind the lowest band of the cloth. It is a copy, so both bend alike and never cross
    n = unit(smooth(normals(v, f), f, 6)); band = f[v[f][:, :, 2].min(1) < v[loop, 2].mean() + up]; ids = np.unique(np.r_[band.ravel(), loop]); new = np.full(len(v), -1); new[ids] = len(v) + np.arange(len(ids)); F = []
    for i in range(len(loop)): a, b = loop[i], loop[(i + 1) % len(loop)]; F += [[b, a, new[a]], [b, new[a], new[b]]]
    return np.r_[v, v[ids] - n[ids] * thick], np.r_[f, new[band][:, ::-1], F], np.r_[w, w[ids]]
jf, jv, jw = compact(f, v, w); loops = rims(jf); loops = [l for l in loops if len(l) > 20]; print('jacket borders', [(len(l), jv[l].mean(0).round(0).tolist()) for l in loops]); L0 = min(loops, key=lambda l: jv[l, 2].mean()); Ln = max(loops, key=lambda l: jv[l, 2].mean()); np0 = len(jf)
jv, jf, jw = lining(jv, jf, jw, L0, .4, 1.2); al2, aw2 = along(jv), ARMW(jw); shp = (al2[jf].mean(1) > -1.5) & (aw2[jf].mean(1) > .3)
f, v, w = compact(jf[~shp], jv, jw); add('jacket', 'cloth', v, f, planar(v, f), w, 'torso')
for s, S in (('r', -1.), ('l', 1.)):
    f, v, w = compact(jf[shp & (jv[jf][:, :, 0].mean(1) * S > 0)], jv, jw); add('shoulder_' + s, 'cloth', v, f, planar(v, f), w, 'shoulder_' + s)
c = jv[Ln]; cm = c.mean(0); a = np.unwrap(np.arctan2(c[:, 1] - cm[1], c[:, 0] - cm[0])); o = np.argsort(np.mod(a, 2 * np.pi)); tt = np.linspace(0, 2 * np.pi, 72, endpoint=False); per = np.mod(a, 2 * np.pi)[o]; rr = lambda q: np.interp(tt, np.r_[per[-1] - 2 * np.pi, per, per[0] + 2 * np.pi], np.r_[q[o][-1], q[o], q[o][0]]); rad = rr(np.hypot(c[:, 0] - cm[0], c[:, 1] - cm[1])); zz = rr(c[:, 2]); rad = np.convolve(np.r_[rad[-6:], rad, rad[:6]], np.ones(7) / 7, 'same')[6:-6]; zz = np.convolve(np.r_[zz[-6:], zz, zz[:6]], np.ones(7) / 7, 'same')[6:-6]
prof = [(.15, -1.0), (.30, 0.), (.12, .9), (-.12, 1.9), (-.30, 2.9), (-.40, 3.3), (-.62, 3.42), (-.84, 3.3), (-.95, 2.6), (-.8, 1.2), (-.7, 0.)]; V = np.array([[cm[0] + np.cos(t) * (rad[i] + dr), cm[1] + np.sin(t) * (rad[i] + dr), zz[i] + dz * (1 - .22 * sm(.2, 1, np.sin(t)))] for dr, dz in prof for i, t in enumerate(tt)]); F = []
for i in range(len(prof) - 1):
    for j in range(72): p, q = i * 72 + j, i * 72 + (j + 1) % 72; F += [[p, q, q + 72], [p, q + 72, p + 72]]
F = np.array(F); O = np.zeros((len(V), NB)); O[:, idx['spine_05']] = .8; O[:, idx['neck_01']] = .2; add('collar', 'cloth', V, F, planar(V, F), O, 'torso')
tj = np.r_[jv[jf[~shp]].reshape(-1, 3)]; torso = []
for z0 in np.arange(98, 148.1, 2.):
    k = np.abs(tj[:, 2] - z0) < 1.6; torso.append([float(z0), float(np.abs(tj[k, 0]).max()), float(tj[k, 1].max()), float(tj[k, 1].min())])

# ---- trousers ----------------------------------------------------------------------------------------
legS = [1., 7., 14., 21., 27., 32., 35.5, 38.8, 42.2, 45.6, 49., 52.5, 57.5, 64., 71., 78.]; ANK, LOW, WAIST = 10.8, 19., 104.
keepf = (arms[BF].max(1) < .1) & (BV[BF][:, :, 2].max(1) < WAIST + 6) & (BV[BF][:, :, 2].min(1) > 4); f, v, n, w = compact(BF[keepf], BV, BN, BO); v0 = v.copy(); v = smooth(v, f, 26, .6); n = unit(smooth(normals(v, f), f, 14)); zc = v[:, 2]
ease = 1.0 + 1.0 * (1 - sm(40, 62, zc)) * sm(24, 34, zc) + 2.2 * (1 - sm(20, 40, zc)) + .5 * sm(62, 80, zc) - .75 * sm(90, 98, zc); inner = sm(60, 78, zc) * (1 - sm(6, 12, np.abs(v[:, 0]))); ease = ease * (1 - .8 * inner); v = v + n * ease[:, None]; v = smooth(v, f, 5, .5)
crotch = v0[(np.abs(v0[:, 0]) < .6) & (zc > 60)][:, 2].min(); legsd = np.sign(v0[:, 0]); print('crotch at', crotch.round(1)); lowz = 1 - sm(crotch - 1, crotch + 5, v[:, 2]); v[:, 0] = np.where(np.abs(v[:, 0]) < 9, legsd * np.maximum(legsd * v[:, 0], 1.15 * lowz), v[:, 0])
def leg_path(s, a):
    H, K, F = P('thigh_' + s), P('calf_' + s), P('foot_' + s); L2, L1 = np.linalg.norm(K - F), np.linalg.norm(H - K); dS, dT = (F - K) / L2, (K - H) / L1
    if abs(a - L2) < .35: return K, unit(dS + dT)
    return (F - dS * a, dS) if a < L2 else (K - dT * (a - L2), dT)
def leg_s(s, v): H, K, F = P('thigh_' + s), P('calf_' + s), P('foot_' + s); L2, L1 = np.linalg.norm(K - F), np.linalg.norm(H - K); return np.where(v[:, 2] < K[2], (v[:, 2] - F[2]) / (K[2] - F[2]) * L2, L2 + (v[:, 2] - K[2]) / (H[2] - K[2]) * L1)
# folds: rings above the shoe, creases behind the knee, long soft drags on the thigh
for s, S in (('r', -1.), ('l', 1.)):
    k = v[:, 0] * S > 0; a = leg_s(s, v[k]); q = np.arctan2(v[k][:, 0] - P('calf_' + s)[0], v[k][:, 1] - P('calf_' + s)[1]); w_ = noise(np.c_[np.cos(q) * 1.4, np.sin(q) * 1.4, a * .09], 31); r1 = (.5 + .5 * np.sin(a * .8 + 1.3 * np.sin(q + 1) + 3 * w_)) ** 1.6; am = .55 * np.exp(-((a - 6) / 8) ** 2) + .30 * np.exp(-((a - 43) / 9) ** 2) * (.6 - .4 * np.cos(q)) + .10; fade = 1 - sm(74, 84, v[k][:, 2]); d_ = (am * r1 + .18 * w_) * fade * (1 - .8 * (np.abs(v[k][:, 0]) < 5) * sm(50, 64, v[k][:, 2])); nn = normals(v, f)[k]; v[k] += nn * d_[:, None]
v, f, (w,) = cut(v, f, [w], v[:, 2] - LOW); v, f, (w,) = cut(v, f, [w], WAIST - v[:, 2]); f, v, w = compact(f, v, w); legR, legInfo = {}, {}
for lp in [l for l in rims(f) if v[l, 2].mean() < LOW + 1]:       # below the shin the leg goes on as a plain tube, so it hangs over the shoe
    c = v[lp].copy(); S = np.sign(c[:, 0].mean()); s = 'r' if S < 0 else 'l'; cm = c.mean(0); per = np.r_[0, np.cumsum(np.linalg.norm(np.roll(c, -1, 0) - c, axis=1))[:-1]]; th = np.arctan2(c[:, 1] - cm[1], c[:, 0] - cm[0]); R0 = np.hypot(c[:, 0] - cm[0], c[:, 1] - cm[1]); H, K = P('foot_' + s), P('calf_' + s); lean = (H - K) / (H - K)[2]; rows, nr, last = [], 16, list(lp); m = len(lp); F = []
    for k in range(1, nr + 1):
        z_ = LOW + (ANK - LOW) * k / nr; t = k / nr; o = cm + lean * (z_ - LOW) * .75 + FW * 1.0 * sm(0, 1, t); fo = .42 * (.5 + .5 * np.sin(z_ * 1.55 + 1.4 * np.sin(th + 1) + 1.2 * np.sin(2 * th))) ** 1.5 * sm(0, .25, t) * (1 - sm(.86, .96, t)); R_ = (R0 * (1 - t) + (R0.mean() * .4 + R0 * .6) * t) + .35 * t + fo; n0 = len(v); v = np.r_[v, np.stack([o[0] + np.cos(th) * R_, o[1] + np.sin(th) * (R_ + .5 * t), np.full(m, z_)], 1)]; x = np.zeros((m, NB)); x[:, idx['calf_' + s]] = 1; w = np.r_[w, x]; now = list(range(n0, n0 + m))
        for i in range(m): j = (i + 1) % m; F += [[last[j], last[i], now[i]], [last[j], now[i], now[j]]]
        last = now
    f = np.r_[f, F]
for s, S in (('r', -1.), ('l', 1.)):
    rb, info = [], []
    for a in legS:
        o, d = leg_path(s, a); zf = unit(-(FW - d * d[1])); y = np.cross(zf, d); F = np.stack([d, y, zf], 1); l = (v - o) @ F; m = (np.abs(l[:, 0]) < (3.6 if a < 30 or a > 55 else 1.8)) & (v[:, 0] * S > (.4 if o[2] > 78 else 0)) & (np.hypot(l[:, 1], l[:, 2]) < 14); c = l[m][:, 1:]; lo, hi = c.min(0), c.max(0); info.append([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (hi[1] - lo[1]) / 2]); rb.append((o, F))
    info = np.array(info); info = np.stack([np.convolve(np.r_[c[0], c, c[-1]], [.25, .5, .25], 'valid') for c in info.T], 1); legR[s] = [bone(f'leg_{k:02d}_{s}', 'root', o + F[:, 1] * info[k, 0] + F[:, 2] * info[k, 1], F) for k, (o, F) in enumerate(rb)]; legInfo[s] = info.round(3).tolist(); half['hip_' + s] = bone(f'thigh_half_{s}', 'pelvis', P('thigh_' + s), qmat(GP[idx['thigh_' + s]][3:]))
for L_ in [l for l in rims(f) if v[l, 2].mean() < 12]: v, f, w = hem(v, f, w, L_, .5, [0, 0, 1.4])
out = np.zeros_like(w); ST = {s: leg_s(s, v) for s in 'rl'}
for s in 'rl':
    Lb = [i for n_, i in idx.items() if n_.endswith('_' + s) and n_.startswith(('thigh', 'calf', 'foot', 'ball')) and 'half' not in n_]; fr = w[:, Lb].sum(1); big = np.where(fr > .5, 2 * fr - 1, 0); mid = np.where(fr > .5, 2 * (1 - fr), 2 * fr); k = fr > 1e-4; out[k] += ring_weights(ST[s][k], legR[s], legS) * big[k, None]; out[:, half['hip_' + s]] += mid * k
rest = np.maximum(0, 1 - out.sum(1)); tw = w.copy()
for n_, i in idx.items():
    if n_.startswith(('thigh', 'calf', 'foot', 'ball', 'leg_')): tw[:, i] = 0
none = tw.sum(1) < 1e-6; tw[none, idx['pelvis']] = 1; out += tw / tw.sum(1, keepdims=True) * rest[:, None]; zone = sm(64, 74, v[:, 2]) * (1 - sm(97, 103, v[:, 2])); out = smooth(out, f, 28, .8, zone)
v[:, :2] = np.where((v[:, 2] > 94)[:, None], [0, .8] + (v[:, :2] - [0, .8]) * (1 - .05 * sm(94, 101, v[:, 2]))[:, None], v[:, :2]); add('trousers', 'trouser', v, f, planar(v, f), out, 'trousers')

# ---- shoes: a plain low boot, drawn round the foot -------------------------------------------------------
V, F, U, WT = [], [], [], []; nv = 0
for s, side, S in (('r', 'Right', -1.), ('l', 'Left', 1.)):
    k = (BW[:, [JN.index(side + n) for n in ('Foot', 'ToeBase', 'ToeEnd', 'Shin')]].sum(1) > .5) & (BV[:, 2] < 16); p = BV[k]; foot = p[p[:, 2] < SOLE + 8]; H0, B0 = P('foot_' + s), P('ball_' + s); fw = unit((B0 - H0) * [1, 1, 0]); rt = np.array([fw[1], -fw[0], 0]); u = (foot - H0) @ fw; q = (foot - H0) @ rt; h = foot[:, 2]; u0, u1 = u.min() - .9, u.max() + 1.5; ub = (B0 - H0) @ fw; n_u, n_a = 64, 44; g = (1 - np.cos(np.linspace(0, np.pi, n_u))) / 2; us = u0 + (u1 - u0) * g; prof = []
    for x in us:
        c_ = np.clip(x, u.min() + 1.2, u.max() - 1.2); m = np.abs(u - c_) < 1.4; lo, hi = q[m].min(), q[m].max(); prof.append([(lo + hi) / 2, (hi - lo) / 2 + .55, min(h[m].max() + .55, SOLE + 7.2)])
    prof = np.array(prof); prof = np.stack([np.convolve(np.r_[[c_[0]] * 4, c_, [c_[-1]] * 4], np.hanning(11)[1:-1] / np.hanning(11).sum(), 'valid') for c_ in prof.T], 1); e = np.minimum(1, np.minimum((us - u0) / 2.6, (u1 - us) / 4.2)); rnd = np.sqrt(np.clip(1 - (1 - e) ** 2, 0, 1)); prof[:, 1] *= np.maximum(.02, rnd); top = SOLE + 1.6 + (prof[:, 2] - SOLE - 1.6) * np.maximum(.05, rnd) ** .8
    P2 = []
    for i, x in enumerate(us):
        for j in range(n_a):
            t = j / n_a * 2 * np.pi; ca, sa = np.cos(t), np.sin(t); yy = np.sign(ca) * abs(ca) ** .8 * prof[i, 1]; edge = .32 * min(1, rnd[i] * 1.5)
            if sa >= 0: zz_ = SOLE + (top[i] - SOLE) * sa ** .72
            else: zz_ = SOLE * (1 - min(1, -sa * 2.2)) + .02 + .55 * sm(ub, u1, x) ** 2 * 1.4; yy = np.sign(ca) * (min(1, abs(ca) * 1.25)) * (prof[i, 1] + edge)
            P2.append(H0 * [1, 1, 0] + fw * x + rt * (prof[i, 0] + yy) + UP * zz_)
    P2 = np.array(P2); T = []
    for i in range(n_u - 1):
        for j in range(n_a): a_, b_ = i * n_a + j, i * n_a + (j + 1) % n_a; T += [[a_, b_, b_ + n_a], [a_, b_ + n_a, a_ + n_a]]
    T = np.array(T); T = outward(P2 - P2.mean(0), T); x = (P2 - H0) @ fw; b1 = sm(ub - 2.2, ub + 2.6, x); O = np.zeros((len(P2), NB)); O[:, idx['ball_' + s]] = b1; O[:, idx['foot_' + s]] = 1 - b1; V.append(P2); F.append(T + nv); WT.append(O); nv += len(P2)
    sh = p[(p[:, 2] > SOLE + 7) & (p[:, 2] < 16)]; cx = sh.mean(0); rows = [SOLE + 4., SOLE + 6., SOLE + 8, 12., 14., 16., 17.5, 17.8, 17.5, 15.]; dr = [.1, .4, .55, .6, .65, .7, .75, .6, .4, .35]; P3 = []
    for z_, d_ in zip(rows, dr):
        near = p[np.abs(p[:, 2] - np.clip(z_, SOLE + 7.4, 14.5)) < 1.2]; near = near[(near - H0) @ fw < 6.5]; c_ = (near.max(0) + near.min(0)) / 2; e_ = (near.max(0) - near.min(0)) / 2 + d_
        for j in range(36): t = j / 36 * 2 * np.pi; P3.append([c_[0] + np.cos(t) * e_[0], c_[1] + np.sin(t) * e_[1], z_])
    P3 = np.array(P3); T = []
    for i in range(len(rows) - 1):
        for j in range(36): a_, b_ = i * 36 + j, i * 36 + (j + 1) % 36; T += [[a_, b_, b_ + 36], [a_, b_ + 36, a_ + 36]]
    T = np.array(T); T = outward(P3 - P3.mean(0), T); a = sm(9.5, 16.5, P3[:, 2]); O = np.zeros((len(P3), NB)); O[:, idx['foot_' + s]] = 1 - a; hh = np.clip((P3[:, 2] - 9.3) / 6, 0, 1); O[:, legR[s][0]] = a * (1 - hh); O[:, legR[s][1]] = a * hh; V.append(P3); F.append(T + nv); WT.append(O); nv += len(P3)
V, F, WT = np.concatenate(V), np.concatenate(F), np.concatenate(WT); add('shoes', 'leather', V, F, V[F][:, :, [0, 1]] * .1, WT, 'shoes')

eye = (J['LeftEye'] + J['RightEye']) / 2 - J['Head']; elbow = WRIST + np.array([-FORE, 0, 0])
props = os.path.join(OUT, 'props.json')
if os.path.exists(props):             # props were modelled apart; see tools/build_props.py
    pj = json.load(open(props)); raw = open(os.path.join(OUT, 'props.bin'), 'rb').read()
    while len(blob) % 4: blob.append(0)
    o = len(blob); blob.extend(raw)
    for m in pj: meshes.append({**m, **{k: [m[k][0] + o, m[k][1]] for k in ('pos', 'nrm', 'uv', 'idx', 'bi', 'bw', 'pid')}})
json.dump(dict(legS=legS, legInfo=legInfo, torso=torso, bones=bones, parent=parent, bind=[[round(float(x), 6) for x in g] for g in GP], handfit={s: dict(R=handfit[s][0].tolist(), t=handfit[s][1].tolist()) for s in 'rl'}, wrist=WRIST.tolist(), elbow=elbow.tolist(), fingerAxis=axes, eye=[float(eye[1]), 0, float(eye[2])], ringS=ringS, fore=FORE, upper=UPPER, meshes=meshes), open(os.path.join(OUT, 'rig.json'), 'w'))
open(os.path.join(OUT, 'rig.bin'), 'wb').write(bytes(blob)); print(len(bones), 'bones,', round(len(blob) / 1e6, 1), 'MB, forearm', round(FORE, 2), 'upper arm', round(UPPER, 2), 'eye above and before the head joint', eye.round(1))
