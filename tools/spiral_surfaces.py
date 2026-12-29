"""Generate the rotunda's seamless maps with NumPy, SciPy and Pillow. No source images."""
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy.ndimage import gaussian_filter

OUT = Path(__file__).resolve().parents[1] / "public" / "surfaces"
RNG = np.random.default_rng(8163)


def blur(a, sigma):
    return gaussian_filter(a, sigma, mode="wrap")


def unit(a):
    return (a - a.mean()) / a.std()


def field(n, sigma=0):
    return unit(blur(RNG.standard_normal((n, n), dtype=np.float32), sigma))


def save(name, data, quality):
    image = Image.fromarray(np.clip(np.rint(data), 0, 255).astype(np.uint8))
    path = OUT / ("spiral-" + name)
    if path.suffix == ".jpg":
        image.save(path, quality=quality, optimize=True, subsampling=0)
    else:
        image.save(path, quality=quality, method=5)
    print(path.name, image.size, path.stat().st_size, flush=True)


def relief(name, height, variation, quality):
    # Store the two slopes, leaving B for colour or polish. UV +v points down the map.
    x, y = [np.roll(height, 1, axis) - np.roll(height, -1, axis) for axis in (1, 0)]
    scale = 28 / np.sqrt((x.var() + y.var()) * .5)
    rgb = np.stack([x * scale, y * scale, 28 * unit(variation)], axis=-1)
    save(name + ".jpg", 128 + rgb, quality)


def lime():
    n = 1024  # 78 cm. More sand shows through where the float has pressed less.
    open_grain = .93 + .18 * field(n, 22) + .12 * field(n, 5)
    sand = (.63 * field(n, .51) + .45 * field(n, 1.2)) * open_grain
    pores = np.maximum(0, field(n, .71) + .28 * field(n, 1.6) - 1.91) ** 1.45
    pores *= open_grain
    height = .53 * sand + .64 * field(n, 2.3) - 2.9 * pores
    relief("lime", height, .46 * sand + .18 * field(n) - 3 * pores, 78)


def float_marks():
    n = 768  # 4.8 m. Overlapping curved passes and the soft lip of the blade.
    strokes = np.zeros((n, n), dtype=np.float32)
    for _ in range(980):
        cx, cy = RNG.integers(n, size=2)
        length = RNG.uniform(.09, .34) * n / 4.8
        width = RNG.uniform(.025, .10) * n / 4.8
        extent = int(length * 1.6 + width)
        y, x = np.mgrid[-extent:extent+1, -extent:extent+1]
        a = RNG.uniform(-1.35, 1.35)
        u = (x * np.cos(a) + y * np.sin(a)) / length
        v = (y * np.cos(a) - x * np.sin(a)) / width + RNG.uniform(-1, 1) * u**2
        pressure = np.maximum(0, 1 - .83 * u**2) ** 2
        stroke = np.exp(-1.4 * v**2) - .38 * np.exp(-14 * (v - .79) ** 2)
        strokes[(y + cy) % n, (x + cx) % n] += np.clip(RNG.normal(), -1.8, 1.8) * pressure * stroke
    floatwork = unit(blur(strokes, 1.14))
    swell = field(n, 38)
    height = 5.4 * swell + 1.08 * field(n, 11) + .59 * floatwork + .21 * field(n, 3.2)
    relief("float", height, .56 * floatwork + .7 * field(n, 13) + .42 * swell, 88)


def aggregate():
    # Double resolution while cutting the chips. Start with the large pieces and
    # scatter the smaller grades in the gaps. Index zero is the cement.
    size = 3072
    mask = Image.new("L", (size, size))
    draw = ImageDraw.Draw(mask)
    for low, high, count in [(12, 18, 350), (6, 12, 6200), (3, 6, 26000),
                             (1, 3, 90000), (.55, 1.2, 130000)]:
        centre = RNG.integers(size, size=(count, 2))
        r = RNG.uniform(low, high, count) * .5 * size / 1000
        phi = RNG.uniform(0, np.pi, count)
        aspect = RNG.uniform(.45, .98, count)
        # Five to eight facets, with unevenly spaced fracture corners.
        sides = RNG.integers(5, 9, count)
        a = (np.arange(8) + RNG.uniform(-.31, .31, (count, 8))) * (2 * np.pi / sides[:, None])
        radii = RNG.uniform(.68, 1.13, a.shape) * r[:, None]
        u = np.cos(a) * radii
        v = np.sin(a) * radii * aspect[:, None]
        x = centre[:, 0, None] + u * np.cos(phi[:, None]) - v * np.sin(phi[:, None])
        y = centre[:, 1, None] + u * np.sin(phi[:, None]) + v * np.cos(phi[:, None])
        ids = RNG.integers(1, 256, count)
        for (cx, cy), px, py, k, index in zip(centre.tolist(), np.rint(x).astype(int),
                                               np.rint(y).astype(int), sides, ids):
            if mask.getpixel((cx, cy)):
                continue
            polygon = list(zip(px[:k].tolist(), py[:k].tolist()))
            if any(mask.getpixel((i % size, j % size)) for i, j in polygon):
                continue
            # Wrap chips straddling the border, including the corners.
            dx = size if cx < 36 else -size if cx >= size - 36 else 0
            dy = size if cy < 36 else -size if cy >= size - 36 else 0
            for ox in ([0, dx] if dx else [0]):
                for oy in ([0, dy] if dy else [0]):
                    draw.polygon([(i + ox, j + oy) for i, j in polygon], int(index))
    return mask


def terrazzo():
    n = 1536  # 1 m. Ivory, chalk, pale biscuit, grey marble and a few smoky chips.
    chips = aggregate()
    tones = [[247, 246, 242], [230, 229, 224], [205, 196, 182], [192, 193, 191], [151, 149, 144]]
    palette = np.array(tones)[RNG.choice(5, 256, p=[.34, .21, .22, .19, .04])]
    palette += RNG.integers(-9, 9, (256, 1))
    palette[0] = [224, 222, 216]

    def sample(values, size):
        image = chips.point(values).resize((size, size), Image.Resampling.LANCZOS)
        return np.array(image, dtype=np.float32)

    colour = np.stack([sample(channel.tolist(), n) for channel in palette.T], axis=-1)
    powder = 3.3 * field(n, .48) + 1.45 * field(n, 3) + 1.15 * field(n, 29)
    save("terrazzo.webp", colour + powder[:, :, None], 89)

    # The cement takes less polish than the stone. Tiny differences in height
    # remain along the cut edges even after grinding.
    n //= 2
    marble = sample([0] + [255] * 255, n) / 255
    height = blur(marble, .65) + .12 * field(n, .83) + .47 * field(n, 6)
    polish = -.86 * marble + .13 * field(n, 1.3) + .14 * field(n, 19)
    relief("polish", height, polish, 78)


def concrete():
    """The foot of the totem: struck concrete with its air bubbles, then the same stone cut open."""
    global RNG
    RNG = np.random.default_rng(4417)
    n = 1024  # 1.4 m, 1.4 mm a pixel.
    y, x = np.mgrid[:n, :n].astype(np.float32)
    holes = np.zeros((n, n), dtype=np.float32)
    for low, high, count in [(.5, 1.1, 1500), (1.1, 2.2, 240), (2.2, 4.2, 26)]:
        for cx, cy, r in zip(RNG.uniform(0, n, count), RNG.uniform(0, n, count), RNG.uniform(low, high, count)):
            k = int(r + 3)
            i, j = np.mgrid[int(cy) - k:int(cy) + k + 1, int(cx) - k:int(cx) + k + 1]
            d = np.hypot(i - cy, (j - cx) * RNG.uniform(.8, 1.2))
            spot = np.clip(r + .5 - d, 0, 1) * np.sqrt(np.clip(1.2 - (d / (r + .6)) ** 2, 0, 1))
            at = i % n, j % n
            holes[at] = np.maximum(holes[at], spot * min(r, 2.4))
    cloud = .8 * field(n, 90) + .55 * field(n, 34) + .3 * field(n, 12)
    skin = .5 * field(n, .8) + .4 * field(n, 2.4)
    relief("concrete", .16 * skin + .5 * field(n, 26) - 1.5 * holes, .62 * unit(cloud) + .3 * skin - 1.5 * holes, 86)
    # Cut with a point: pits, torn edges, the sand and the gravel of the mass.
    marks = np.maximum(field(n, 2.2), .7 * field(n, 4.4) + .3)
    grain = field(n, .75)
    gravel = np.clip(field(n, 3.1) - 1.05, 0, 1) - .7 * np.clip(field(n, 2.3) - 1.5, 0, 1)
    relief("cut", 1.5 * marks + .55 * grain + .8 * field(n, 9), .45 * marks + .55 * grain + 1.5 * gravel, 84)


if __name__ == "__main__":
    import sys
    OUT.mkdir(parents=True, exist_ok=True)
    # Without a name, all of them.
    makers = dict(lime=lime, float=float_marks, terrazzo=terrazzo, concrete=concrete)
    for name in sys.argv[1:] or makers:
        makers[name]()
