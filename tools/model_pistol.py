"""Models the pistol from nothing but the numbers below. It is no real make: a plain duty pistol, drawn for this project.

    blender -b -P tools/model_pistol.py        writes sources/props/pistol.npz, then run tools/build_props.py

Space: centimetres, X forward, Y right, Z up. The magazine has its own space: X up along the grip, Z forward.
The parts fit as in a real one: the slide runs over a fixed barrel and the magazine slides in an open well."""
import math
import os

import bmesh
import bpy
import numpy as np

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RAKE = math.radians(10.76)   # how far the grip leans forward
AXIS = -.172                 # where the middle of the magazine well crosses z = 0
BORE = 6.95                  # height of the barrel
bpy.ops.wm.read_factory_settings(use_empty=True)


# ---- small helpers -------------------------------------------------------------------------------
def mesh(verts, faces, bevel=0, angle=30, steps=3):
    me = bpy.data.meshes.new('m')
    me.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(map(int, f)) for f in faces])
    b = bmesh.new()
    b.from_mesh(me)
    bmesh.ops.recalc_face_normals(b, faces=b.faces)
    b.to_mesh(me)
    b.free()
    ob = bpy.data.objects.new('o', me)
    bpy.context.collection.objects.link(ob)
    if bevel:
        m = ob.modifiers.new('b', 'BEVEL')
        m.width, m.segments, m.limit_method, m.angle_limit = bevel, steps, 'ANGLE', math.radians(angle)
        apply(ob)
    return ob


def apply(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    ob.modifiers.clear()
    ob.data = me


def join(op, a, *others):
    for o in others:
        m = a.modifiers.new('x', 'BOOLEAN')
        m.operation, m.object, m.solver = op, o, 'MANIFOLD'
        apply(a)
        bpy.data.objects.remove(o)
    return a


add = lambda a, *o: join('UNION', a, *o)
cut = lambda a, *o: join('DIFFERENCE', a, *o)


def prism(outline, y0, y1, bevel=0, **k):    # an outline of (x, z) points, drawn out sideways
    n = len(outline)
    v = [(x, y0, z) for x, z in outline] + [(x, y1, z) for x, z in outline]
    f = [list(range(n)), list(range(n, 2 * n))] + [[i, (i + 1) % n, n + (i + 1) % n, n + i] for i in range(n)]
    return mesh(v, f, bevel, **k)


def box(x0, x1, y0, y1, z0, z1, bevel=0, **k): return prism([(x0, z0), (x1, z0), (x1, z1), (x0, z1)], y0, y1, bevel, **k)


def bar(outline, x0, x1, bevel=0, **k):      # an outline of (y, z) points, drawn out along the barrel
    n = len(outline)
    v = [(x0, y, z) for y, z in outline] + [(x1, y, z) for y, z in outline]
    f = [list(range(n)), list(range(n, 2 * n))] + [[i, (i + 1) % n, n + (i + 1) % n, n + i] for i in range(n)]
    return mesh(v, f, bevel, **k)


def rod(x0, x1, r, y=0, z=0, seg=48, bevel=0):
    a = [2 * math.pi * i / seg for i in range(seg)]
    return bar([(y + r * math.cos(t), z + r * math.sin(t)) for t in a], x0, x1, bevel, angle=60, steps=2)


def pin(x, z, r, y0, y1, bevel=0, seg=32):   # a round thing that lies across the pistol
    return prism([(x + r * math.cos(2 * math.pi * i / seg), z + r * math.sin(2 * math.pi * i / seg)) for i in range(seg)],
                 y0, y1, bevel, angle=60, steps=2)


def curve(points, n=6):                      # a smooth line through the points
    p = np.array([points[0]] + list(points) + [points[-1]], float)
    out = []
    for i in range(1, len(p) - 2):
        for t in np.arange(n) / n:
            a, b, c, d = p[i - 1:i + 3]
            out.append(tuple(.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t ** 3)))
    return out + [tuple(p[-1])]


def loft(rows):                              # closed rings of points, one above the other
    n, v, f = len(rows[0]), [q for r in rows for q in r], []
    for i in range(len(rows) - 1):
        for j in range(n):
            a, b = i * n + j, i * n + (j + 1) % n
            f.append([a, b, b + n, a + n])
    return mesh(v, f + [list(range(n)), list(range(len(v) - n, len(v)))])


# ---- slide ---------------------------------------------------------------------------------------
half = [(1.32, 5.5), (1.32, 7.35), (1.24, 7.62), (.84, 8.05)]
slide = bar(half + [(-y, z) for y, z in half[::-1]], -3.6, 16.4, .07)
nose = [mesh([(x, y * s, z) for x in (15.1, 17) for y, z in ((1.33 if x < 16 else .98, 4), (3, 4), (3, 9), (1.33 if x < 16 else .98, 9))],
             [[0, 1, 2, 3], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]]) for s in (1, -1)]
cut(slide, *nose, prism([(15.2, 8.06), (17, 7.35), (17, 9), (15.2, 9)], -2, 2))
cut(slide, box(4.1, 15.3, -.92, .92, 5, 7.75), rod(15, 17, .67, 0, BORE), rod(15, 17, .3, 0, 5.9))      # room for barrel and spring
cut(slide, box(4.1, 8.1, -.42, 3, 6.55, 9, .06))                                                        # where the case flies out
for x0, n in ((-2.95, 8), (11.7, 5)):        # grooves to pull it by
    for i in range(n):
        x = x0 + i * .46
        for s in (1, -1):
            cut(slide, prism([(x, 5.75), (x + .2, 5.75), (x + .62, 7.5), (x + .42, 7.5)], s * 1.255, s * 1.6))
for s in (1, -1): cut(slide, box(1.3, 11.1, s * 1.28, s * 1.6, 5.86, 5.98))
cut(slide, box(8.1, 9.6, 1.27, 1.6, 6.75, 6.98))
rear = cut(prism([(-3.05, 7.9), (-2.0, 7.9), (-2.2, 8.46), (-3.0, 8.46)], -.98, .98, .05), box(-4, -1, -.17, .17, 8.2, 9))
add(slide, rear, prism([(14.55, 7.9), (15.15, 7.9), (15.1, 8.44), (14.85, 8.44)], -.15, .15, .03))

# ---- frame ---------------------------------------------------------------------------------------
top = [(-3.4, 5.46), (-3.92, 4.86), (-3.98, 4.6), (-3.75, 4.38)] + curve([(-3.4, 4.32), (-2.75, 4.1), (-2.0, 3.7), (-1.38, 2.95)], 5)
top += [(1.95, 2.95), (2.1, 3.88), (7.4, 3.9), (8.2, 4.06), (14.7, 4.06), (15.15, 4.4), (15.25, 5.46)]
frame = prism(top, -1.35, 1.35, .14, angle=24)
for x in (10.4, 11.7, 13.0): cut(frame, box(x, x + .5, -2, 2, 3, 4.3))
for s in (1, -1): cut(frame, box(8.8, 14.4, s * 1.24, s * 2, 4.5, 4.72))

outer = curve([(1.0, 1.16), (4, 1.06), (6.2, 1.12), (7.15, 1.5), (7.6, 2.4), (7.75, 3.4), (8.0, 4.3)], 6) + [(1.0, 4.3)]
inner = curve([(1.8, 1.8), (2.3, 1.5), (4, 1.4), (5.9, 1.47), (6.72, 1.82), (7.1, 2.6), (7.2, 3.4), (7.1, 3.88)], 6) + [(1.8, 3.88)]
guard = cut(prism(outer, -.56, .56, .12, angle=40), prism(inner, -2, 2))
trigger = prism(curve([(3.45, 4.1), (3.66, 3.3), (3.74, 2.8), (3.92, 2.3), (4.18, 1.86)], 5)
                + curve([(3.92, 1.76), (3.5, 2.2), (3.2, 2.8), (3.0, 3.4), (2.85, 4.1)], 5), -.36, .36, .07, angle=40)

lean, COLS, ROWS = math.tan(RAKE), 112, 124
key = np.array([  # height, reach forward and back of the middle line, half the width, how square it is
    [-5.9, 1.78, 2.02, 1.44, 2.9], [-4.2, 1.76, 2.08, 1.46, 2.9], [-3.0, 1.74, 2.12, 1.48, 2.9], [-1.6, 1.72, 2.06, 1.48, 2.9],
    [-.2, 1.68, 1.92, 1.46, 2.9], [1.2, 1.66, 1.84, 1.42, 3.1], [2.2, 1.66, 1.84, 1.40, 4.2], [2.95, 1.66, 1.90, 1.38, 7.0], [4.1, 1.66, 2.1, 1.33, 9.0]])
soft = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(min(1, max(0, (x - a) / (b - a))))
rows = []
for z in np.linspace(-5.9, 4.1, ROWS):
    fw, bk, wd, sq = (float(np.interp(z, key[:, 0], key[:, k])) for k in (1, 2, 3, 4))
    ring = []
    for j in range(COLS):
        t = 2 * math.pi * j / COLS
        c, s = math.cos(t), math.sin(t)
        r = (abs(c) ** sq + abs(s) ** sq) ** (-1 / sq)
        rough = soft(-4.6, -4.3, z) * (1 - soft(.5, .8, z)) * soft(.25, .5, abs(s))    # fine squares on the sides, for a dry grip
        r *= 1 - .022 * rough * (.5 + .5 * math.cos(2 * math.pi * z / .34)) * (.5 + .5 * math.cos(28 * t))
        ring.append((AXIS + z * lean + r * c * (fw if c > 0 else bk), r * s * wd, z))
    rows.append(ring)
grip = loft(rows)


def along(u, w): return AXIS + u * math.sin(RAKE) + w * math.cos(RAKE), u * math.cos(RAKE) - w * math.sin(RAKE)


cut(grip, prism([along(u, w) for u, w in ((-9, -4), (-5.4, -4), (-5.4, 4), (-9, 4))], -3, 3))
add(frame, grip, guard, trigger)
well = prism([along(u, w) for u, w in ((-9, -1.42), (7, -1.42), (7, 1.27), (-9, 1.27))], -.95, .95, .16)
cut(frame, well)
barrel = add(rod(7.6, 16.6, .62, 0, BORE, 64, .05), box(4.2, 8.0, -.8, .8, 6.2, 7.66, .1), box(5.5, 7.8, -.5, .5, 5.2, 6.5), rod(7.5, 16.25, .24, 0, 5.9))
cut(barrel, rod(10, 18, .45, 0, BORE))
add(frame, barrel)
add(frame, prism([(1.5, 4.62), (3.9, 4.72), (4.3, 4.95), (4.1, 5.2), (1.6, 5.12)], -1.53, -1.2, .06),          # slide stop
    pin(1.55, 2.95, .3, -1.62, -1.2, .06), pin(6.5, 4.75, .2, -1.42, 1.42, .04), pin(3.1, 4.45, .14, -1.4, 1.4, .03))

# ---- magazine ------------------------------------------------------------------------------------
def tray(x, z0, z1, w, n=9, r=.32):          # a rounded rectangle at one height
    out = []
    for q, (cz, cy) in enumerate(((z1 - r, w - r), (z0 + r, w - r), (z0 + r, r - w), (z1 - r, r - w))):
        for k in range(n + 1):
            t = (q + k / n) * math.pi / 2
            out.append((x, cy + r * math.sin(t), cz + r * math.cos(t)))
    return out


body = loft([tray(-5.4, -1.35, 1.2, .88), tray(3.7, -1.35, 1.2, .88), tray(4.7, -1.3, 1.16, .72), tray(5.42, -1.3, .9, .66)])
cut(body, box(4.75, 6, -.5, .5, -1.12, 3))
for i in range(5):
    for s in (1, -1): cut(body, pin(-3.4 + i * 1.5, -.75, .13, s * .83, s * 2, 0, 20))
foot = loft([tray(-5.73, -1.74, 1.56, 1.16), tray(-5.66, -1.82, 1.64, 1.24), tray(-5.26, -1.82, 1.64, 1.24), tray(-5.18, -1.74, 1.56, 1.16)])
shell = [(-1.08, .44), (-1.03, .47), (.5, .47), (.51, .44), (.75, .41), (.94, .33), (1.05, .2), (1.1, .07)]
shot = loft([[(5.24 + r * math.cos(2 * math.pi * j / 32), r * math.sin(2 * math.pi * j / 32), z) for j in range(32)] for z, r in shell])
add(body, foot, shot)

# ---- out -----------------------------------------------------------------------------------------
data = {}
for name, ob in (('pistol_frame', frame), ('pistol_slide', slide), ('mag', body)):
    b = bmesh.new()
    b.from_mesh(ob.data)
    bmesh.ops.remove_doubles(b, verts=b.verts, dist=2e-4)
    bmesh.ops.dissolve_degenerate(b, edges=b.edges, dist=2e-4)
    bmesh.ops.triangulate(b, faces=b.faces, quad_method='BEAUTY', ngon_method='BEAUTY')
    open_edges = sum(len(e.link_faces) != 2 for e in b.edges)
    b.verts.index_update()
    v = np.array([q.co[:] for q in b.verts], '<f4')
    f = np.array([[q.index for q in t.verts] for t in b.faces], '<u4')
    data[name + '.v'], data[name + '.f'] = v, f
    print(f'{name:14}{len(v):7} points {len(f):7} triangles, open edges {open_edges}, from {v.min(0).round(2)} to {v.max(0).round(2)}')
np.savez_compressed(os.path.join(ROOT, 'sources', 'props', 'pistol.npz'), **data)
