"""Tracés plans du violoncelle : contour, voûtes, ouïes. Millimètres, repère de la caisse.

x vers la droite de qui regarde la table, y vers la tête (0 au bas de la caisse),
z vers l’avant (0 au joint du dos et des éclisses).
"""
import numpy as np
from scipy import ndimage, sparse
from scipy.interpolate import CubicSpline
from scipy.sparse.linalg import spsolve
from scipy.spatial import cKDTree
from matplotlib.path import Path as Polygon

LENGTH = 755
Z_TOP = 118.0                      # hauteur des éclisses : plan de joint de la table (dos en z = 0)
EDGE = 5.0                        # épaisseur au plus haut du bord
GORGE = 3.9                       # épaisseur au fond de la gorge
ARCH = {'top': 21.0, 'back': 22.0}


def bezier(*p, n=400):
    p = np.array(p, float)
    t = np.linspace(0, 1, n)[:, None]
    return (1-t)**3*p[0] + 3*(1-t)**2*t*p[1] + 3*(1-t)*t*t*p[2] + t**3*p[3]


def unit(v):
    v = np.asarray(v, float)
    return v/np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def smooth_curve(points, sigma):
    """Rééchantillonne puis lisse le cap : la courbure devient continue, les bouts restent fixes."""
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(points, axis=0), axis=1))]
    n = int(s[-1]/.25)+1
    even = np.linspace(0, s[-1], n)
    p = np.stack([np.interp(even, s, points[:, k]) for k in (0, 1)], 1)
    step = even[1]
    # Prolongement antisymétrique : ni les bouts ni leurs tangentes ne bougent.
    k = min(int(4*sigma/step), n-1)
    long = np.vstack([2*p[0]-p[k:0:-1], p, 2*p[-1]-p[-2:-k-2:-1]])
    q = ndimage.gaussian_filter1d(long, sigma/step, axis=0)[k:-k]
    return q


def pieces():
    """Demi-contour droit, du haut vers le bas : épaule, coin, C, coin, hanche."""
    tip = [(157, 489.5), (152.6, 481), (182.6, 332.2), (187.6, 323)]
    upper = np.vstack([bezier((0, 755), (100, 755), (170, 698), (170, 606)),
                       bezier((170, 606), (170, 566), (146, 542), (146, 514))[1:],
                       bezier((146, 514), (146, 502), (150.5, 495.5), tip[0])[1:]])
    waist = np.vstack([bezier(tip[1], (138, 487.5), (115, 474), (115, 414)),
                       bezier((115, 414), (115, 362), (143, 322), tip[2])[1:]])
    lower = np.vstack([bezier(tip[3], (181.5, 317.5), (177, 309), (177, 296)),
                       bezier((177, 296), (177, 262), (220, 226), (220, 160))[1:],
                       bezier((220, 160), (220, 66), (122, 0), (0, 0))[1:]])
    return [smooth_curve(upper, 7), np.array([tip[0], tip[1]]), smooth_curve(waist, 6),
            np.array([tip[2], tip[3]]), smooth_curve(lower, 7)]


def adaptive(p, deviation=.06, low=1.8, high=9):
    """Indices d'une polyligne dense, serrés là où elle tourne."""
    d = np.gradient(p, axis=0)
    h = np.unwrap(np.arctan2(d[:, 1], d[:, 0]))
    ds = np.linalg.norm(d, axis=1)
    k = np.abs(ndimage.gaussian_filter1d(np.gradient(h)/ds, 8))
    step = np.clip(np.sqrt(8*deviation/np.maximum(k, 1e-6)), low, high)
    run = np.r_[0, np.cumsum((ds/step)[1:])]
    count = int(np.ceil(run[-1]))
    return np.unique(np.searchsorted(run, np.linspace(0, run[-1], count+1)-1e-9).clip(0, len(p)-1))


class Outline:
    """Contour complet et ses parallèles, chaque sommet gardant son rang d'une parallèle à l'autre."""

    def __init__(self):
        half = pieces()
        self.parts = []                       # (points, normales sortantes)
        for p in half:
            t = unit(np.gradient(p, axis=0)) if len(p) > 2 else np.repeat(unit(p[1:]-p[:1]), 2, 0)
            if len(p) > 2:
                p, t = p[(i := adaptive(p))], t[i]
            self.parts.append((p, np.stack([-t[:, 1], t[:, 0]], 1)))
        for a, b in ((0, 0), (4, -1)):        # axe de symétrie : normale exactement verticale
            self.parts[a][1][b] = (0, 1 if a == 0 else -1)
        dense = np.vstack(half)
        fine = np.linspace(0, 1, 40)[:, None]
        dense = np.vstack([dense] + [half[i][0]+(half[i][1]-half[i][0])*fine for i in (1, 3)])
        self.tree = cKDTree(np.vstack([dense, dense*(-1, 1)]))
        self.polygon = Polygon(self.loop(0)[0])

    def loop(self, d):
        """Parallèle à la distance d vers l'intérieur : points, normales, abscisse curviligne."""
        off = [p-n*d for p, n in self.parts]
        ends = [None]*5
        for i in (1, 3):
            axis = off[i][1]-off[i][0]
            first = self.parts[i][0]
            alive = axis.dot(first[1]-first[0]) > 0
            before, after = off[i-1], off[i+1]
            if alive:
                a, ka = self.cross(before[::-1], off[i][0]-axis*3, off[i][1]+axis*3)
                b, kb = self.cross(after, off[i][0]-axis*3, off[i][1]+axis*3)
                if a is not None and b is not None and (b-a).dot(axis) > 0:
                    before[len(before)-ka-1:] = a
                    after[:kb+1] = b
                    off[i] = np.array([a, b])
                    continue
            hit, ka, kb = self.meet(before[::-1], after)
            before[len(before)-ka-1:] = hit
            after[:kb+1] = hit
            off[i] = np.array([hit, hit])
        points, normals = np.vstack(off), np.vstack([n for _, n in self.parts])
        # Moitié gauche, dans l'ordre qui referme la boucle (les deux sommets de l'axe sont uniques).
        points = np.vstack([points, points[-2:0:-1]*(-1, 1)])
        normals = np.vstack([normals, normals[-2:0:-1]*(-1, 1)])
        return points, normals

    @staticmethod
    def cross(line, a, b):
        """Premier passage d'une polyligne à travers la droite ab."""
        d = b-a
        side = d[0]*(line[:, 1]-a[1])-d[1]*(line[:, 0]-a[0])
        if abs(side[0]) < 1e-6*np.hypot(*d):
            return line[0], 0
        for k in range(min(len(line)-1, 40)):
            if side[k]*side[k+1] <= 0 and side[k] != side[k+1]:
                t = side[k]/(side[k]-side[k+1])
                return line[k]+(line[k+1]-line[k])*t, k
        return line[0], 0

    @staticmethod
    def meet(p, q):
        for i in range(min(60, len(p)-1)):
            for j in range(min(60, len(q)-1)):
                r, s = p[i+1]-p[i], q[j+1]-q[j]
                den = r[0]*s[1]-r[1]*s[0]
                if abs(den) < 1e-12:
                    continue
                w = q[j]-p[i]
                t, u = (w[0]*s[1]-w[1]*s[0])/den, (w[0]*r[1]-w[1]*r[0])/den
                if 0 <= t <= 1 and 0 <= u <= 1:
                    return p[i]+r*t, i, j
        raise ValueError('parallèles sans intersection')

    def depth(self, xy):
        """Distance au bord, positive à l'intérieur."""
        xy = np.asarray(xy, float)
        d = self.tree.query(xy)[0]
        return np.where(self.polygon.contains_points(xy), d, -d)


outline = Outline()
STEP = 1.25


def arching():
    """Voûte normalisée, solution d'une membrane élastique tendue dans la gorge.

    -Δu + u/λ² = 1/λ² donne un galbe sans pli, qui se creuse de lui-même vers les
    coins ; la puissance finale fait naître la gorge et son inflexion.
    """
    xs = np.arange(-226, 226.1, STEP)
    ys = np.arange(-6, 761.1, STEP)
    gx, gy = np.meshgrid(xs, ys)
    inside = (outline.depth(np.stack([gx.ravel(), gy.ravel()], 1)) > 7).reshape(gx.shape)
    ids = np.full(gx.shape, -1)
    n = inside.sum()
    ids[inside] = np.arange(n)
    lam = 105/STEP
    j, i = np.nonzero(inside)
    rows, cols = [np.arange(n)], [np.arange(n)]
    vals = [np.full(n, 4+1/lam**2)]
    for dj, di in ((0, 1), (0, -1), (1, 0), (-1, 0)):
        k = ids[j+dj, i+di]
        ok = k >= 0
        rows.append(np.arange(n)[ok]); cols.append(k[ok]); vals.append(np.full(ok.sum(), -1.))
    m = sparse.csr_matrix((np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))), (n, n))
    u = np.zeros(gx.shape)
    u[inside] = spsolve(m.tocsc(), np.full(n, 1/lam**2))
    # La taille est étroite : on y rend à la voûte la hauteur que la membrane perd.
    middle = u[:, len(xs)//2]
    pick = lambda y: np.interp(y, ys, middle)
    knots = np.array([-6, 120, 180, 250, 330, 410, 490, 560, 620, 761])
    level = CubicSpline(knots, [pick(172), pick(172), pick(180), pick(250), pick(330), pick(410), pick(490),
                                pick(560), pick(588), pick(588)], bc_type='clamped')(ys)
    level = ndimage.gaussian_filter1d(level, 24/STEP, mode='nearest')
    t = np.clip(u/level[:, None], 0, 1.05)
    s = t**1.62
    # Arche longue : presque plate, à peine plus haute au chevalet.
    s *= (.93+.07*np.exp(-((ys-375)/170)**2))[:, None]
    s = ndimage.gaussian_filter(s, 2.6/STEP)
    return xs, ys, s


XS, YS, FIELD = arching()
_coeff = ndimage.spline_filter(FIELD, order=3)


def arch(xy):
    """Hauteur de voûte normalisée et gradient (par mm)."""
    xy = np.asarray(xy, float)
    def at(x, y):
        return ndimage.map_coordinates(_coeff, [(y-YS[0])/STEP, (x-XS[0])/STEP], order=3, prefilter=False, mode='nearest')
    x, y = xy[..., 0], xy[..., 1]
    e = .5
    return at(x, y), np.stack([(at(x+e, y)-at(x-e, y))/(2*e), (at(x, y+e)-at(x, y-e))/(2*e)], -1)


def plate_height(xy, side):
    """Épaisseur extérieure au-dessus du plan de joint, hors relief du bord (d > 7,5)."""
    h, g = arch(xy)
    return GORGE+ARCH[side]*h, ARCH[side]*g


# --- Ouïes ------------------------------------------------------------------

def catmull(points, n=1200):
    p = np.array(points, float)
    s = np.r_[0, np.cumsum(np.linalg.norm(np.diff(p[:, :2], axis=0), axis=1)**.6)]
    return CubicSpline(s, p)(np.linspace(0, s[-1], n))


def f_hole():
    """Ouïe droite : contour fermé, tiré d'un champ de distance puis simplifié."""
    # Œils : inclinés comme l'ouïe, le petit en haut près de l'axe, le grand en bas dehors.
    eye_top, r_top = np.array([53.5, 414.0]), 6.6
    eye_low, r_low = np.array([103.0, 299.5]), 8.3
    # Ligne moyenne et demi-largeur : la tige s'effile en contournant chaque œil.
    line = catmull([
        (48.6, 416.5, 1.5), (49.2, 424.0, 1.7), (55.0, 430.0, 1.9), (63.2, 428.6, 2.4), (69.4, 419.5, 3.3),
        (73.6, 402, 4.4), (76.8, 380, 5.2), (79.6, 356, 5.4), (82.6, 332, 5.2), (86.2, 310, 4.4),
        (91.0, 293.0, 3.3), (98.0, 284.6, 2.4), (106.0, 284.0, 1.9), (111.2, 290.0, 1.7), (111.2, 297.5, 1.5)])
    step = .12
    xs, ys = np.arange(38, 120, step), np.arange(272, 442, step)
    gx, gy = np.meshgrid(xs, ys)
    grid = np.stack([gx.ravel(), gy.ravel()], 1)
    near, k = cKDTree(line[:, :2]).query(grid)
    stem = near-line[k, 2]
    d = np.minimum(stem, np.minimum(np.hypot(*(grid-eye_top).T)-r_top, np.hypot(*(grid-eye_low).T)-r_low))
    d = d.reshape(gx.shape)
    # Raccords légèrement adoucis, puis crans nets au milieu de la tige.
    d = ndimage.gaussian_filter(d, .45/step)
    a, b = np.array([79.0, 361.0]), unit([np.cos(np.radians(-7)), np.sin(np.radians(-7))])
    for side in (-1, 1):
        rel = grid-(a+side*b*8.6)
        out, across = (rel@b)*side, np.abs(rel@np.array([-b[1], b[0]]))
        notch = np.maximum(across+.50*out, -out-6)*.9          # triangle dont la pointe est dans le bois
        d = np.minimum(d, notch.reshape(d.shape))
    import contourpy
    lines = contourpy.contour_generator(xs, ys, d).lines(0)
    loop = max(lines, key=len)[:-1]
    return simplify(loop, .065)


def simplify(loop, tolerance):
    """Douglas-Peucker sur une boucle, avec une corde maximale."""
    n = len(loop)
    keep = np.zeros(n, bool)
    start, far = 0, int(np.argmax(np.linalg.norm(loop-loop[0], axis=1)))
    stack = [(start, far), (far, n)]
    p = np.vstack([loop, loop[:1]])
    keep[[start, far]] = True
    while stack:
        a, b = stack.pop()
        if b-a < 2:
            continue
        d = p[b]-p[a]
        w = p[a+1:b]-p[a]
        dist = np.abs(d[0]*w[:, 1]-d[1]*w[:, 0])/max(np.hypot(*d), 1e-9)
        k = int(np.argmax(dist))
        if dist[k] > tolerance or np.hypot(*d) > 7:
            m = a+1+k if dist[k] > tolerance else (a+b)//2
            keep[m % n] = True
            stack += [(a, m), (m, b)]
    return loop[keep]


F_HOLE = f_hole()

if __name__ == '__main__':
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(1, 2, figsize=(17, 13))
    for d in (0, 2.4, 4.1, 5.5, 9):
        p, n = outline.loop(d)
        ax[0].plot(*np.vstack([p, p[:1]]).T, lw=.8, marker='.', ms=2)
    ax[0].contour(XS, YS, FIELD, 14, linewidths=.6)
    for s in (1, -1):
        ax[0].fill(*(F_HOLE*(s, 1)).T, 'k')
    for y in (165, 355, 410, 600):
        ax[1].plot(XS, FIELD[int((y+6)/STEP)]*21+y/4)
    ax[1].plot(YS/2-200, FIELD[:, len(XS)//2]*21+20)
    ax[0].set_aspect('equal'); ax[1].set_aspect('equal')
    fig.savefig('.local/cello/outline.png', dpi=75, bbox_inches='tight')
    print(len(outline.loop(0)[0]), len(F_HOLE))
