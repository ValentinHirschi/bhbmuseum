"""Gravier rond de 4 mm du jardin : python3 tools/garden/gravel.py

Un carré répétable de 50 cm, grain par grain, sur deux couches.
Produit public/garden/{gravel,gravel-normal}.webp.
"""
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

out = Path(__file__).resolve().parents[2] / 'public/garden'
rng = np.random.default_rng(4)
N, SIDE = 2048, 500.                                  # pixels, millimètres
palette = np.array([(204,190,174),(182,168,154),(222,209,194),(150,141,133),(194,170,146),(236,226,213),(112,105,100)], float)
odds = [.22, .20, .17, .13, .12, .08, .08]

y, x = np.mgrid[:N, :N] * SIDE / N
points = np.column_stack([x.ravel(), y.ravel()])
height, owner = np.full(N * N, -9.), np.zeros(N * N, int)
tints = []
for level in (-1.9, 0.):
    # Maille hexagonale très bousculée, qui se referme sur elle-même.
    cols, rows = 118, 136
    a, b = np.meshgrid(np.arange(cols), np.arange(rows))
    seeds = np.column_stack([((a + .5 * (b % 2)) * SIDE / cols).ravel(), (b * SIDE / rows).ravel()])
    seeds = (seeds + rng.normal(scale=.62, size=seeds.shape)) % SIDE
    count = len(seeds)
    radius = rng.uniform(1.8, 2.2, count)             # 3,6 à 4,4 mm de diamètre
    lift = level + rng.normal(scale=.32, size=count)
    flat, turn = rng.uniform(.86, 1, count), rng.uniform(0, np.pi, count)
    base = sum(map(len, tints))
    tints.append(palette[rng.choice(len(palette), count, p=odds)] * rng.uniform(.88, 1.08, (count, 1)))
    _, close = cKDTree(seeds, boxsize=SIDE).query(points, k=4, workers=-1)
    for k in range(4):
        s = close[:, k]
        d = (points - seeds[s] + SIDE / 2) % SIDE - SIDE / 2
        c, n = np.cos(turn[s]), np.sin(turn[s])
        u, v = (d[:, 0] * c + d[:, 1] * n), (d[:, 1] * c - d[:, 0] * n) / flat[s]
        rise = 1 - (u * u + v * v) / radius[s] ** 2
        h = np.where(rise > 0, lift[s] + radius[s] * .92 * np.sqrt(np.maximum(rise, 0)), -9)
        better = h > height
        height[better], owner[better] = h[better], base + s[better]
height = np.maximum(height, -2.2).reshape(N, N)
tint = np.vstack(tints)[owner].reshape(N, N, 3)

blur = lambda a, s: gaussian_filter(a, s, mode='wrap')
hollow = np.clip((blur(height, 7) - height) / 2.6, 0, 1)          # creux entre les grains
speck = blur(rng.normal(size=(N, N)), 1.1)
colour = tint * (1 - .74 * hollow ** .8)[..., None] * (1 + speck / speck.std() * .035)[..., None]
# Aucune tache large : la répétition du carré ne doit pas se voir.
colour *= colour.mean() / np.dstack([blur(colour.mean(2), 90)] * 3)
Image.fromarray(np.clip(colour, 0, 255).astype('uint8')).save(out / 'gravel.webp', quality=80, method=6)

soft = blur(height, .8) * N / SIDE
dx, dy = (np.roll(soft, -1, 1) - np.roll(soft, 1, 1)) / 2, (np.roll(soft, -1, 0) - np.roll(soft, 1, 0)) / 2
normal = np.dstack([-dx, dy, np.full_like(dx, 1.15)])
normal /= np.linalg.norm(normal, axis=2, keepdims=True)
Image.fromarray(((normal * .5 + .5) * 255).astype('uint8')).save(out / 'gravel-normal.webp', quality=80, method=6)
