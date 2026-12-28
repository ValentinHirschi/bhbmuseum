"""Tisse le sofreh ancien de la salle 3 et les étoffes de sa banquette et de sa chaise : python3 tools/rug/weave.py

Le motif se dessine sur une grille de fils, en escalier comme dans un vrai
kilim. Produit public/rug/{sofreh,banquette,chaise,weave-normal,fringe}.webp.
"""
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter, gaussian_filter1d

out = Path(__file__).resolve().parents[2] / 'public/rug'
rng = np.random.default_rng(7)
SIZE, CELLS = 2048, 256            # 256 points de 1 cm environ
BORDEAUX, ORANGE, GREEN, BLUE = range(4)
wool = np.array([(94,35,43), (150,91,58), (80,86,65), (50,59,74)], float)

# --- Le motif : tout se lit depuis le bord le plus proche -------------------
half = CELLS // 2
i = np.arange(CELLS)
edge = np.minimum(i, CELLS - 1 - i)
u, v = np.meshgrid(edge, edge)                 # distance aux bords, en points
near, along = np.minimum(u, v), np.maximum(u, v)
from_centre = half - 1 - along                 # position le long du bord, depuis le milieu

art = np.full((CELLS, CELLS), BORDEAUX)
def band(first, last): return (near >= first) & (near < last)
art[band(0, 5)] = BLUE
art[band(5, 7)] = BORDEAUX
# Deux galons rayés en biais encadrent la grande bordure.
for first in (7, 35):
    twist = (from_centre + near) // 3 % 4
    art[band(first, first + 5)] = np.choose(twist, [BORDEAUX, ORANGE, BORDEAUX, GREEN])[band(first, first + 5)]
art[band(12, 14) | band(33, 35)] = BORDEAUX
art[band(14, 33)] = BLUE
# Étoiles à huit branches ; la dernière tombe exactement dans l'angle.
period = 26
place = from_centre + .5
number = np.floor((place + period / 2) / period).astype(int)
a, b = np.abs(place - number * period), np.abs(near - 23.5)
star = (np.maximum(a, b) < 5) | (a + b < 7.6)
hue = np.choose(number % 3, [ORANGE, GREEN, BORDEAUX])
body = band(14, 33)
art[body & star] = hue[body & star]
art[body & star & (a + b < 4.1)] = BLUE
art[body & (np.maximum(a, b) < 1)] = ORANGE
# Entre deux étoiles, un petit sablier.
gap = np.abs(np.abs(place - number * period) - period / 2)
waist = body & (b < 6) & (gap < .6 + np.floor(b) * .62) & (from_centre < 104)
art[waist] = np.where(number % 2, GREEN, BORDEAUX)[waist]
# Le champ, denté sur tout son pourtour, reste nu : c'est la nappe.
t = (from_centre + 6) % 12
tooth = np.minimum(t, 11 - t)
art[near >= 40] = BORDEAUX
art[(near >= 40) & (near - 40 <= 1 + tooth)] = GREEN
art[(near >= 40) & (near - 40 <= tooth - 1)] = BLUE

# --- Du motif à la laine -----------------------------------------------------
def weave(name, art, W, H, darns=(), spared=0.):
    cells_y, cells_x = art.shape
    def soft(*sigma):
        n = gaussian_filter(rng.normal(size=(H, W)), sigma)
        return n / n.std()
    def yarn(sigma):
        n = gaussian_filter1d(rng.normal(size=H), sigma)
        return n / n.std()

    # Tissé à la main : les lignes flottent, chaque trame dévie un peu.
    px, py = np.arange(W), np.arange(H)
    wobble = yarn(1.1) * 1.5 + yarn(9) * 1.3
    col = np.clip(((px[None] + wobble[:, None] + soft(110, 70) * 4.5) * cells_x / W).astype(int), 0, cells_x - 1)
    row = np.clip(((py[:, None] + soft(70, 130) * 4.5 + soft(6, 40) * .8) * cells_y / H).astype(int), 0, cells_y - 1)
    grid = art[row, col]
    image = wool[grid]
    # Abrash : chaque bain de teinture vieillit à sa manière, par bandes.
    for colour in range(4):
        depth = .11 if colour == BORDEAUX else .08
        bands = np.tanh(yarn(34) * 1.5) * .8 + yarn(9) * .35
        fade = np.tanh(yarn(60)) * .03
        lift = 1 + (bands[:, None] + soft(4, 150) * .35) * depth
        tint = lift[..., None] * (1 + fade[:, None, None] * np.array([1.2, .2, -1]))
        here = grid == colour
        image[here] = (image * tint)[here]
    # Laine filée à la main, plus ou moins épaisse et claire.
    image *= (1 + soft(.6, 9) * .055 + soft(.5, 1.6) * .045)[..., None]
    slit = np.zeros((H, W))
    slit[:, 1:] = grid[:, 1:] != grid[:, :-1]
    image *= (1 - .26 * np.clip(gaussian_filter(slit, .8) * 1.7, 0, 1))[..., None]

    # Usure : la trame s'amincit par plaques et laisse voir la chaîne écrue.
    rim = np.minimum(np.minimum(px, W - 1 - px)[None], np.minimum(py, H - 1 - py)[:, None])
    worn = soft(70, 90) * .75 + soft(16, 24) * .5 + soft(2, 5) * .35 + np.exp(-rim / 22) - 1.25 - spared
    worn = np.clip(worn * .42, 0, .55)
    warp = .5 + .5 * np.sin(px * np.pi / 2.2)[None]
    bare = np.array([146, 126, 100]) * (.72 + .28 * warp)[..., None]
    image += (bare - image) * (worn * (.45 + .4 * warp))[..., None]
    # Quelques reprises anciennes, d'une laine presque assortie.
    for cy, cx, h, w in darns:
        y, x = np.mgrid[:H, :W]
        patch = np.clip((1 - np.maximum(np.abs(y - cy) / h, np.abs(x - cx + wobble[:, None] * 2) / w)) * 9, 0, 1)
        image *= 1 + patch[..., None] * np.array([.06, .08, .05])
    # Patine : poussière chaude, couleurs rapprochées, aucun éclat.
    grey = image.mean(2, keepdims=True)
    image = grey + (image - grey) * .76
    image = image * np.array([1, .975, .92]) * (1 + soft(120, 120) * .05)[..., None] + np.array([5, 4, 2])
    Image.fromarray(np.clip(image, 0, 255).astype('uint8')).save(out / f'{name}.webp', quality=90, method=6)

weave('sofreh', art, SIZE, SIZE, ((610, 1390, 46, 74), (1490, 690, 60, 52), (1180, 1610, 34, 88)))

# --- Relief : côtes de chaîne et trames tassées, motif répétable ------------
N, ribs, picks = 512, 16, 32
y, x = np.mgrid[:N, :N] / N
rib = np.abs(np.sin(np.pi * ribs * x))
over = np.cos(2 * np.pi * (picks * y + .5 * np.floor(ribs * x)))
grain = gaussian_filter(rng.normal(size=(N, N)), 1.5, mode='wrap')
h = rib ** .6 * 1.5 + rib * over * .55 + grain / grain.std() * .12
dx, dy = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) * 2.4, (np.roll(h, -1, 0) - np.roll(h, 1, 0)) * 2.4
n = np.dstack([-dx, dy, np.ones_like(h)])
n /= np.linalg.norm(n, axis=2, keepdims=True)
Image.fromarray(((n * .5 + .5) * 255).astype('uint8')).save(out / 'weave-normal.webp', quality=88, method=6)

# --- Franges : mèches écrues inégales, certaines perdues avec le temps -------
W, L, count = 2048, 96, 168
alpha, tone = np.zeros((L, W)), np.ones((L, W))
yy, xx = np.mgrid[:L, :W].astype(float)
for k in range(count):
    x0 = (k + .5) * W / count + rng.normal() * .8
    if rng.random() < .09: continue
    lean, bend, length = rng.normal() * 9, rng.normal() * 5, L * rng.uniform(.34, .97) ** .7
    t = yy / length
    middle = x0 + lean * t + bend * np.sin(t * 3)
    knot = np.exp(-((yy - 13) / 5) ** 2)
    width = 2.7 + 2.4 * knot + 1.7 * t ** 2
    d = np.abs(xx - middle) / width
    a = np.clip((1 - d) * width, 0, 1) * np.clip((length - yy) / 7, 0, 1)
    strand = .86 + .14 * np.cos((xx - middle) * 2.1 + t * 9) - .28 * d ** 2 + .1 * knot
    tone = np.where(a > alpha, strand * rng.uniform(.9, 1.05), tone)
    alpha = np.maximum(alpha, a)
rgb = np.clip(np.array([150, 132, 106]) * tone[..., None], 0, 255)
Image.fromarray(np.dstack([rgb, alpha * 255]).astype('uint8')).save(out / 'fringe.webp', quality=88, method=6, exact=True)

# --- La banquette : une étoffe des mêmes laines, 80 × 170 cm, un point par cm -
across, length = 80, 170
z, x = np.meshgrid(np.arange(across), np.arange(length))
end, side = np.minimum(x, length - 1 - x), np.minimum(z, across - 1 - z)
cloth = np.full((length, across), BORDEAUX)
def strip(first, last): return (end >= first) & (end < last)
offset = z + .5 - across / 2
for first in (17, 43):                         # galons rayés en biais
    cloth[strip(first, first + 5)] = np.choose((z + end) // 3 % 4, [BORDEAUX, ORANGE, BORDEAUX, GREEN])[strip(first, first + 5)]
cloth[strip(24, 41)] = BLUE                    # une rangée d'étoiles à chaque bout
turn = np.round(offset / 17).astype(int)
a, b = np.abs(offset - turn * 17), np.abs(end - 32)
star = strip(24, 41) & ((np.maximum(a, b) < 5) | (a + b < 7.6))
cloth[star] = np.choose(np.abs(turn) % 3, [ORANGE, GREEN, BORDEAUX])[star]
cloth[star & (a + b < 4.1)] = BLUE
cloth[star & (np.maximum(a, b) < 1)] = ORANGE
t = (z + 2) % 12
tooth = np.minimum(t, 11 - t)
cloth[(end >= 48) & (end - 48 <= 1 + tooth)] = GREEN
cloth[(end >= 48) & (end - 48 <= tooth - 1)] = BLUE
cloth[(end < 12) & (end >= 9)] = GREEN
cloth[end < 9] = BLUE
cloth[(end >= 60) & (side < 6)] = BLUE         # liseré du bas, sur les longs côtés
cloth[(end >= 60) & (side >= 6) & (side < 8)] = ORANGE
weave('banquette', cloth, across * 8, length * 8, spared=.45)

# --- L'assise de la chaise du musicien, 62 × 56 cm ---------------------------
across, length = 62, 56
z, x = np.meshgrid(np.arange(across), np.arange(length))
end = np.minimum(x, length - 1 - x)
cloth = np.full((length, across), BORDEAUX)
cloth[end < 8] = BLUE
cloth[(end >= 8) & (end < 10)] = GREEN
cloth[(end >= 12) & (end < 17)] = np.choose((z + end) // 3 % 4, [BORDEAUX, ORANGE, BORDEAUX, GREEN])[(end >= 12) & (end < 17)]
t = (z - 1) % 12
tooth = np.minimum(t, 11 - t)
cloth[(end >= 17) & (end - 17 <= 1 + tooth)] = GREEN
cloth[(end >= 17) & (end - 17 <= tooth - 1)] = BLUE
weave('chaise', cloth, across * 8, length * 8, spared=.35)
