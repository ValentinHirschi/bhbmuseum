"""Bake original maple leaf and bark maps. Run once with Python, NumPy, SciPy and Pillow."""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from scipy.ndimage import map_coordinates

out = Path(__file__).resolve().parents[2] / 'public/tree'
out.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(926)
size = 1024
y, x = np.indices((size, size), dtype=np.float32) / size


def noise(w, h, u=x, v=y):
    grid = rng.normal(size=(h, w)).astype(np.float32)
    return map_coordinates(grid, [v * h, u * w], mode='grid-wrap', order=3)


def smoothstep(a, b, field):
    t = np.clip((field - a) / (b - a), 0, 1)
    return t*t*(3 - 2*t)


def bake(name, pixels):
    Image.fromarray(np.clip(pixels, 0, 255).astype('uint8')).save(out / name)


def bark():
    # A 38 cm tile. Warp fine, mostly vertical grain around the larger ridges.
    u = x + .012*noise(5, 3) + .004*noise(18, 6) + .001*noise(68, 27)
    scales = noise(29, 7, u)
    grain = noise(93, 17, u)
    fibre = noise(228, 52, u)
    fine = noise(512, 390)
    fissures = np.exp(-np.square((scales + .14*grain + .045*fibre) * 9))
    cracks = fissures * smoothstep(-.4, 1, noise(24, 11, u))
    fleck = smoothstep(1.4, 2.35, noise(65, 260, u))
    clouds = noise(7, 6) + .6*noise(18, 14) + .29*noise(57, 53)
    moss = smoothstep(.6, 1.9, clouds + .47*fine)
    silver = smoothstep(.8, 1.6, noise(13, 15) + .58*noise(44, 39) + .28*fine)
    shade = (6*scales + 6*grain + 6*fibre + 8*fine - 63*cracks
             + 27*fleck + 11*clouds + 35*silver)
    color = [119, 102, 84] + shade[..., None] + moss[..., None]*[-15, 3, -15]
    height = 145 + 14*scales + 8*grain + 7*fibre + 4*fine - 89*cracks + 19*fleck + 16*silver
    Image.fromarray(np.clip(color, 0, 255).astype('uint8')).save(out/'bark.jpg', quality=91)
    bake('relief.png', height)


def leaf():
    # Each lobe has its own midrib, branching veins and fine, forward-pointing teeth.
    mask = Image.new('L', (size, size))
    veins = Image.new('L', mask.size)
    folds = Image.new('L', mask.size, 125)
    contour = ImageDraw.Draw(mask)
    vein = ImageDraw.Draw(veins)
    fold = ImageDraw.Draw(folds)
    origin = np.array([512, 755])
    outline = []
    lobes = [
        (-115, 269, 64), (-77, 472, 92), (-38, 581, 113), (0, 744, 120),
        (36, 625, 112), (76, 489, 89), (114, 259, 64)
    ]
    for angle, length, width in lobes:
        theta = np.radians(angle)
        forward = np.array([np.sin(theta), -np.cos(theta)])
        right = np.array([np.cos(theta), np.sin(theta)])
        lean = rng.uniform(-.055, .055)*length

        def pt(t, s=0.):
            return tuple(origin + forward*length*t + right*(s + lean*t*t))

        for side in [-1, 1]:
            edge = []
            count = int(length/40)
            for i in range(count):
                t = (i + rng.uniform(-.11, .11)) / count
                t = .21 + .72*t
                w = width * max(.04, np.sin((t-.125)*np.pi/.875))**1.24 * (1.30-.71*t)
                w *= rng.uniform(.93, 1.07)
                edge.append(pt(t, side*w*.87))
                tooth = pt(t + .6/count, side*(w + rng.uniform(3, 11)))
                edge.append(tooth)
                base = pt(max(.04, t-.11))
                vein.line([base, pt(t-.033, side*w*.54), tooth], fill=103, width=3)
                vein.line([base, pt(t, side*w*.41), pt(t+.06, side*w*.56)], fill=65, width=2)
            edge.append(pt(1))
            fold.polygon([tuple(origin)] + edge, fill=int(rng.uniform(96, 149) + side*21))
            outline.extend(edge if side == -1 else reversed(edge))
        for i in range(20):
            vein.line([pt(i/20), pt((i+1)/20)], fill=235-i*6, width=round(10-i*.4))

    contour.polygon(outline, fill=255)
    stem = [tuple(origin), (516, 872), (512, 1024)]
    contour.line(stem, fill=255, width=17)
    vein.line(stem, fill=249, width=15)
    r = np.hypot(x-.5, y-.74)
    ridges = np.asarray(folds.filter(ImageFilter.GaussianBlur(14)), dtype=float) - 125
    ribs = np.asarray(veins.filter(ImageFilter.GaussianBlur(1)), dtype=float)/255
    border = (np.asarray(mask, dtype=float)-np.asarray(mask.filter(ImageFilter.MinFilter(11)))) / 255
    shade = (24*r + .49*ridges + 3*noise(9, 11) + 3*noise(49, 45)
             + 4*noise(250, 238) + 5*noise(764, 771) + 24*border)
    blade = [202, 219, 178] + shade[..., None] + ribs[..., None]*[43, 30, 26]
    rgba = np.dstack((np.clip(blade, 0, 255), np.asarray(mask))).astype('uint8')
    # Keep the RGB in transparent texels for clean alpha-tested mip levels.
    img = Image.fromarray(rgba)
    Image.merge('RGBA', [c.resize((512, 512), Image.Resampling.LANCZOS)
                         for c in img.split()]).save(out / 'maple.png')


if __name__ == '__main__':
    bark()
    leaf()
