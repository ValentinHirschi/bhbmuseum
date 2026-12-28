"""Regenerate the local museum maps. See README.md for sources and requirements."""
from io import BytesIO
from pathlib import Path
import subprocess
from zipfile import ZipFile

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter

OUT = Path(__file__).resolve().parents[2] / "public" / "surfaces"
OUT.mkdir(exist_ok=True)


def download(url):
    return BytesIO(subprocess.check_output([
        "curl", "-fsSL", "--retry", "2", "-A", "BhBMuseum/1.0 (asset preparation)", url
    ]))


def read(source, size=2048, mode="L"):
    image = Image.open(source).convert(mode)
    if image.size != (size, size):
        image = image.resize((size, size), Image.Resampling.LANCZOS)
    return np.array(image, dtype=np.float32)


def polyhaven(name, channel, size=2048, mode="L"):
    url = f"https://dl.polyhaven.org/file/ph-assets/Textures/jpg/2k/{name}/{name}_{channel}_2k.jpg"
    return read(download(url), size, mode)


def save(name, data, quality, size=None):
    if size:
        image = Image.fromarray(np.clip(np.rint(data), 0, 255).astype(np.uint8))
        data = np.asarray(image.resize((size, size), Image.Resampling.LANCZOS), dtype=np.float32)
    # Soften one texel across the wrap to counter independent edge filtering
    # and the slightly higher quantization error at JPEG / WebP block boundaries.
    for axis in (0, 1):
        rows = np.swapaxes(data, axis, 0)
        diff = (rows[0] - rows[-1]) * 0.20
        rows[0] -= diff
        rows[-1] += diff
    image = Image.fromarray(np.clip(np.rint(data), 0, 255).astype(np.uint8))
    if name.endswith(".jpg"):
        # Keep the fine, directional detail in both tangent-space channels.
        image.save(OUT / name, quality=quality, subsampling=0, optimize=True)
    else:
        image.save(OUT / name, quality=quality, method=6)


def centered(data):
    return data - data.mean(axis=(0, 1), dtype=np.float64).astype(np.float32)


def blur(data, sigma):
    return gaussian_filter(data, sigma, mode="wrap")


def color(rgb, tone):
    return np.array(rgb, dtype=np.float32) + centered(tone)[:, :, None]


def stone():
    archive = ZipFile(download("https://ambientcg.com/get?file=Travertine009_2K-JPG.zip"))
    tone = centered(read(archive.open("Travertine009_2K-JPG_Color.jpg")))
    rough = centered(read(archive.open("Travertine009_2K-JPG_Roughness.jpg")))

    # Reduce the long bands so they stay quiet across an entire gallery.
    # Fine pinholes are concentrated along the stone's natural strata.
    rng = np.random.default_rng(414)
    grain = rng.standard_normal(tone.shape, dtype=np.float32)
    ridges = blur(grain, (1.1, 2.3))
    field = ridges / ridges.std() + grain * 0.38 - blur(tone, 3) * 0.035
    pores = np.clip(field - 1.92, 0, 1.9)
    mineral = tone * 0.82 - blur(tone, 12) * 0.34
    save("floor.webp", color([192, 185, 173], mineral - 15 * pores), 92)

    # Shallow filled pores in a smooth plane. Image rows run opposite UV +V.
    height = blur(0.013 * tone - 0.56 * pores, 0.75)
    dy = (np.roll(height, -1, axis=0) - np.roll(height, 1, axis=0)) / 2
    dx = (np.roll(height, -1, axis=1) - np.roll(height, 1, axis=1)) / 2
    scale = 127.5 / np.sqrt(1 + dx * dx + dy * dy)
    normals = np.stack([-dx * scale, dy * scale, scale], axis=-1)
    save("floor-normal.jpg", normals + 127.5, 88, 1536)
    save("floor-roughness.webp", 108 + 3.5 * rough + 38 * pores, 84, 1024)


def wall():
    tone = centered(polyhaven("white_plaster_02", "diff", 1024))
    # Keep the fine lime grain while suppressing age marks and broad staining.
    plaster = 0.20 * tone - 0.14 * blur(tone, 7)
    save("wall.webp", color([232, 229, 220], 9 * np.tanh(plaster / 9)), 94)
    normal = polyhaven("white_plaster_02", "nor_gl", 1024, "RGB")
    normal[:, :, :2] = centered(normal[:, :, :2]) + 127.5
    save("wall-normal.jpg", normal, 88)


def oak():
    veneer = polyhaven("oak_veneer_01", "diff", mode="RGB")
    save("oak.webp", [196, 155, 107] + 0.93 * centered(veneer), 87)
    normal = polyhaven("oak_veneer_01", "nor_gl", 1536, "RGB")
    save("oak-normal.jpg", normal, 92)
    rough = centered(polyhaven("oak_veneer_01", "rough", 1024))
    save("oak-roughness.webp", 125 + 0.36 * rough, 83)


if __name__ == "__main__":
    stone()
    wall()
    oak()
