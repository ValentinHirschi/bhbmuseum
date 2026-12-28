"""Petite boîte à outils de maillage : surfaces à normales analytiques et écriture GLB."""
import json
import struct
import numpy as np
from scipy.spatial import Delaunay
from matplotlib.path import Path as Polygon
from shape import unit

E = 1e-3


class Batch:
    """Une matière. Chaque sommet porte une teinte linéaire (rvb) ; l'occlusion s'ajoute après."""

    def __init__(self, name):
        self.name, self.count = name, 0
        self.p, self.n, self.uv, self.c, self.f = [], [], [], [], []

    def add(self, p, n, faces, uv=None, tint=1.):
        p = np.asarray(p, float).reshape(-1, 3)
        k = len(p)
        n = unit(np.broadcast_to(np.asarray(n, float).reshape(-1, 3), (k, 3)))
        uv = np.zeros((k, 2)) if uv is None else np.asarray(uv, float).reshape(-1, 2)
        tint = np.asarray(tint, float)
        tint = np.broadcast_to(tint.reshape(-1, 3) if tint.size > 1 else tint, (k, 3))
        faces = np.asarray(faces, int).reshape(-1, 3)
        a, b, c = p[faces[:, 0]], p[faces[:, 1]], p[faces[:, 2]]
        g = np.cross(b-a, c-a)
        keep = np.linalg.norm(g, axis=1) > 1e-7
        flip = (g*(n[faces].sum(1))).sum(1) < 0
        faces = np.where(flip[:, None], faces[:, ::-1], faces)[keep]
        self.p.append(p); self.n.append(n); self.uv.append(uv); self.c.append(tint)
        self.f.append(faces+self.count)
        self.count += k

    def grid(self, p, n=None, uv=None, tint=1., loop=False, out=None):
        """Nappe régulière. Sans normales, elles viennent des différences centrées, tournées vers out."""
        p = np.asarray(p, float)
        r, c = p.shape[:2]
        if n is None:
            n = grid_normals(p, loop, out)
        n = np.broadcast_to(n, p.shape)
        self.add(p, n, grid_faces(r, c, loop), uv, tint if np.ndim(tint) < 3 else np.asarray(tint).reshape(-1, 3))

    def arrays(self):
        used, f = np.unique(np.vstack(self.f), return_inverse=True)
        f = f.reshape(-1, 3)
        return [np.vstack(a)[used] for a in (self.p, self.n, self.uv, self.c)]+[f]


def grid_faces(r, c, loop=False):
    j, i = np.meshgrid(np.arange(r-1), np.arange(c if loop else c-1), indexing='ij')
    j, i = j.ravel(), i.ravel()
    k = (i+1) % c
    a, b, d, e = j*c+i, j*c+k, (j+1)*c+k, (j+1)*c+i
    return np.vstack([np.stack([a, b, d], 1), np.stack([a, d, e], 1)])


def grid_normals(p, loop=False, out=None):
    du = (np.roll(p, -1, 1)-np.roll(p, 1, 1)) if loop else np.gradient(p, axis=1)
    n = np.cross(du, np.gradient(p, axis=0))
    if out is not None:
        ref = p-np.asarray(out, float) if np.ndim(out) else n
        if (unit(n)*unit(ref)).sum() < 0:
            n = -n
    return unit(n)


def param(f, us, vs, out, eps=1e-4, loop=False):
    """Évalue f(u, v) et sa normale exacte par différences fines. out : point intérieur ou direction."""
    u, v = np.meshgrid(us, vs, indexing='ij')
    lo_u, hi_u, lo_v, hi_v = us[0], us[-1], vs[0], vs[-1]
    eu, ev = eps*(hi_u-lo_u), eps*(hi_v-lo_v)
    cu = (lambda a: a) if loop == 'u' else (lambda a: np.clip(a, lo_u, hi_u))
    cv = (lambda a: a) if loop == 'v' else (lambda a: np.clip(a, lo_v, hi_v))
    p = f(u, v)
    n = np.cross(f(cu(u+eu), v)-f(cu(u-eu), v), f(u, cv(v+ev))-f(u, cv(v-ev)))
    n = unit(n)
    ref = out(p) if callable(out) else p-np.asarray(out, float)
    if np.median((n*ref).sum(-1)) < 0:
        n = -n
    return p, n


def fillet(corners, radii, steps=5, closed=True):
    """Polygone aux angles arrondis : points et normales sortantes, bouts vifs doublés."""
    corners = np.array(corners, float)
    n = len(corners)
    radii = np.broadcast_to(radii, n)
    q = np.roll(corners, -1, 0)
    turn = 1 if (corners[:, 0]*q[:, 1]-corners[:, 1]*q[:, 0]).sum() > 0 else -1
    side = lambda d: turn*np.array([d[1], -d[0]])
    points, normals = [], []
    for i, p in enumerate(corners):
        if not closed and i in (0, n-1):
            d = unit(corners[1]-p if i == 0 else p-corners[-2])
            points.append(p); normals.append(side(d))
            continue
        a, b = unit(p-corners[i-1]), unit(corners[(i+1) % n]-p)
        na = side(a)
        angle = np.arctan2(a[0]*b[1]-a[1]*b[0], a.dot(b))
        r = radii[i]
        start = p-a*r*abs(np.tan(angle/2))
        s = np.sign(angle)*turn
        center = start-na*r*s
        for t in np.linspace(0, angle, max(2, round(steps*abs(angle)/(np.pi/2))+1)):
            m = np.array([na[0]*np.cos(t)-na[1]*np.sin(t), na[0]*np.sin(t)+na[1]*np.cos(t)])
            points.append(center+m*r*s); normals.append(m)
    return np.array(points), np.array(normals)


def polygon_normals(p):
    """Normales sortantes d'une boucle lisse ; les angles vifs restent à la charge de l'appelant."""
    q = np.roll(p, -1, 0)
    turn = 1 if (p[:, 0]*q[:, 1]-p[:, 1]*q[:, 0]).sum() > 0 else -1
    e = unit(q-p)
    en = turn*np.stack([e[:, 1], -e[:, 0]], 1)
    return unit(en+np.roll(en, 1, 0)), en


def fill(loops, extra=None):
    """Triangule un domaine plan (premier contour moins les suivants), bords respectés."""
    pts = np.vstack(loops+([extra] if extra is not None and len(extra) else []))
    jitter = np.random.default_rng(3).normal(0, 1e-5, pts.shape)
    tri = Delaunay(pts+jitter).simplices
    mid = pts[tri].mean(1)
    ok = Polygon(loops[0]).contains_points(mid)
    for h in loops[1:]:
        ok &= ~Polygon(h).contains_points(mid)
    a, b, c = pts[tri[:, 0]], pts[tri[:, 1]], pts[tri[:, 2]]
    area = np.abs((b[:, 0]-a[:, 0])*(c[:, 1]-a[:, 1])-(b[:, 1]-a[:, 1])*(c[:, 0]-a[:, 0]))/2
    tri = tri[ok & (area > 1e-4)]
    # Contrôle : la surface triangulée doit égaler celle du domaine.
    shoelace = lambda p: abs((p[:, 0]*np.roll(p[:, 1], -1)-p[:, 1]*np.roll(p[:, 0], -1)).sum())/2
    want = shoelace(loops[0])-sum(shoelace(h) for h in loops[1:])
    got = area[ok].sum()
    if abs(got-want) > .004*want:
        print(f'  attention : triangulation {got:.1f} au lieu de {want:.1f} mm²')
    return pts, tri


class Frame:
    """Repère local : origine et trois axes."""

    def __init__(self, o, x, y, z):
        self.o, self.m = np.array(o, float), np.stack([unit(x), unit(y), unit(z)])

    def point(self, p):
        return np.asarray(p, float)@self.m+self.o

    def vector(self, v):
        return np.asarray(v, float)@self.m


WORLD = Frame((0, 0, 0), (1, 0, 0), (0, 1, 0), (0, 0, 1))


def slab(batch, loops, z0, z1, frame=WORLD, bevel=.5, steps=2, tint=1., uv=None, lift=None, sharp=35):
    """Plaque découpée : contours (x, y), épaisseur en z, arêtes adoucies.

    lift(xy) déplace la face supérieure (fonction renvoyant hauteur et gradient).
    """
    outline = []
    inner = []
    for k, loop in enumerate(loops):
        loop = np.asarray(loop, float)
        smooth, edges = polygon_normals(loop)
        s = 1 if k == 0 else -1
        smooth, edges = smooth*s, edges*s
        # Angles vifs : deux sommets, chacun la normale de son côté.
        before, after = np.roll(edges, 1, 0), edges
        p, n, m = [], [], []
        for q, a, b, c in zip(loop, before, after, smooth):
            hard = a.dot(b) < np.cos(np.radians(sharp))
            miter = c/max(c.dot(a), .35)
            for w in ((a, b) if hard else (c,)):
                p.append(q); n.append(w); m.append(miter)
        p, n, m = map(np.array, (p, n, m))
        a = np.linspace(0, np.pi/2, steps+1)
        prof = [(bevel*(1-np.sin(t)), z0+bevel*(1-np.cos(t)), np.sin(t), -np.cos(t)) for t in a]
        prof += [(bevel*(1-np.cos(t)), z1-bevel*(1-np.sin(t)), np.cos(t), np.sin(t)) for t in a]
        rows, ns = [], []
        for d, z, h, v in prof:
            xy = p-m*d
            up = np.zeros(len(p))
            if lift is not None and z > (z0+z1)/2:
                up = lift(xy)[0]
            rows.append(np.column_stack([xy, z+up])); ns.append(np.column_stack([n*h, np.full(len(p), v)]))
        rows, ns = np.array(rows), np.array(ns)
        batch.grid(frame.point(rows), frame.vector(ns), uv=None if uv is None else uv(rows), tint=tint, loop=True)
        inner.append(loop-smooth/np.maximum((smooth*after).sum(1), .35)[:, None]*bevel)
    extra = None
    if lift is not None:
        lo, hi = inner[0].min(0), inner[0].max(0)
        g = np.stack(np.meshgrid(np.arange(lo[0], hi[0], 4.), np.arange(lo[1], hi[1], 4.)), -1).reshape(-1, 2)
        ok = Polygon(inner[0]).contains_points(g, radius=0)
        for h in inner[1:]:
            ok &= ~Polygon(h).contains_points(g)
        g = g[ok]
        ring = np.vstack(inner)
        g = g[np.sqrt(((g[:, None]-ring[None])**2).sum(-1)).min(1) > 1.8]
        extra = g
    pts, tri = fill(inner, extra)
    for z, s in ((z0, -1), (z1, 1)):
        up, grad = np.zeros(len(pts)), np.zeros((len(pts), 2))
        if lift is not None and s > 0:
            up, grad = lift(pts)
        p3 = np.column_stack([pts, z+up])
        n3 = np.column_stack([-grad*s, np.full(len(pts), s)])
        batch.add(frame.point(p3), frame.vector(n3), tri, None if uv is None else uv(p3), tint)


def box(batch, x, y, z, r=.6, frame=WORLD, corner=None, tint=1., steps=2):
    c = r*1.05 if corner is None else corner
    o, _ = fillet([(x[0], y[0]), (x[1], y[0]), (x[1], y[1]), (x[0], y[1])], c, 4 if c > 1.5 else 2)
    slab(batch, [o], z[0], z[1], frame, r, steps, tint)


def lathe(batch, center, axis, profile, count=24, radii=.4, steps=3, tint=1., squash=None, uv=None, up=None):
    """Révolution de (rayon, abscisse sur l'axe). squash = (axe, facteur) aplatit la section."""
    axis = unit(axis)
    ref = np.array(up if up is not None else ((0, 0, 1) if abs(axis[2]) < .9 else (0, 1, 0)), float)
    u = unit(np.cross(axis, ref)); v = np.cross(axis, u)
    p, n = fillet(profile, radii, steps, closed=False)
    a = np.arange(count+1)*2*np.pi/count
    ring = np.cos(a)[:, None]*u+np.sin(a)[:, None]*v
    rows = np.array([np.array(center)+r*ring+h*axis for r, h in p])
    mid = np.argmax(p[:, 0])
    s = -1 if n[mid][0] < 0 else 1
    ns = np.array([s*(m[0]*ring+m[1]*axis) for m in n])
    batch.grid(rows, ns, uv, tint)


def tube(batch, path, radius, count=10, tint=1., caps=False, closed=False, uv=None):
    """Tube le long d'un tracé 3D ; radius est un nombre ou une valeur par point."""
    path = np.asarray(path, float)
    radius = np.broadcast_to(radius, len(path)).astype(float)
    if closed:
        tangent = unit(np.roll(path, -1, 0)-np.roll(path, 1, 0))
    else:
        d = unit(np.diff(path, axis=0))
        tangent = unit(np.vstack([d[0], d[1:]+d[:-1], d[-1]]))
    normal = np.eye(3)[np.argmin(abs(tangent[0]))]
    frames = []
    for t in tangent:
        normal = unit(normal-normal.dot(t)*t)
        frames.append((normal, np.cross(t, normal)))
    if closed:
        frames.append(frames[0]); path = np.vstack([path, path[:1]]); radius = np.r_[radius, radius[0]]
    a = np.arange(count)*2*np.pi/count
    ns = np.array([np.cos(a)[:, None]*n+np.sin(a)[:, None]*b for n, b in frames])
    batch.grid(path[:, None]+radius[:, None, None]*ns, ns, uv, tint, loop=True)
    if caps and not closed:
        for i, s in ((0, -1), (-1, 1)):
            ring = path[i]+radius[i]*ns[i]
            batch.add(np.vstack([ring, path[i]]), tangent[i]*s,
                      [[k, (k+1) % count, count] for k in range(count)], tint=tint)


def write_glb(path, parts, materials):
    """parts : {nom: (p, n, uv | None, rvba, f)}, mètres, repère du groupe."""
    blob, views, access, meshes, nodes, mats = bytearray(), [], [], [], [], []

    def store(a, target, comp, kind, bounds=False, norm=False):
        while len(blob) % 4:
            blob.append(0)
        views.append({'buffer': 0, 'byteOffset': len(blob), 'byteLength': a.nbytes, 'target': target})
        blob.extend(a.tobytes())
        acc = {'bufferView': len(views)-1, 'componentType': comp, 'count': len(a) if kind != 'SCALAR' else a.size, 'type': kind}
        if norm:
            acc['normalized'] = True
        if bounds:
            acc |= {'min': a.min(0).tolist(), 'max': a.max(0).tolist()}
        access.append(acc)
        return len(access)-1

    for name, (p, n, uv, c, f) in parts.items():
        attr = {'POSITION': store(p.astype('<f4'), 34962, 5126, 'VEC3', True),
                'NORMAL': store(n.astype('<f4'), 34962, 5126, 'VEC3'),
                'COLOR_0': store((np.clip(c, 0, 1)*65535+.5).astype('<u2'), 34962, 5123, 'VEC4', norm=True)}
        if uv is not None:
            attr['TEXCOORD_0'] = store(uv.astype('<f4'), 34962, 5126, 'VEC2')
        wide = len(p) > 65535
        index = store(f.astype('<u4' if wide else '<u2').ravel(), 34963, 5125 if wide else 5123, 'SCALAR')
        r, metal = materials[name]
        mats.append({'name': name, 'pbrMetallicRoughness': {
            'baseColorFactor': [1, 1, 1, 1], 'roughnessFactor': r, 'metallicFactor': metal}})
        meshes.append({'name': name, 'primitives': [{'attributes': attr, 'indices': index, 'material': len(mats)-1}]})
        nodes.append({'name': name, 'mesh': len(meshes)-1})
    while len(blob) % 4:
        blob.append(0)
    doc = {'asset': {'version': '2.0', 'generator': 'tools/cello/model.py'}, 'scene': 0,
           'scenes': [{'nodes': list(range(len(nodes)))}], 'nodes': nodes, 'meshes': meshes, 'materials': mats,
           'accessors': access, 'bufferViews': views, 'buffers': [{'byteLength': len(blob)}]}
    text = json.dumps(doc, separators=(',', ':')).encode()
    text += b' '*(-len(text) % 4)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, 28+len(text)+len(blob)))
        f.write(struct.pack('<II', len(text), 0x4E4F534A)+text)
        f.write(struct.pack('<II', len(blob), 0x004E4942)+blob)
