"""Drafting views in the coordinates of the photos."""

import sys

import numpy as np
from carve import tmp
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from PIL import Image
from scipy.ndimage import gaussian_filter


def unit(a):
    return a / np.maximum(1.0e-12, np.linalg.norm(a, axis=-1, keepdims=True))


def draft(v, f, model):
    scene = EmbreeScene()
    _mesh = TriangleMesh(scene, v.astype("f"), f.astype("i"))
    pics = []
    for theta in [0, -94, 90, 180]:
        a = np.deg2rad(theta)
        xs = np.array([np.cos(a), np.sin(a), 0])
        ys = np.array([-np.sin(a), np.cos(a), 0])
        h, w = 936, 498
        p = np.arange(w) / 3.0 - w / 6
        q = np.arange(h) / 3.0 + 10
        o = (
            (p[:, None] * xs + q[:, None, None] * np.array([0, 0, 1]) - ys * 150)
            .reshape(-1, 3)
            .astype("f")
        )
        d = np.tile(ys, (len(o), 1)).astype("f")
        hit = scene.run(o, d, query="DISTANCE").reshape(h, w)
        mask = hit < 300
        hit[~mask] = 300
        a, b = np.gradient(gaussian_filter(hit, 1.3) * 3)
        n = unit(np.stack([b, np.ones_like(a), a], axis=-1))
        dt = np.maximum(0, np.sum(n * unit(np.array([0.68, 0.57, -0.7])), axis=-1))
        ao = np.zeros_like(hit)
        for dx in [3, 10, 21, 47]:
            for i in range(12):
                angle = i * np.pi / 6
                qy, qx = np.round([np.sin(angle) * dx, np.cos(angle) * dx]).astype(int)
                diff = 3 * (hit - np.roll(hit, (-qy, -qx), (0, 1)))
                ao += np.clip(
                    (n[:, :, 0] * qx + n[:, :, 1] * diff + n[:, :, 2] * qy)
                    / np.sqrt(dx * dx + diff**2)
                    - 0.05,
                    0,
                    1,
                )
        val = (0.28 + 0.72 * dt) * np.exp(-ao * 0.075)
        rgb = val[:, :, None] * np.array([249.0, 215.0, 166.0])
        rgb[~mask] = [25, 23, 22]
        pics.append(rgb)
    Image.fromarray(np.hstack(pics).astype("uint8")).save(
        tmp / ("audit-" + model + ".jpg"), quality=96
    )


if __name__ == "__main__":
    name = sys.argv[1] if len(sys.argv) > 1 else "form"
    data = np.load(tmp / (name + ".npz"))
    draft(data["v"], data["f"], name)
