"""Violoncelle 4/4 et son archet, posés comme entre deux morceaux.

    python3 tools/cello/model.py            # géométrie, puis occlusion par Blender
    python3 tools/cello/model.py --brouillon   # sans l'occlusion, en quelques secondes

Tout est construit en millimètres dans le repère de la caisse (voir shape.py), puis
incliné et posé au sol. Les cotes de POSE, NECK et BRIDGE sont reprises dans
src/cello.ts pour les cordes : modifier les deux fichiers ensemble.
"""
from pathlib import Path
import subprocess
import sys
import tempfile
import numpy as np
from scipy.interpolate import CubicSpline, PchipInterpolator

sys.path.insert(0, str(Path(__file__).parent))
import shape as S
from shape import unit, outline, Z_TOP, F_HOLE, Polygon
from mesh import (Batch, Frame, WORLD, box, fill, fillet, grid_faces, lathe, param, slab, tube, write_glb)

root = Path(__file__).resolve().parents[2]
out = root/'public/cello'
out.mkdir(parents=True, exist_ok=True)

# --- Cotes partagées avec src/cello.ts --------------------------------------
TILT = np.radians(17)                # appuyé en arrière contre la chaise
PIN = (-287.0, 59.0)                 # pointe de la pique (y, z)
FOOT = (0.0, 0.0)                    # sa place dans le groupe : l'origine
NUT_Y, NUT_Z, NECK_SLOPE = 1035.0, 94.7, .169
BOARD = 580.0                        # longueur de la touche
BOARD_R = 62.0                       # rayon du bombé
BRIDGE_Y, BRIDGE_TOP = 355.0, 233.0
NUT_X, BRIDGE_X = (-11, -3.67, 3.67, 11), (-23.4, -7.8, 7.8, 23.4)
GAUGE = (1.75, 1.35, 1.05, .85)      # diamètres do, sol, ré, la

table, back, maple, raw, ebony, steel, stand, felt, inside = batches = [Batch(n) for n in (
    'Table', 'Back', 'Maple', 'Raw', 'Ebony', 'Steel', 'Stand', 'Felt', 'Interior')]
MATERIALS = {'Table': (.5, 0), 'Back': (.5, 0), 'Maple': (.5, 0), 'Raw': (.6, 0), 'Ebony': (.35, 0),
             'Steel': (.25, 1), 'Stand': (.6, .5), 'Felt': (1, 0), 'Interior': (1, 0)}

UV_SPAN = 2600.0                     # mm couverts par une unité d'UV de l'érable
smooth = lambda t: np.clip(t, 0, 1)**2*(3-2*np.clip(t, 0, 1))
mix = lambda a, b, t: a+(b-a)*t

VARNISH = np.array([.245, .090, .025])
VARNISH_DARK = np.array([.125, .040, .012])
RAW_NECK = np.array([.44, .275, .125])
SILVER, STEEL = (.86, .84, .80), (.60, .61, .63)


# --- Caisse -----------------------------------------------------------------

def edge_profile():
    """Bord : (retrait, hauteur, normale dehors, normale haut, teinte), par bandes."""
    first = [(3.6, 0, 0, -1)]
    first += [(1.7*(1-np.sin(t)), 1.7*(1-np.cos(t)), np.sin(t), -np.cos(t)) for t in np.linspace(0, np.pi/2, 3)]
    first += [(2.5*(1-np.cos(t)), 2.5+2.5*np.sin(t), np.cos(t), np.sin(t)) for t in np.linspace(0, np.pi/2, 6)]
    drop = S.EDGE-S.GORGE

    def top(d):
        t = np.clip((d-2.5)/5, 0, 1)
        return d, S.EDGE-drop*t*t*(3-2*t), -drop*6*t*(1-t)/5, 1

    ink = (.045, .040, .036)
    return [([*first, top(3.2), top(4.1)], 1), ([top(4.1), top(4.5)], ink), ([top(4.5), top(5.1)], 1),
            ([top(5.1), top(5.5)], ink), ([top(5.5), top(7), top(9)], 1)]


def plate_uv(p):
    return np.stack([(p[..., 0]+225)/450, (p[..., 1]+5)/790], -1)


def plate(batch, side, holes=()):
    up = 1 if side == 'top' else -1
    base = Z_TOP if side == 'top' else 0
    for rows, tint in edge_profile():
        ps, ns = [], []
        for d, h, nd, nh in rows:
            xy, n = outline.loop(d)
            xy, n = np.vstack([xy, xy[:1]]), np.vstack([n, n[:1]])
            a, g = S.arch(xy) if d > 5 else (np.zeros(len(xy)), np.zeros_like(xy))
            k = S.ARCH[side]
            ps.append(np.column_stack([xy, base+up*(h+k*a)]))
            ns.append(np.column_stack([n*nd-(g*k if nh > 0 else 0), np.full(len(xy), up*nh)]))
        batch.grid(ps, np.array(ns), plate_uv(np.array(ps)), tint)
    rim = outline.loop(9)[0]
    keep = np.r_[True, np.linalg.norm(np.diff(rim, axis=0), axis=1) > 1e-6]
    rim = rim[keep]
    step = 9.6
    gx, gy = np.meshgrid(np.arange(-26, 27)*step, np.arange(0, 104)*step*.866)
    gx = gx+(np.arange(gx.shape[0]) % 2)[:, None]*step/2
    grid = np.stack([gx.ravel(), gy.ravel()], 1)
    grid = grid[outline.depth(grid) > 9+step*.5]
    for h in holes:
        near = np.sqrt(((grid[:, None]-h[None])**2).sum(-1)).min(1)
        grid = grid[(near > 3.4) & ~Polygon(h).contains_points(grid)]
    pts, tri = fill([rim, *holes], grid)
    h, g = S.plate_height(pts, side)
    p = np.column_stack([pts, base+up*h])
    batch.add(p, np.column_stack([-g, np.full(len(pts), up)]), tri, plate_uv(p))


def f_walls(hole):
    """Tranche de la table dans l'ouïe, avec une arête à peine cassée."""
    q = np.roll(hole, -1, 0)
    turn = 1 if (hole[:, 0]*q[:, 1]-hole[:, 1]*q[:, 0]).sum() > 0 else -1
    e = unit(q-hole)
    en = -turn*np.stack([e[:, 1], -e[:, 0]], 1)               # vers le vide de l'ouïe
    before = np.roll(en, 1, 0)
    pts, ns = [], []
    for p, a, b in zip(hole, before, en):
        for n in ((a, b) if a.dot(b) < .8 else (unit(a+b),)):
            pts.append(p); ns.append(n)
    pts, ns = np.vstack([pts, pts[:1]]), np.vstack([ns, ns[:1]])
    z = Z_TOP+S.plate_height(pts, 'top')[0]
    rows = [np.column_stack([pts, z-h]) for h in (0, .5, 4.4)]
    n = np.column_stack([ns, np.zeros(len(ns))])
    tilt = np.column_stack([ns, np.ones(len(ns))])
    table.grid(rows, np.array([tilt, n, n]), plate_uv(np.array(rows)), (.42, .30, .22))


def ribs():
    xy, n = outline.loop(3.2)
    xy, n = np.vstack([xy, xy[:1]]), np.vstack([n, n[:1]])
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(xy, axis=0), axis=1))]
    zs = np.array([-.5, 3, 9, 24, 59, 94, 109, 115, Z_TOP+.5])
    p = np.array([np.column_stack([xy, np.full(len(xy), z)]) for z in zs])
    uv = np.array([np.column_stack([np.full(len(xy), .2)+z/UV_SPAN+s*.0000, s/UV_SPAN]) for z in zs])
    maple.grid(p, np.broadcast_to(np.column_stack([n, 0*s]), p.shape), uv, VARNISH*(.92, .86, .80))


def interior():
    """Vide de la caisse : presque noir, un peu réchauffé sous les ouïes. Âme à sa place."""
    xy, n = outline.loop(5.2)
    keep = np.r_[True, np.linalg.norm(np.diff(xy, axis=0), axis=1) > 1e-6]
    xy, n = xy[keep][::2], n[keep][::2]
    p = [np.column_stack([xy, np.full(len(xy), z)]) for z in (4, 40, Z_TOP+3.6)]
    dark = np.array([.010, .0055, .003])
    inside.grid(p, np.column_stack([-n, 0*n[:, 0]]), loop=True,
                tint=np.array([np.tile(dark*k, (len(xy), 1)) for k in (1.3, 1, .5)]))
    gx, gy = np.meshgrid(np.arange(-210, 211, 18.), np.arange(10, 750, 18.))
    grid = np.stack([gx.ravel(), gy.ravel()], 1)
    grid = grid[outline.depth(grid) > 14]
    pts, tri = fill([xy], grid)
    light = sum(np.exp(-(((pts[:, 0]-s*78)/34)**2+((pts[:, 1]-338)/75)**2)) for s in (-1, 1))
    inside.add(np.column_stack([pts, np.full(len(pts), 4.)]), (0, 0, 1), tri, tint=dark*(1+3.2*light[:, None]))
    lathe(inside, (24, 340, 4), (0, 0, 1), [(5.5, 0), (5.5, 134)], 12, tint=dark*3.4)


# --- Manche ------------------------------------------------------------------

beta = np.arctan(NECK_SLOPE)
U, V = np.array([0, np.cos(beta), -np.sin(beta)]), np.array([0, np.sin(beta), np.cos(beta)])
NECK = Frame((0, NUT_Y, NUT_Z), (1, 0, 0), U, V)        # (x, u vers la tête, v vers l'avant)

half_width = lambda t: 16+15.5*np.asarray(t)/BOARD
crown = lambda t: 6+half_width(t)**2/(2*BOARD_R)-1.4*np.sin(np.pi*np.clip(np.asarray(t)/BOARD, 0, 1))**2


def board_section(w, top, n=17, r=1.1):
    """Dessus bombé et flancs d'une touche : points (x, v) et normales, de gauche à droite."""
    lim = np.arcsin((w-r*.8)/BOARD_R)
    a = np.linspace(-lim, lim, n)
    p = np.stack([BOARD_R*np.sin(a), top-BOARD_R*(1-np.cos(a))], 1)
    m = np.stack([np.sin(a), np.cos(a)], 1)
    c = p[-1]-r*m[-1]
    b = np.linspace(lim, np.pi/2, 5)[1:]
    turn = np.stack([np.sin(b), np.cos(b)], 1)
    right = np.vstack([c+r*turn, [[c[0]+r, 0]]])
    mr = np.vstack([turn, [[1, 0]]])
    flip = np.array([-1, 1])
    return np.vstack([right[::-1]*flip, p, right]), np.vstack([mr[::-1]*flip, m, mr])


def fingerboard():
    ts = np.r_[np.linspace(0, BOARD-1.2, 30), BOARD-1.2+1.2*np.sin(np.linspace(0, np.pi/2, 5))[1:]]
    rows, ns = [], []
    for t in ts:
        e = max(0, t-(BOARD-1.2))/1.2
        inset = 1.2*(1-np.sqrt(max(0, 1-e*e)))
        p, n = board_section(half_width(t), float(crown(t)))
        p = p-n*inset
        p[[0, -1], 1] = 0
        rows.append(np.column_stack([p[:, 0], np.full(len(p), -t), p[:, 1]]))
        c = np.sqrt(max(0, 1-e*e))
        ns.append(np.column_stack([n[:, 0]*c, np.full(len(p), -e), n[:, 1]*c]))
    rows, ns = np.array(rows), np.array(ns)
    ebony.grid(NECK.point(rows), NECK.vector(ns))
    # Dessous creusé au-delà du talon, puis la tranche du bout.
    w = np.linspace(-1, 1, 15)
    under = lambda x, t: smooth((np.asarray(t)-292)/30)*(crown(t)-5.2)*(1-np.abs(x)**2.6)*(np.abs(x) < 1)
    tt = np.linspace(285, BOARD, 18)
    f = lambda t, x: NECK.point(np.stack([x*half_width(t), -t, under(x, t)], -1))
    p, n = param(f, tt, w, lambda q: np.broadcast_to(-V, q.shape))
    ebony.grid(p, n)
    last = rows[-1]
    xs = last[:, 0]
    low = np.column_stack([xs, np.full(len(xs), -BOARD), np.minimum(under(xs/half_width(BOARD), BOARD), last[:, 2])])
    ebony.grid(NECK.point(np.array([low, last])), -U)
    # Sillet : même bombé, à peine plus haut, arrondi vers le cheviller.
    prof = [(-.05, .9), (1, 1.15), (3, 1.2), (5, .8), (7, -.3), (8.6, -2.2), (9.4, -4.4), (9.7, -8)]
    lift = PchipInterpolator(*zip(*prof))
    rows, ns = [], []
    for u in np.linspace(-.05, 9.7, 16):
        p, n = board_section(16.2, float(crown(0))+float(lift(u)), r=1.6)
        p[:, 1] = np.maximum(p[:, 1], -1)
        slope = -float(lift(u, 1))
        rows.append(np.column_stack([p[:, 0], np.full(len(p), u), p[:, 1]]))
        ns.append(np.column_stack([n[:, 0], np.maximum(n[:, 1], 0)*slope, n[:, 1]]))
    ebony.grid(NECK.point(np.array(rows)), NECK.vector(np.array(ns)))
    p, _ = board_section(16.2, float(crown(0))+.9, r=1.6)
    q = np.column_stack([p[:, 0], np.full(len(p), -.05), p[:, 1]])
    ebony.grid(NECK.point(np.array([q*(1, 1, 0), q])), -U)


def neck():
    """Manche et talon d'un seul tenant : largeur donnée par la distance au profil arrière."""
    g = lambda y: NUT_Z-NECK_SLOPE*(y-NUT_Y)              # plan de collage
    neck_back = lambda u: NECK.point((0, u, -20.5-3.6*np.clip(-u/225, 0, 1)))[1:]
    line = np.array([neck_back(u) for u in np.linspace(3, -218, 60)])
    end = line[-1]
    d = unit(line[-1]-line[-2])
    turn = S.bezier(end, end+d*27, (782.5, 96), (781, 72))
    heel = S.bezier((781, 72), (779.6, 50), (778.6, 25), (778, -.2))
    path = S.smooth_curve(np.vstack([line, turn[1:], heel[1:]]), 6)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    curve = CubicSpline(s, path)
    total = s[-1]
    bend = np.r_[0, np.cumsum(np.linalg.norm(np.diff(line, axis=0), axis=1))][-1]

    def normal(q):
        t = unit(curve(q, 1))
        return np.stack([t[..., 1], -t[..., 0]], -1)*NORMAL_SIGN

    def reach(q):
        p, n = curve(q), normal(q)
        # Sortie du manche : plan de collage ou table et éclisse.
        a = -(p[..., 1]-g(p[..., 0]))/(n[..., 1]+NECK_SLOPE*n[..., 0])
        b = (750-p[..., 0])/np.minimum(n[..., 0], -1e-6)
        a = np.where(a > 0, a, 1e9)
        return np.minimum(a, b)

    def surface(q, a):
        p, n = curve(q), normal(q)
        far = reach(q)
        k = smooth((q-bend+6)/62)
        deep = mix(np.minimum(far, 24.3)*.985, 17, k)
        round_ = np.clip(a, 0, 1)
        delta = np.where(a <= 1, deep*(1-np.cos(round_*np.pi/2)), deep+(np.maximum(far, deep)-deep)*(a-1))
        yz = p+n*delta[..., None]
        depth = g(yz[..., 0])-yz[..., 1]
        u = (yz[..., 0]-NUT_Y)/np.cos(beta)
        w = (half_width(np.clip(-u, 0, 300))-.25)*mix(1, .605, smooth((depth-24)/118))
        x = w*np.sin(round_*np.pi/2)**.93
        return np.stack([x, yz[..., 0], yz[..., 1]], -1)

    qs = np.r_[np.linspace(0, bend-8, 16), np.linspace(bend-8, bend+66, 22)[1:], np.linspace(bend+66, total, 9)[1:]]
    aa = np.r_[np.linspace(0, 1, 11), 1.2, 1.5, 1.8, 2]
    for sx in (-1, 1):
        f = lambda q, a: surface(q, a)*(sx, 1, 1)
        eps = 2e-4
        qg, ag = np.meshgrid(qs, aa, indexing='ij')
        p = f(qg, ag)
        qe, ae = eps*total, eps
        n = np.cross(f(np.clip(qg+qe, 0, total), ag)-f(np.clip(qg-qe, 0, total), ag),
                     f(qg, np.clip(ag+ae, 1e-3, 1))-f(qg, np.clip(ag-ae, 1e-3, 1)-1e-9))
        flat = ag > 1
        if flat.any():
            m = np.cross(f(np.clip(qg+qe, 0, total), ag)-f(np.clip(qg-qe, 0, total), ag),
                         f(qg, np.clip(ag+.02, 1, 2))-f(qg, np.clip(ag-.02, 1, 2)))
            n = np.where(flat[..., None], m, n)
        n = unit(n)
        if np.median(n[..., 0]*sx) < 0:
            n = -n
        n[:, 0, 0] = 0
        n = unit(n)
        uv = np.stack([.55+p[..., 0]/UV_SPAN+(p[..., 2]-60)/UV_SPAN*.6, p[..., 1]/UV_SPAN], -1)
        # Bois presque nu sous la main, vernis fondu vers le talon.
        k = smooth((qs-bend-4)/34)[:, None, None]
        near = smooth((14-qs)/16)[:, None, None]
        tint = mix(RAW_NECK, VARNISH*.95, np.maximum(k, near))
        maple.grid(p, n, uv, np.broadcast_to(tint, p.shape))


NORMAL_SIGN = 1


def button():
    """Bouton du dos, dans le prolongement exact du bord de la table du dos."""
    w, top = 15.2, 780.0
    a = np.linspace(0, np.pi, 25)
    path = np.vstack([[(w, 752.5)], np.stack([w*np.cos(a), top-w+w*np.sin(a)*1.0], 1), [(-w, 752.5)]])
    n = np.vstack([[(1, 0)], np.stack([np.cos(a), np.sin(a)], 1), [(-1, 0)]])
    rows, ns = [], []
    for t in np.linspace(0, np.pi/2, 4):
        rows.append(np.column_stack([path-n*1.7*(1-np.sin(t)), np.full(len(n), -1.7*(1-np.cos(t)))]))
        ns.append(np.column_stack([n*np.sin(t), np.full(len(n), np.cos(t))]))
    for t in np.linspace(0, np.pi/2, 6):
        rows.append(np.column_stack([path-n*2.5*(1-np.cos(t)), np.full(len(n), -2.5-2.5*np.sin(t))]))
        ns.append(np.column_stack([n*np.cos(t), np.full(len(n), -np.sin(t))]))
    rows = np.array(rows)
    back.grid(rows, np.array(ns), plate_uv(rows))
    pts, tri = fill([rows[-1][:, :2]])
    p = np.column_stack([pts, np.full(len(pts), -5.)])
    back.add(p, (0, 0, -1), tri, plate_uv(p))


# --- Tête --------------------------------------------------------------------

EYE = np.array([158.0, -25.0])       # œil de la volute (u, v)
TURNS = 2*np.pi*2.80
spiral_r = lambda f: 40*np.exp(-.60*np.asarray(f)/(2*np.pi))
spiral = lambda f, r=None: EYE+np.stack([np.sin(f), -np.cos(f)], -1)*np.asarray(spiral_r(f) if r is None else r)[..., None]


class Head:
    """Cheviller et volute : une bande qui suit le dos du cheviller puis s'enroule."""

    def __init__(self):
        outer = [(-5, -20.5), (5, -24.5), (18, -33.5), (42, -44.5), (72, -53), (100, -58.8), (122, -62.0), (137, -63.8)]
        inner = [(-5, 0), (5, .3), (20, -1), (45, -7.5), (74, -16.5), (100, -26), (122, -34.3)]
        inner.append(tuple(spiral(np.radians(318))))
        f = np.r_[np.radians(-12), np.arange(0, TURNS-.05, np.radians(12)), TURNS]
        self.f0 = f[0]
        next_r = np.where(f+2*np.pi < TURNS, spiral_r(f+2*np.pi), spiral_r(TURNS))
        o = np.vstack([outer, spiral(f)])
        i = np.vstack([inner, spiral(f, next_r)])
        s = np.r_[0, np.cumsum(np.maximum(np.linalg.norm(np.diff(o, axis=0), axis=1), 1.2))]
        self.station = s
        self.o = CubicSpline(s, o)
        self.i = CubicSpline(s, i)
        self.length = s[-1]
        k = len(outer)
        self.angle = PchipInterpolator(np.r_[0, s[k:]], np.r_[-3, f])
        self.spiral_start = s[k]
        self.width = PchipInterpolator(
            np.r_[s[:k], np.interp(np.radians([20, 90, 180, 270, 360, 450, 540, 630, 720, 810, 900]), f, s[k:]), s[-1]],
            np.r_[16.0, 20.6, 22.6, 21.8, 19.8, 17.7, 16.3, 15.5, 14.9, 14.7, 16.0, 18.4, 20.8, 23.0, 25.2, 27.2, 29.0, 30.6, 32.0, 33.6])
        self.round = PchipInterpolator([0, s[1], s[2], s[3], s[4], s[-1]], [13.5, 8, 3.4, 2.4, 1.8, 1.2])
        self.flute = PchipInterpolator([0, s[2], s[4], s[6], s[k+8], s[k+20], s[-1]], [0, .7, 1.9, 2.8, 3.0, 2.6, 2])
        self.dip = PchipInterpolator([0, s[5], s[k+4], s[k+14], s[-1]], [0, 0, 1.0, 2.0, 1.4])
        self.end = s[k-1]-3.0                                   # fin de la mortaise
        self.begin = s[1]+9.5

    def inward(self, p):
        t = unit(self.o(p, 1))
        n = np.stack([-t[..., 1], t[..., 0]], -1)
        return n*HEAD_SIGN

    def back(self, p, q):
        """Dos creusé de deux gouges de part et d'autre d'une arête."""
        w, r = self.width(p), self.round(p)
        x = q*(w-r)
        e = self.flute(p)*np.sin(np.pi*np.clip(q, 0, 1)**.9)
        uv = self.o(p)+self.inward(p)*e[..., None]
        return np.concatenate([x[..., None], uv], -1)

    def face(self, p, s):
        w, r = self.width(p), self.round(p)
        a, b = self.o(p)+self.inward(p)*r[..., None], self.i(p)
        uv = a+(b-a)*np.asarray(s)[..., None]
        x = w-self.dip(p)*np.sin(np.pi/2*np.clip(s, 0, 1))**1.4
        return np.concatenate([x[..., None], uv], -1)


HEAD_SIGN = 1


def head_uv(p, along):
    """Fil dans la longueur du manche ; ondes en travers."""
    return np.stack([.8+(p[..., 0]*.7+p[..., 2])/UV_SPAN, along/UV_SPAN+.01], -1)


def head():
    h = Head()
    k = h.spiral_start
    pegbox = np.linspace(0, k, 34)
    f = h.angle(k)+np.cumsum(np.r_[0, np.interp(np.arange(400), [0, 60, 90], np.radians([6.5, 8, 12]))])
    f = f[f < TURNS-.06]
    turns = np.interp(f, h.angle(h.station), h.station)
    grow = h.station[8:]
    turns = np.interp(np.r_[f[1:], TURNS], np.r_[h.angle(k), h.angle(grow[1:])], np.r_[k, grow[1:]])
    ps = np.r_[pegbox, turns]
    ink = VARNISH_DARK*.62
    eps = 1e-3

    def normals(fn, pg, qg, lo, hi, toward):
        a, b = np.clip(pg+eps*5, 0, h.length), np.clip(pg-eps*5, 0, h.length)
        n = unit(np.cross(fn(a, qg)-fn(b, qg), fn(pg, np.clip(qg+eps, lo, hi))-fn(pg, np.clip(qg-eps, lo, hi))))
        return np.where((n*toward).sum(-1, keepdims=True) < 0, -n, n)

    def emit(points, ns, tint, along=None):
        for sx in (-1, 1):
            m = np.array([sx, 1, 1])
            uv = head_uv(points*m, points[..., 1] if along is None else along)
            maple.grid(NECK.point(points*m), NECK.vector(ns*m), uv, tint)

    # Dos : complet jusqu'à la mentonnière, puis seulement la paroi au-dessus du tour précédent.
    hidden = 2*np.pi-np.radians(26)
    for rows, wall in ((ps[h.angle(ps) <= hidden+.16], False), (ps[h.angle(ps) >= hidden-.01], True)):
        qg0 = np.linspace(0, 1, 6 if wall else 13)
        pg, qg = np.meshgrid(rows, qg0, indexing='ij')
        fn = h.back
        if wall:
            before = np.interp(h.angle(rows)-2*np.pi, h.angle(h.station), h.station)
            low = (h.width(before)-h.dip(before)-.6)/(h.width(rows)-h.round(rows))
            qg = low[:, None]+(1-low[:, None])*qg0
            pts = h.back(pg, np.ones_like(qg))
            pts[..., 0] = qg*(h.width(pg)-h.round(pg))
            inw = h.inward(pg)
            ns = np.concatenate([np.zeros(pg.shape+(1,)), -inw], -1)
        else:
            pts = fn(pg, qg)
            inw = h.inward(pg)
            ns = normals(fn, pg, qg, 0, 1, np.concatenate([np.zeros(pg.shape+(1,)), -inw], -1))
        shade = mix(VARNISH_DARK*.95, VARNISH, (1-np.abs(2*np.clip(qg, 0, 1)-1)[..., None]**4)*.55)
        emit(pts, ns, shade, along=pg)
        n_back = ns[:, -1]
        # Arête : quart de rond entre le dos et la joue.
        p0, p1 = h.back(rows, np.ones(len(rows))), h.face(rows, np.zeros(len(rows)))
        inw = h.inward(rows)
        r = h.round(rows)
        t = np.linspace(0, np.pi/2, 6)
        arc, an = [], []
        for a in t:
            x = h.width(rows)-r+r*np.sin(a)
            uv = h.o(rows)+inw*(r*(1-np.cos(a)))[:, None]
            arc.append(np.column_stack([x, uv]))
            an.append(np.column_stack([np.full(len(rows), np.sin(a)), -inw*np.cos(a)]))
        arc, an = np.array(arc).transpose(1, 0, 2), np.array(an).transpose(1, 0, 2)
        an[:, 0] = n_back
        worn = np.where(rows[:, None, None] < h.station[3], VARNISH, mix(ink, VARNISH, .55))
        emit(arc, an, np.broadcast_to(worn, arc.shape), along=np.broadcast_to(rows[:, None], arc.shape[:2]))
    # Joues et faces des tours.
    sg = np.array([0, .12, .3, .5, .7, .88, 1])
    pg, qg = np.meshgrid(ps, sg, indexing='ij')
    side = np.broadcast_to(np.array([1., 0, 0]), pg.shape+(3,))
    pts = h.face(pg, qg)
    ns = normals(h.face, pg, qg, 0, 1, side)
    crease = np.where(pg > h.spiral_start, smooth((qg-.45)/.55), 0)[..., None]
    emit(pts, ns, mix(VARNISH, VARNISH_DARK, crease*.8+.1))
    # Œil : cylindre bas, bord adouci, face à peine bombée.
    r, w = float(spiral_r(TURNS)), float(h.width(h.length))
    base = float(h.width(np.interp(TURNS-2*np.pi, h.angle(h.station), h.station)))-3
    for sx in (-1, 1):
        lathe(maple, NECK.point((0, *EYE)), (sx, 0, 0), [(r, base), (r, w-.2), (r-1.2, w+.7), (.01, w+1.6)], 40, [0, .9, 1.5, 0],
              tint=mix(VARNISH, VARNISH_DARK, .25), uv=np.full((41*len(fillet([(r, base), (r, w-.2), (r-1.2, w+.7), (.01, w+1.6)], [0, .9, 1.5, 0], 3, False)[0]), 2), .31))
    # Mortaise.
    wall = lambda p: 7.6-1.2*np.clip(p/h.spiral_start, 0, 1)
    rows = np.linspace(h.begin, h.end, 26)
    c = 1.0
    x_out, x_in = h.width(rows), h.width(rows)-wall(rows)
    top, bottom = h.i(rows), h.o(rows)+h.inward(rows)*9.5
    t_front = unit(h.i(rows, 1))
    up = np.stack([-t_front[:, 1], t_front[:, 0]], -1)
    up = np.where((up[:, 1:] < 0), -up, up)
    col = lambda x, uv: np.column_stack([x, uv])
    lip = [(x_out, top, (1, 0)), (x_out-c*.3, top+up*c*.7, (.7, .7)), (x_out-c, top+up*c, (0, 1)),
           (x_in+c, top+up*c, (0, 1)), (x_in+c*.3, top+up*c*.7, (-.7, .7)), (x_in, top, (-1, 0))]
    pts = np.array([col(x, uv) for x, uv, _ in lip]).transpose(1, 0, 2)
    ns = np.array([np.column_stack([np.full(len(rows), a), up*b]) for _, _, (a, b) in lip]).transpose(1, 0, 2)
    emit(pts, ns, VARNISH*.95)
    deep = np.array([col(x_in, top+(bottom-top)*k) for k in (0, .15, .4, .7, 1)]).transpose(1, 0, 2)
    shade = np.array([.62, .40, .26, .18, .13])[None, :, None]*np.array([.8, .55, .4])
    emit(deep, np.broadcast_to((-1., 0, 0), deep.shape), np.broadcast_to(shade, deep.shape))
    floor = np.array([col(x_in*k, bottom) for k in (0, .5, 1)]).transpose(1, 0, 2)
    n = np.column_stack([0*rows, h.inward(rows)])[:, None]
    emit(floor, np.broadcast_to(n, floor.shape), np.array([.11, .07, .045]))
    for p, s in ((h.begin, 1), (h.end, -1)):
        x, a, b = h.width(p)-wall(p), h.i(p), h.o(p)+h.inward(p)*9.5
        t = unit(h.i(p, 1))*s
        q = np.array([[[-x, *(a+(b-a)*k)], [x, *(a+(b-a)*k)]] for k in (0, .5, 1)])
        maple.grid(NECK.point(q), NECK.vector((0, *t)), None, np.array([.25, .15, .09]))
    # Plein bois entre le sillet et la mortaise.
    rows = np.linspace(0, h.begin, 6)
    q = np.array([[[-w, *i], [w, *i]] for w, i in zip(h.width(rows), h.i(rows))])
    maple.grid(NECK.point(q), V, None, VARNISH*.9)
    return h


def peg(h, u, side, angle, note):
    """Cheville en ébène : fût conique, collet mouluré, tête plate et son bouton."""
    p = float(np.interp(u, h.o(h.station[:8])[:, 0], h.station[:8]))
    o, i = h.o(p), h.i(p)
    c = o+(i-o)*.54
    w = float(h.width(p))
    axis = np.array([side, 0., 0.])
    origin = NECK.point((0, *c))
    r0, r1 = 6.9, 5.3
    lathe(ebony, origin, axis, [(.01, -w-3.4), (r1-1, -w-3.0), (r1, -w-1.8), (r0, w+7)], 24, [0, .6, .8, 0])
    k = w+7
    lathe(ebony, origin, axis, [(r0, k), (r0+1.9, k+.2), (r0+2.1, k+1.8), (r0+.5, k+2.8), (r0+1.5, k+4.4),
                                (r0+.4, k+6.2), (5.2, k+9), (4.8, k+13), (5.2, k+17)], 24, [0, .5, .7, .5, .9, .5, 2, 2, 0], steps=3)
    # Tête : sections aplaties, du collet vers l'extérieur.
    a = np.array([0, .12, .28, .46, .64, .80, .92, 1.0])
    wide = PchipInterpolator(a, [4.8, 8.4, 13.4, 15.4, 14.6, 11.2, 6.6, .02])
    thin = PchipInterpolator(a, [4.8, 4.9, 4.2, 3.7, 3.7, 3.9, 3.4, .02])
    ax = NECK.vector((0, np.cos(angle), np.sin(angle)))
    ay = np.cross(axis, ax)
    long = 29.0

    def f(s, q):
        ca, sa = np.cos(q), np.sin(q)
        x = np.sign(ca)*np.abs(ca)**.86*wide(s)
        y = np.sign(sa)*np.abs(sa)**1.0*thin(s)
        return origin+axis*(k+14+s*long)[..., None]+ax*x[..., None]+ay*y[..., None]

    ss = np.r_[0, .06, .14, .24, .35, .47, .59, .70, .80, .88, .94, .98, .999]
    qq = np.linspace(0, 2*np.pi, 25)
    pts, ns = param(f, ss, qq, origin+axis*(k+14+long*.5), eps=1e-4)
    ns[:, -1] = ns[:, 0] = unit(ns[:, 0]+ns[:, -1])
    ebony.grid(pts, ns)
    tip = origin+axis*(k+14+long-.7)
    lathe(ebony, tip, axis, [(2.0, 0), (2.7, 1.2), (2.2, 3.1), (.01, 3.7)], 12, [0, .9, 1.2, 0])
    # Corde : du sillet au fût, puis quelques spires serrées vers la joue.
    j = 'CGDA'.index(note)
    d = GAUGE[j]
    r = 6.2+d/2
    x0 = side*(w-17.5)
    n = 5
    t = np.linspace(0, 2*np.pi*n, 14*n+1)
    front = NECK.vector((0, 0, 1)); up = NECK.vector((0, 1, 0))
    start = nut_point(j)+NECK.vector((0, 5, -.1))
    lead = np.linspace(0, 1, 5)[:-1, None]
    coil = origin+np.outer(np.cos(t), front)*r+np.outer(np.sin(t), up)*r
    coil[:, 0] = x0+side*d*1.06*t/(2*np.pi)
    path = np.vstack([nut_point(j), start*(1-lead)+coil[0]*lead, coil])
    silk = {'C': (.10, .012, .016), 'G': (.10, .012, .016), 'D': (.10, .012, .016), 'A': (.10, .012, .016)}[note]
    tube(felt, path, d/2*1.02, 6, tint=silk)


# --- Montage : chevalet, cordier, pique ---------------------------------------

def nut_point(j):
    x = NUT_X[j]
    v = float(crown(0))-(BOARD_R-np.sqrt(BOARD_R**2-x*x))+1.15+GAUGE[j]/2-.35
    return NECK.point((x, 0, v))


def bridge_point(j):
    x = BRIDGE_X[j]
    return np.array([x, BRIDGE_Y, BRIDGE_TOP-x*x/(2*64)+GAUGE[j]/2-.4])


class BridgeFrame:
    """(x, hauteur, épaisseur) vers la caisse : pieds épousant la voûte, dessus aminci."""

    def __init__(self):
        self.crown = Z_TOP+float(S.plate_height(np.array([[0, BRIDGE_Y]]), 'top')[0][0])

    def point(self, p):
        p = np.asarray(p, float)
        x, h, e = p[..., 0], p[..., 1], p[..., 2]
        thick = mix(5.6, 1.45, np.clip(h/90, 0, 1)**.85)
        y = BRIDGE_Y+np.where(e > 0, thick*.8, -thick*1.05)*np.abs(e)*1.0+(h/90)*-1.0
        foot = S.plate_height(np.stack([x, np.full_like(x, BRIDGE_Y)], -1), 'top')[0]+Z_TOP-self.crown
        return np.stack([x, y, self.crown-.3+h+foot*(1-smooth(h/16))], -1)

    def vector(self, v):
        v = np.asarray(v, float)
        return np.stack([v[..., 0], v[..., 2], v[..., 1]+.05*np.abs(v[..., 2])], -1)


def bridge():
    top = BRIDGE_TOP-(BridgeFrame().crown-.3)
    arc = lambda x: top-x*x/(2*64)
    right = [
        # dessus, épaule, tête, puis l'entaille du rein, la hanche, la jambe et le pied
        (31.5, arc(31.5)), (33.4, arc(31.5)-2.2), (34.4, 76), (36.6, 70), (39.4, 65.5), (40.6, 62.4), (39.4, 59.6), (36, 58.6),
        (31.5, 60.0), (27.0, 62.6), (22.8, 62.4), (19.8, 59.0), (19.3, 54.4), (21.6, 50.4), (26, 48.6), (31, 49.4), (35.6, 50.2),
        (38.8, 48.2), (39.8, 44.6), (39.0, 40), (37.4, 33), (36.6, 25), (37.2, 17.5), (39.6, 11.5), (43.6, 8.2), (46.4, 6.0),
        (47.2, 3.0), (47.0, 0)]
    left_in = [(21.4, 0), (21.6, 3.4), (24.2, 7.0), (27.0, 11), (28.0, 17), (27.4, 24), (24.4, 31), (19, 36.4), (12.6, 38.6),
               (7.6, 37.2), (4.2, 34.0), (0, 32.6)]
    curve = lambda pts: S.catmull([(*p, 0) for p in pts], len(pts)*4)[:, :2]
    head_ = np.stack([np.linspace(0, 30.8, 14), arc(np.linspace(0, 30.8, 14))], 1)
    foot = np.stack([np.linspace(47.0, 21.4, 7)[1:-1], np.zeros(5)], 1)
    half = np.vstack([head_, curve(right), foot, curve(left_in)])
    loop = np.vstack([half, half[-2:0:-1]*(-1, 1)])
    loop = loop[np.linalg.norm(loop-np.roll(loop, 1, 0), axis=1) > .15]
    # Cœur : lobes hauts, pointe basse et sa petite goutte.
    heart = [(0, 72.4), (2.6, 74.8), (6.4, 75.6), (10.0, 73.4), (11.2, 69), (9.6, 63.6), (6.0, 58.6), (3.4, 54.6), (3.6, 51.2),
             (4.4, 48.2), (2.8, 45.6), (0, 44.8)]
    h = curve(heart)
    heart = np.vstack([h, h[-2:0:-1]*(-1, 1)])
    uv = lambda p: np.stack([.1+p[..., 1]/UV_SPAN, .4+p[..., 0]/UV_SPAN], -1)
    slab(raw, [loop, heart], -1, 1, BridgeFrame(), .09, 2, (.56, .385, .205), uv, sharp=50)


TAIL_SLOPE = .285
tau = np.arctan(TAIL_SLOPE)
TAIL_TOP = 118.0                     # distance chevalet-cordier
TAIL_LENGTH = 228.0
TAIL = Frame(np.array([0, BRIDGE_Y, BRIDGE_TOP-1.5])+TAIL_TOP*np.array([0, -np.cos(tau), -np.sin(tau)]),
             (1, 0, 0), (0, -np.cos(tau), -np.sin(tau)), (0, -np.sin(tau), np.cos(tau)))
TAIL_X = (-17.4, -5.8, 5.8, 17.4)
TAIL_R = 62.0
tail_level = lambda x: -3.4-np.asarray(x)**2/(2*TAIL_R)


def tailpiece():
    half = [(0, 0), (12, .4), (22, 2.2), (27.6, 6.6), (29.2, 13), (28.6, 24), (26.4, 60), (22.8, 120), (19.4, 180), (18.0, 206),
            (16.0, 219), (10.6, 226.4), (0, 228)]
    c = S.catmull([(*p, 0) for p in half], 64)[:, :2]
    loop = np.vstack([c, c[-2:0:-1]*(-1, 1)])
    lift = lambda xy: (tail_level(xy[:, 0]), np.column_stack([-xy[:, 0]/TAIL_R, 0*xy[:, 0]]))
    slab(ebony, [loop], -13.5, 0, TAIL, 1.6, 4, lift=lift)
    # Filet de tête, sur lequel passent les cordes.
    x = np.linspace(-26.6, 26.6, 19)
    tube(ebony, TAIL.point(np.column_stack([x, 8+x*x/260, tail_level(x)+.6])), 1.9, 10, caps=True)
    for j, x in enumerate(TAIL_X):
        # Tendeur : corps, levier, vis moletée.
        top = float(tail_level(x))
        f = Frame(TAIL.point((x, 0, top)), TAIL.m[0]+TAIL.m[2]*(-x/TAIL_R), TAIL.m[1], TAIL.m[2]+TAIL.m[0]*(x/TAIL_R))
        box(steel, (-3.0, 3.0), (12, 37), (-.4, 1.5), .5, f, 1.6, STEEL)
        box(steel, (-1.7, 1.7), (14, 33), (1.3, 3.9), .6, f, 1.0, STEEL)
        for s in (-1, 1):
            box(steel, sorted((s*.75, s*2.2)), (12.4, 16.5), (1.0, 6.4), .4, f, .6, STEEL)
        lathe(steel, f.point((0, 31, 3)), f.m[2], [(1.5, 0), (1.5, 6)], 10, .2, tint=STEEL)
        n = 20
        a = np.arange(2*n+1)*np.pi/n
        r = 4.3-.28*(np.arange(2*n+1) % 2)
        ring = np.stack([r*np.cos(a), 31+r*np.sin(a)], 1)[:-1]
        slab(steel, [ring], 8.6, 13.4, f, .5, 2, STEEL, sharp=80)
        # Corde du chevalet au levier : trame visible puis garniture de soie et boule.
        a, b = bridge_point(j), f.point((0, 14.8, 5.0))
        d = GAUGE[j]
        tube(steel, [a, a+(b-a)*.62], d/2, 8, tint=string_tint(j))
        tube(felt, [a+(b-a)*.615, b], d/2*1.12, 8, tint=(.10, .012, .016))
        lathe(steel, f.point((-2.4, 16.6, 5.0)), f.m[0], [(.01, 0), (1.9, .5), (1.9, 4.3), (.01, 4.8)], 12, [0, .5, .5, 0], tint=(.75, .58, .30))
    # Sillet de table et attache.
    o, _ = fillet([(-.6, Z_TOP+1), (10, Z_TOP+1), (10, Z_TOP+7.2), (5, Z_TOP+9.4), (-.6, Z_TOP+7.4)], [.95, .95, 1.2, 4, 2.4], 5)
    slab(ebony, [o], -19, 19, Frame((0, 0, 0), (0, 1, 0), (0, 0, 1), (1, 0, 0)), .8, 3)
    for s in (-1, 1):
        a = TAIL.point((s*6, TAIL_LENGTH-4, -8.0))
        path = np.array([a, (s*6.2, 10, Z_TOP+10.6), (s*6.2, 4.5, Z_TOP+10.8), (s*6.2, -1.2, Z_TOP+8.4), (s*6.4, -2.4, Z_TOP+3),
                         (s*8, -2.3, 95), (s*10.5, -1.6, 72), (s*11.2, -1.0, 59), (s*8.4, -.8, 51), (0, -.8, 47.6)])
        q = CubicSpline(np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))**.8], path)
        tube(ebony, q(np.linspace(0, q.x[-1], 46)), 1.45, 8)


def string_tint(j):
    return [(.30, .30, .29), (.34, .34, .33), (.42, .42, .41), (.48, .48, .47)][j]


def endpin():
    y, z = 3.4, PIN[1]
    lathe(ebony, (0, y, z), (0, -1, 0), [(14.5, 0), (14.5, 5.5), (12, 8.2), (12.6, 11), (11.2, 22), (8.5, 25.5), (5, 26)], 32,
          [0, 1.6, 1.4, 1, 1.4, 1.5, 0], steps=4)
    lathe(steel, (0, y-15, z), (0, 0, 1), [(2.2, 10), (2.2, 15), (4.8, 15.4), (4.8, 22), (.01, 22.6)], 16, [0, .2, .4, .9, 0], tint=STEEL)
    lathe(steel, (0, y, z), (0, -1, 0), [(7.4, 25), (7.4, 29), (5.2, 30)], 24, [0, .6, 0], tint=SILVER)
    end = y-PIN[0]
    lathe(steel, (0, y, z), (0, -1, 0), [(4.0, 24), (4.0, end-24)], 20, tint=(.80, .81, .83))
    lathe(felt, (0, y, z), (0, -1, 0), [(4.0, end-31), (5.4, end-30.6), (5.6, end-22), (8.6, end-19), (8.6, end-10), (4.6, end), (.01, end)], 24,
          [0, .5, 2, 1.2, 2, 1.5, 0], tint=(.012, .012, .013))


# --- Archet --------------------------------------------------------------------

BOW_X, BOW_TOP, BOW_Z = 300.0, 905.0, 62.0
BOW_TURN = np.radians(30)            # la mèche se présente un peu de face


def bow():
    """s part du bouton, t va du bois vers la mèche. Écrit à part, dans son propre repère."""
    c, d = np.cos(BOW_TURN), np.sin(BOW_TURN)
    f = Frame((BOW_X, BOW_TOP, BOW_Z), (0, -1, 0), (c, 0, d), (-d, 0, c))
    wood = np.array([.185, .050, .015])
    sag = lambda s: 9.5*np.sin(np.pi*np.clip((s-70)/620, 0, 1))**1.15
    s = np.linspace(14, 694, 44)
    r = np.interp(s, [0, 110, 420, 700], [4.35, 4.3, 3.75, 2.75])
    # Fût octogonal : huit pans plats.
    slope = np.gradient(sag(s), s)
    for k in range(8):
        a = (np.array([k-.5, k+.5]))*np.pi/4
        m = k*np.pi/4
        q = np.stack([np.stack([s, sag(s)+r/np.cos(np.pi/8)*np.cos(x), r/np.cos(np.pi/8)*np.sin(x)], 1) for x in a], 1)
        n = np.stack([-slope*np.cos(m), np.full(len(s), np.cos(m)), np.full(len(s), np.sin(m))], 1)
        uv = np.stack([np.full(q.shape[:2], .47)+a*.012, q[..., 0]/UV_SPAN*.10], -1)
        maple.grid(f.point(q), f.vector(np.repeat(n[:, None], 2, 1)), uv, wood)
    # Tête en hachette et sa plaque.
    y0 = float(sag(690))
    tip = S.catmull([(p[0], p[1], 0) for p in [(668, 3.4+y0), (678, 5.0+y0), (683.5, 9.6), (686.5, 16), (688, 21.8)]], 12)[:, :2]
    nose = S.catmull([(p[0], p[1], 0) for p in [(712.5, 21.8), (707.5, 15.5), (702.5, 7.5), (698.5, 1.0), (693, -2.6), (680, -3.0)]], 16)[:, :2]
    loop = np.vstack([tip, nose])
    slab(maple, [loop], -4.6, 4.6, f, 2.0, 4, wood, lambda p: np.stack([.47+p[..., 1]/UV_SPAN, p[..., 0]/UV_SPAN*.10], -1), sharp=50)
    plate_, _ = fillet([(687.6, 21.6), (713.4, 21.6), (714.6, 23.4), (687.6, 23.4)], .5, 3)
    slab(raw, [plate_], -4.5, 4.5, f, .4, 2, (.80, .74, .62))
    # Mèche : ruban plat, à peine bombé.
    ivory = (.78, .69, .52)
    ss = np.linspace(80, 690, 12)
    zz = np.linspace(-1, 1, 9)
    for side in (-1, 1):
        q = np.array([[(a, 22.4+(24.6-22.4)*(1-(a-80)/610)+side*.5*(1-z*z)+side*.25, z*mix(5.8, 4.4, (a-80)/610)) for z in zz] for a in ss])
        n = np.array([[(0, side, z*.7) for z in zz] for _ in ss])
        raw.grid(f.point(q), f.vector(n), None, ivory)
    # Hausse.
    frog = np.vstack([[(24, 4.1), (75.5, 4.1)], S.catmull([(75.5, 6.5, 0), (71.5, 9.5, 0), (69.8, 14, 0), (71.5, 18.6, 0), (76.5, 20.6, 0)], 12)[:, :2],
                      [(77, 25.4), (24, 25.4)], S.catmull([(23.6, 23, 0), (25.2, 15, 0), (24, 6, 0)], 6)[:, :2]])
    slab(ebony, [frog], -6.4, 6.4, f, .9, 3, sharp=50)
    collar, _ = fillet([(64, 18.6), (78, 19.8), (78, 26.2), (64, 26.2)], .7, 3)
    slab(steel, [collar], -7.0, 7.0, f, .7, 3, SILVER)
    slide, _ = fillet([(26, 25.2), (63.5, 25.2), (63.5, 26.1), (26, 26.1)], .2, 2)
    slab(raw, [slide], -4.6, 4.6, f, .2, 1, (.66, .70, .68))
    heel, _ = fillet([(23.0, 19), (27, 19), (27, 26.4), (23.0, 26.4)], .5, 2)
    slab(steel, [heel], -6.6, 6.6, f, .5, 2, SILVER)
    c = f.point((47, 14.6, 0))
    for sz in (-1, 1):
        lathe(steel, c, f.vector((0, 0, sz)), [(5.3, 6), (5.3, 6.75), (4.2, 6.75), (4.2, 6.6)], 28, .15, 2, SILVER)
        lathe(raw, c, f.vector((0, 0, sz)), [(4.25, 6.3), (4.25, 6.68), (.01, 6.72)], 28, 0, 1, (.70, .76, .74))
    # Bouton argent et ébène, garniture de trait filé et cuir.
    axis = f.m[0]
    o = f.point((0, 0, 0))
    lathe(steel, o, axis, [(.01, 0), (3.9, .2), (4.6, 1), (4.6, 4.6), (4.3, 5)], 24, [0, .5, .4, .4, 0], tint=SILVER)
    lathe(ebony, o, axis, [(4.3, 4.9), (4.5, 5.2), (4.5, 10.8), (4.3, 11)], 24, .15, tint=1)
    lathe(steel, o, axis, [(4.3, 10.8), (4.6, 11), (4.6, 15), (4.2, 15.6)], 24, .3, tint=SILVER)
    q = np.linspace(80, 160, 9)
    tube(steel, f.point(np.column_stack([q, sag(q), 0*q])), 4.8, 16, tint=(.52, .50, .46))
    q = np.linspace(77, 101, 9)
    tube(felt, f.point(np.column_stack([q, sag(q), 0*q])), [4.9, 5.45, 5.6, 5.6, 5.6, 5.6, 5.6, 5.4, 4.9], 14, tint=(.030, .016, .010))


# --- Assemblage -------------------------------------------------------------------

def orient():
    """Choisit une fois pour toutes le côté des normales des deux tracés de profil."""
    global HEAD_SIGN
    h = Head()
    if (h.inward(np.array([h.station[4]]))@(h.i(h.station[4])-h.o(h.station[4])))[0] < 0:
        HEAD_SIGN = -1


def to_group(p, vector=False):
    p = np.asarray(p, float)
    x, y, z = p[..., 0], p[..., 1], p[..., 2]
    if not vector:
        y, z = y-PIN[0], z-PIN[1]
    c, s = np.cos(TILT), np.sin(TILT)
    q = np.stack([x, y*c+z*s, -y*s+z*c], -1)
    return q if vector else (q+(0, FOOT[0], FOOT[1]))/1000


def export(name, place):
    """Une géométrie par matière, avec son occlusion."""
    parts, total = {}, 0
    for b in batches:
        if not b.count:
            continue
        p, n, uv, c, f = b.arrays()
        parts[b.name] = [place(p), place(n, True), uv if b.name in ('Table', 'Back', 'Maple', 'Raw') else None,
                         np.column_stack([c, np.ones(len(c))]), f]
        total += len(f)
    if '--brouillon' not in sys.argv:
        with tempfile.TemporaryDirectory() as tmp:
            data = {f'{k}_{part}': v[i] for k, v in parts.items() for i, part in ((0, 'p'), (1, 'n'), (4, 'f'))}
            np.savez(f'{tmp}/mesh.npz', **data)
            subprocess.run(['blender', '-b', '--factory-startup', '--python-exit-code', '1', '-P',
                            str(Path(__file__).with_name('occlusion.py')), '--', tmp], check=True, stdout=subprocess.DEVNULL)
            ao = np.load(f'{tmp}/ao.npz')
            for k, v in parts.items():
                v[3][:, 3] = ao[k]
    write_glb(out/name, parts, MATERIALS)
    every = np.vstack([v[0] for v in parts.values()])
    print(name, total, 'triangles,', every.min(0).round(3), every.max(0).round(3), (out/name).stat().st_size, 'octets')


if __name__ == '__main__':
    orient()
    holes = [F_HOLE, F_HOLE[::-1]*(-1, 1)]
    plate(table, 'top', holes)
    plate(back, 'back')
    for hole in holes:
        f_walls(hole)
    ribs()
    interior()
    fingerboard()
    neck()
    button()
    h = head()
    for u, side, angle, note in ((31, -1, .35, 'C'), (55, 1, 2.3, 'A'), (81, -1, 1.1, 'G'), (105, 1, .1, 'D')):
        peg(h, u, side, angle, note)
    bridge()
    tailpiece()
    endpin()
    export('cello.glb', to_group)
    for b in batches:
        b.__init__(b.name)
    bow()
    c, d = np.cos(BOW_TURN), np.sin(BOW_TURN)
    axes = np.array([(0, -1, 0), (c, 0, d), (-d, 0, c)])

    def to_bow(p, vector=False):
        """Couché le long de X, bouton à gauche, mèche vers +Y, centré."""
        return p@axes.T if vector else ((p-(BOW_X, BOW_TOP, BOW_Z))@axes.T-(350, 0, 0))/1000
    export('bow.glb', to_bow)
    print('Sillet', [nut_point(j).round(2).tolist() for j in range(4)])
    print('Chevalet', [bridge_point(j).round(2).tolist() for j in range(4)])
