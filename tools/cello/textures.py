"""Bois du violoncelle : épicéa de la table, érable ondé du dos et des éclisses.

    python3 tools/cello/textures.py

Tout est synthétisé ici, sans photographie. Les teintes sont des transmittances
linéaires : un bois clair, puis des couches de vernis dont l'épaisseur varie.
"""
from multiprocessing import get_context
from pathlib import Path
import sys
import numpy as np
from PIL import Image
from scipy import ndimage

sys.path.insert(0, str(Path(__file__).parent))
import shape as S

out = Path(__file__).resolve().parents[2]/'public/cello'
out.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(1788)
smooth = lambda t: np.clip(t, 0, 1)**2*(3-2*np.clip(t, 0, 1))


def noise(shape, sy, sx, wrap=False):
    """Bruit gaussien filtré, normalisé à un écart type de 1, étiré par interpolation séparable."""
    steps = [max(1, int(s/3)) for s in (sy, sx)]
    size = [n//r+(0 if wrap else 6) for n, r in zip(shape, steps)]
    out = rng.normal(size=size).astype(np.float32)
    out = ndimage.gaussian_filter(out, (sy/steps[0], sx/steps[1]), mode='wrap' if wrap else 'nearest', truncate=3)
    for axis, n in enumerate(shape):
        if steps[axis] == 1:
            out = np.take(out, np.arange(n), axis)
            continue
        x = np.arange(n)*(size[axis]/n if wrap else 1/steps[axis])
        i = x.astype(int)
        t = (x-i).astype(np.float32).reshape((-1, 1) if axis == 0 else (1, -1))
        out = np.take(out, i, axis)*(1-t)+np.take(out, (i+1) % size[axis] if wrap else i+1, axis)*t
    return (out-out.mean())/out.std()


def srgb(a):
    a = np.clip(a, 0, 1)
    return np.where(a <= .0031308, a*12.92, 1.055*a**(1/2.4)-.055)


def save(name, rgb, quality, linear=True):
    data = srgb(rgb) if linear else np.clip(rgb, 0, 1)
    data = data*255+rng.uniform(-.5, .5, data.shape[:2])[..., None]
    Image.fromarray(np.clip(data+.5, 0, 255).astype(np.uint8)).save(out/name, quality=quality, method=6)
    print(name, data.shape[1], '×', data.shape[0], (out/name).stat().st_size, 'octets')


# Plan des plaques : x de -225 à 225, y de -5 à 785 (rangée 0 en haut).
W, H = 1280, 2247
MM = 450/W
xs = (np.arange(W)+.5)*MM-225
ys = 785-(np.arange(H)+.5)*MM
X, Y = np.meshgrid(xs, ys)
depth = S.outline.depth(np.stack([X.ravel(), Y.ravel()], 1)).reshape(H, W)
relief = S.arch(np.stack([X, Y], -1))[0]
hole = np.min([S.cKDTree(S.F_HOLE*(s, 1)).query(np.stack([X.ravel(), Y.ravel()], 1), distance_upper_bound=30)[0]
               for s in (1, -1)], 0).reshape(H, W)
hole = np.minimum(hole, 30)

LIGHT = np.array([.76, .54, .25])          # une fine couche dorée
AMBER = np.array([.555, .365, .27])         # transmittance d'une couche pleine


def varnish(wood, coats):
    return wood*LIGHT*AMBER**coats[..., None]


def spruce():
    """Deux moitiés d'un même quartier, le fil serré au joint et plus large aux bords."""
    half = np.abs(X)
    wander = noise((H, W), 520, 260)*.9+noise((H, W), 130, 90)*.16
    u = half+wander
    # Cernes : largeurs tirées au sort, bois d'été étroit et brun.
    edges = [0.]
    while edges[-1] < 250:
        edges.append(edges[-1]+(.95+edges[-1]/225*1.0)*np.exp(rng.normal(0, .22)))
    edges = np.array(edges)
    k = np.clip(np.searchsorted(edges, np.clip(u, 0, 249))-1, 0, len(edges)-2)
    t = (np.clip(u, 0, 249)-edges[k])/(edges[k+1]-edges[k])
    strength = np.exp(rng.normal(-.05, .32, len(edges)))[k]
    band = noise((H, W), 900, 34)*.10
    late = (smooth((t-.45)/.47)**2.2*(1-smooth((t-.93)/.07)))*strength
    fibre = noise((H, W), 60, .8)*.020+noise((H, W), 14, .7)*.014
    silk = np.maximum(noise((H, W), 1.0, 7)*noise((H, W), 70, 46)-.6, 0)*.018      # mailles
    d = .27*late+band*.35+.04*noise((H, W), 240, 60)
    base = np.array([.80, .62, .385])
    wood = base*np.exp(-d[..., None]*np.array([.75, 1.15, 1.55]))*(1+fibre+silk)[..., None]
    wood *= (1-.35*np.exp(-(X/.28)**2))[..., None]                                # joint
    # Vernis : mince sous l'archet et au centre, dense dans la gorge et près des ouïes.
    centre = np.exp(-((X/112)**2+((Y-330)/270)**2))
    coats = 1.52-.80*centre+.50*(1-smooth(depth/62))+.34*(1-smooth(depth/13))
    coats += .55*np.exp(-hole/3.2)+.16*np.exp(-hole/12)
    coats += .085*noise((H, W), 170, 130)+.045*noise((H, W), 30, 22)
    coats += .30*np.exp(-(((X)/30)**2+((Y-485)/210)**2))                           # sous la touche
    worn = np.exp(-(((X-112)/44)**2+((Y-672)/46)**2))+.7*np.exp(-(((X+128)/34)**2+((Y-655)/40)**2))
    coats -= .42*worn*smooth(.5+.55*noise((H, W), 26, 20))
    coats += .55*np.exp(-((depth-6.2)/1.6)**2)*.45                                  # crasse de la gorge
    coats -= .40*np.exp(-((depth-1.6)/1.5)**2)                                      # arête usée
    for s in (-1, 1):                                                               # traces d'archet et de colophane
        coats += .14*np.exp(-(((X-s*62)/20)**2+((Y-365)/60)**2))
    coats += marks(.30)
    save('table.webp', varnish(wood, np.maximum(coats, .2)), 92)


def marks(amount):
    """Rares griffures et piqûres, comblées de vernis sombre."""
    field = np.zeros((H, W))
    for _ in range(46):
        x, y = rng.uniform(-200, 200), rng.uniform(10, 745)
        a, n = rng.normal(np.pi/2, .7), int(rng.uniform(8, 60))
        s = np.arange(n)*.8
        i = np.round((785-(y+s*np.sin(a)*MM))/MM).astype(int)
        j = np.round((x+225+(s*np.cos(a)+(s/60)**2*6)*MM)/MM).astype(int)
        ok = (i >= 0) & (i < H) & (j >= 0) & (j < W)
        field[i[ok], j[ok]] += rng.uniform(.4, 1)
    return ndimage.gaussian_filter(field, .62)*2.4*amount


def flame(u, v, warp, scale):
    """Ondes de l'érable : crêtes irrégulières qui s'amincissent, fusionnent et s'interrompent."""
    phase = v/scale+warp
    w = np.sin(2*np.pi*phase+.55*np.sin(2*np.pi*phase))
    return w


def maple_back():
    half = np.abs(X)
    shape_ = (H, W)
    # Ondes descendantes depuis le joint, symétriques comme sur un fond en deux pièces.
    def mirrored(a):
        m = W//2
        return np.concatenate([a[:, :m], a[:, :m][:, ::-1]], 1)
    warp = mirrored(noise(shape_, 34, 150)*.17+noise(shape_, 90, 60)*.30+noise(shape_, 260, 220)*.75)
    power = np.clip(.72+.42*mirrored(noise(shape_, 60, 95)), .12, 1.35)
    v = Y+half*.27+half**2*.0004
    f = flame(half, v, warp, 13.5)*power
    fine = flame(half, v, warp*1.6+3, 6.1)*np.clip(mirrored(noise(shape_, 50, 80))*.5, 0, 1)
    f = f*.82+fine*.35
    grain = mirrored(noise(shape_, 420, 5.5))*.5+mirrored(noise(shape_, 220, 1.6))*.45
    pores = np.maximum(noise(shape_, 5.5, .62)-1.75, 0)
    base = np.array([.74, .515, .29])
    d = -.27*f+.075*grain+.30*pores
    wood = base*np.exp(-d[..., None]*np.array([.70, 1.05, 1.45]))
    wood *= (1-.30*np.exp(-(X/.28)**2))[..., None]
    centre = np.exp(-((X/125)**2+((Y-390)/300)**2))
    coats = 1.62-.72*centre+.42*(1-smooth(depth/60))+.32*(1-smooth(depth/13))
    coats += .09*noise(shape_, 170, 130)+.05*noise(shape_, 28, 24)
    worn = np.exp(-(((X)/92)**2+((Y-640)/62)**2))+.5*np.exp(-((X/80)**2+((Y-150)/70)**2))
    coats -= .40*worn*smooth(.5+.5*noise(shape_, 34, 28))
    coats += .25*np.exp(-((depth-6.2)/1.6)**2)-.40*np.exp(-((depth-1.6)/1.5)**2)+marks(.35)
    save('back.webp', varnish(wood, np.maximum(coats, .2)), 90)
    save('back-relief.webp', slope_map(f[::2, ::2], 0, .46), 86, linear=False)


def slope_map(f, blur, amount):
    """L'onde incline la fibre : une normale qui fait chatoyer le bois sous le vernis lisse."""
    # La lumière réfléchie suit la pente de la fibre, en quadrature avec la couleur.
    dy = -np.gradient(f, axis=0)
    dy = dy/np.abs(dy).std()*amount*.16
    n = np.stack([0*dy, dy, np.ones_like(dy)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    return n*.5+.5


def maple_tile():
    """Carreau raccordable de 320 mm : fil vertical, ondes en travers. Bois nu, teinté par sommet."""
    n = 1024
    shape_ = (n, n)
    v, u = np.meshgrid(np.arange(n)/n, np.arange(n)/n, indexing='ij')
    warp = noise(shape_, 45, 170, True)*.16+noise(shape_, 100, 90, True)*.30
    power = np.clip(.75+.40*noise(shape_, 70, 110, True), .15, 1.35)
    phase = v*27+warp+.35*np.sin(2*np.pi*u)
    f = np.sin(2*np.pi*phase+.55*np.sin(2*np.pi*phase))*power
    grain = noise(shape_, 170, 6, True)*.5+noise(shape_, 90, 1.7, True)*.45
    pores = np.maximum(noise(shape_, 6, .7, True)-1.75, 0)
    d = -.25*f+.07*grain+.26*pores
    wood = np.array([.80, .77, .74])*np.exp(-d[..., None]*np.array([.70, 1.0, 1.35]))
    save('maple.webp', wood, 90)
    save('maple-relief.webp', slope_map(f[::2, ::2], 0, .46), 86, linear=False)


def work(job):
    global rng
    rng = np.random.default_rng(1788+job)
    (spruce, maple_back, maple_tile)[job]()


if __name__ == '__main__':
    # Les cartes communes sont déjà calculées : les processus les héritent.
    with get_context('fork').Pool(3) as pool:
        pool.map(work, range(3))
