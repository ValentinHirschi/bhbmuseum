"""Regenerate the leather and floor maps with Python, NumPy, SciPy and Pillow."""
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, map_coordinates
from scipy.spatial import cKDTree
from scipy.special import erf

out = Path(__file__).resolve().parents[2] / 'public/chair'
out.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(1928)


def save(name, pixels, **kwargs):
    Image.fromarray(np.clip(pixels, 0, 255).astype('uint8')).save(out/name, **kwargs)


# The upholstered panels use this hide from different directions. Its central
# field is taut. Folds run in from the stitched edges and fade into the grain.
n = 1280
y, x = (np.indices((n, n), dtype=np.float32) + .5) / n


def noise(width, height, u=x, v=y):
    grid = rng.normal(size=(height, width)).astype('f')
    return map_coordinates(grid, [v * height, u * width], order=3, mode='grid-wrap')


def crease(u, v):
    pull = u + .008*noise(7, 5, u, v) + .038*v*noise(9, 4, u, v)
    pleat = noise(43, 6, pull, v)
    fine = noise(106, 9, pull, v)
    stress = np.clip(.52 + .35*noise(7, 4, u, v), .1, 1)
    fold = .9*pleat + .31*fine - .62*np.exp(-((pleat + .18*fine) * 2.3)**2)
    return stress * fold * np.exp(-(v/.122)**1.55)


def hide():
    # Unevenly stretched cells and shallow channels in the pebble grain.
    u = x + .006*noise(17, 16) + .0006*noise(178, 201)
    v = y + .005*noise(18, 11) + .0007*noise(163, 104)
    seeds = rng.random((105000, 2))
    d, _ = cKDTree(seeds, boxsize=1).query(np.stack([u, v], axis=2) % 1, k=2)
    groove = np.exp(-((d[..., 1] - d[..., 0])*1310)**2)
    grain = .74*noise(485, 407) + .41*noise(905, 817) - 2.2*groove
    grain = gaussian_filter(grain, .48)
    nap = noise(82, 72, u, v) + .52*noise(179, 190, u, v)
    cloud = noise(7, 5) + .62*noise(19, 24, u, v) + .3*nap
    folds = crease(x, y) + crease(1-y, x) + crease(1-x, 1-y) + crease(y, 1-x)
    # Slightly lighter on the stretched ridges, warm and dark in the valleys.
    dye = 3.4*cloud + 3.1*grain + 1.75*nap + 3.6*folds
    rgb = [123, 70, 44] + dye[..., None] * [1.15, .95, .71]
    save('cognac.webp', rgb, quality=87, method=6)

    relief = .088*grain + .053*nap + .33*cloud + 2.0*folds
    dy, dx = np.gradient(relief)
    normal = np.dstack((-dx, dy, np.ones_like(dx)))
    normal /= np.linalg.norm(normal, axis=2, keepdims=True)
    save('grain.jpg', 127.5*(normal+1), quality=89, subsampling=0)


def shadow():
    # Convolve the seat footprint with two sky apertures. The four glides
    # need much tighter shadows at the floor than the suspended plinth.
    z, x = ((np.indices((512, 512)) + .5) / 512 - .5) * 1400
    def penumbra(sigma):
        def span(p, r):
            return .5*(erf((r-p)/sigma)+erf((r+p)/sigma))
        return span(x, 352)*span(z, 323)

    shade = .17*penumbra(213) + .21*penumbra(92)
    for px, pz in [(290, 337.5), (198, -337.5)]:
        r = np.hypot(abs(x)-px, z-pz)
        shade += .16*np.exp(-(r/43)**2) + .67*np.exp(-(r/19)**4)
    save('contact.webp', 255*shade, lossless=True)


if __name__ == '__main__':
    hide()
    shadow()
