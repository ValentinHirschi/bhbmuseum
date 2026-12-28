"""Velours et franges de la salle 4. python3 tools/velvet/make.py

velours : 1,6 m de côté, presque blanc, teinté par le matériau. Le poil couché
par endroits fait les nuages ; le grain fin fait le poil.
frange  : 24 cm de large sur 22,5 cm de haut, un galon puis des torsades de 7,5 mm.
"""
from pathlib import Path
import numpy as np
from PIL import Image

out = Path(__file__).resolve().parents[2] / 'public/velvet'
out.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(41)

def save(name, rgb, quality=90):
    Image.fromarray((np.clip(rgb, 0, 1) * 255 + .5).astype(np.uint8)).save(out / f'{name}.webp', quality=quality, method=6)

def noise(n, low, high, slope):
    """Bruit raccordable, limité aux fréquences low..high (cycles par carreau)."""
    f = np.hypot(np.fft.fftfreq(n)[:, None], np.fft.rfftfreq(n)[None]) * n
    band = np.where((f >= low) & (f <= high), np.maximum(f, 1) ** -slope, 0)
    v = np.fft.irfft2(np.fft.rfft2(rng.standard_normal((n, n))) * band, (n, n))
    return v / v.std()

def normals(h, wrap=True):
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / 2
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / 2 if wrap else np.gradient(h, axis=0)
    v = np.dstack((-gx, gy, np.ones_like(h)))
    return v / np.linalg.norm(v, axis=2, keepdims=True) * .5 + .5

n = 1024
nap = noise(n, 1, 12, 1.5)
pile = noise(n, 90, 420, .25)
tone = .9 + .035 * nap + .035 * pile
save('velours', np.dstack([tone] * 3))
save('velours-normal', normals(.1 * pile + .9 * nap), 88)

# --- Frange -------------------------------------------------------------
w, h, cords = 1024, 960, 32
x = (np.arange(w) + .5) / w * cords
y = np.arange(h) / h * 225                      # millimètres depuis le haut
X, Y = np.meshgrid(x, y)
head = 20
def periodic(values, at):                       # interpolation douce, raccordable
    i = np.floor(at).astype(int); t = at - i; t = t * t * (3 - 2 * t)
    return values[i % len(values)] * (1 - t) + values[(i + 1) % len(values)] * t
# Les torsades ondulent à peine, chacune un peu différemment, sans se croiser.
fall = np.clip((Y - head) / 205, 0, 1)
sway = fall ** 1.5 * .55 * (periodic(rng.uniform(-1, 1, 8), X / 4))
S = X + sway
k = np.floor(S).astype(int) % cords
u = (S - np.floor(S)) * 2 - 1
tint, length, phase = rng.uniform(.84, 1.06, cords)[k], rng.uniform(212, 221, cords)[k], rng.uniform(0, 1, cords)[k]
# Bout en boucle arrondie : demi-largeur 3,75 mm.
end = np.clip((Y - (length - 3.75)) / 3.75, 0, None)
inside = (u / .95) ** 2 + end ** 2
alpha = np.clip((1 - inside) * 5, 0, 1)
round_ = np.sqrt(np.clip(1 - np.minimum(inside, 1), 0, 1))
strand = (Y / 6.2 + phase + .42 * u) % 1
ply = np.abs(np.sin(np.pi * strand)) ** .55
relief = 11 * round_ + 3.2 * ply * round_
shade = tint * (.34 + .5 * round_ + .2 * ply)
shade *= 1 - .22 * np.exp(-np.clip(Y - head, 0, None) / 14)
# Galon : deux rangs de chevrons cousus.
row = Y / (head / 2)
chev = np.abs(np.sin(np.pi * (X * .5 + np.where(row % 1 < .5, row % 1, 1 - row % 1) * 1.1)))
bulge = np.sqrt(np.clip(1 - (row % 1 * 2 - 1) ** 2, 0, 1))
galon = Y < head
shade = np.where(galon, .5 + .3 * bulge + .25 * chev ** .6 * bulge, shade)
relief = np.where(galon, 10 * bulge + 4 * chev * bulge, relief)
alpha = np.where(galon, 1, alpha)
silk = 1 + .02 * rng.standard_normal((h, w))
rgba = np.dstack([np.clip(shade * silk, 0, 1)] * 3 + [alpha])
save('frange', rgba, 88)
save('frange-normal', normals(relief * .55, False), 88)
