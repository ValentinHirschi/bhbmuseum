"""Cut point-chisel relief and add the variations of the honed limestone."""

import numpy as np
from carve import chisel, floor, local, relief, sat, smooth, tmp
from scipy.ndimage import map_coordinates
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components


def unit(a):
    return a / np.maximum(1.0e-15, np.linalg.norm(a, axis=-1, keepdims=True))


def normal(v, f):
    tri = v[f]
    fn = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    n = np.stack(
        [
            sum(np.bincount(f[:, i], fn[:, j], minlength=len(v)) for i in range(3))
            for j in range(3)
        ],
        axis=1,
    )
    return unit(n).astype("f")


def grain(a, b, c, scale, seed):
    rs = np.random.default_rng(seed)
    texture = rs.normal(size=(72, 72, 72)).astype("f")
    return (
        map_coordinates(
            texture, np.array([a, b, c]) / scale + 36, mode="grid-wrap", order=1
        )
        * 1.82
    )


def masks(x, y, t):
    u, v, front = chisel(x, y, t)
    lip = relief(x, y, t)
    # Abrupt changes in finish between the surviving quarry faces, worked
    # stone and the polished figures. The perimeter follows the actual chisel.
    mark = grain(x, y, t, 5.3, 29) * 2 + grain(x, y, t, 1.33, 11) * 1.0

    def patch(cx, cy, ct, rx, ry, rt):
        d = (x - cx) ** 2 / rx**2 + (y - cy) ** 2 / ry**2 + (t - ct) ** 2 / rt**2
        return smooth((1.06 - d) * 4 + mark * 0.16)

    seam = smooth((t - lip + mark + 23) / 12) * smooth((lip - t + mark + 12) / 8)
    fore = smooth((-y - 24) / 9) * patch(-5, -39, 201, 20, 22, 34)
    offside = smooth((-x - 28) / 8) * patch(-39, -12, 206, 17, 32, 25)
    rock = smooth((y - 10) / 13) * patch(13, 29, 161, 57, 35, 35)
    hip = (
        smooth((x - 36) / 7)
        * smooth((t + mark - 134) / 11)
        * smooth((207 + mark - t) / 13)
        * smooth((y + 15) / 17)
    )
    rough = np.maximum.reduce([seam, fore, offside, rock, hip])
    # Keep the near hip polished down to the rough stone just below it.
    rough *= 1 - smooth((x - 7) / 6) * smooth((9 - y) / 6) * smooth(
        (192 + mark - t) / 8
    )
    tip = smooth((t - 148) / 8) * smooth((218 - t) / 6) * smooth((-y - 29) / 7)
    rough *= 1 - tip * smooth((9.0 - abs(x + 23.0 + 0.072 * (t - 171))) / 3.5)
    line = (t - 231) - 0.48 * (u + 48) - 0.0035 * (u + 48) ** 2
    wedge = (
        front
        * smooth((line + mark * 0.27) / 2)
        * smooth((40 - u) / 5)
        * smooth((u + 43) / 4)
    )
    wedge += smooth((-u - 40) / 6) * smooth(
        (0.30 * (t - 213) - (v + 43) + mark * 0.33) / 4
    )
    wedge += smooth((v - 42) / 4) * smooth(
        (-u - 37 - 0.20 * (t - 225) + mark * 0.4) / 2
    )
    return rough, sat(wedge)


def relief_pass(v, f):
    x, y, t = v.T
    u, w = local(x, y)
    rough, wedge = masks(x, y, t)
    n = normal(v, f)
    # Split-edge cuts from overlapping slanting strokes of the pointed chisel.
    warp = grain(x, y, t, 10, 21)
    lead = t + 0.82 * x - 0.51 * y
    edge = grain(lead + 1.5 * warp, x * 0.41, y * 0.36, 2.65, 22)
    rake = grain(lead + warp, x * 0.35, y * 0.31, 1.15, 31)
    fracture = grain(x, y, t, 4.3, 35)
    grit = grain(x, y, t, 0.84, 32)
    scallop = 0.77 * fracture + 0.59 * edge - 0.35 * abs(rake) + 0.12 * grit
    # A second, finer tooth over the triangular unpolished facets.
    tooth = grain(u + 0.38 * t + 0.48 * warp, w * 0.49, t * 0.225, 1.0, 43)
    # Superimpose short crescent-shaped tool impressions on the front neck
    # of the quarry block. Each blow has a steep lip and a gradual exit.
    cuts = np.zeros_like(t)
    for i in range(8):
        cx = -8 + 3.8 * np.sin(i * 0.91)
        along = x - cx
        cross = (t - (175 + 5.0 * i)) + 0.85 * along - 0.042 * along**2
        score = np.exp(-(((cross - 0.26 * warp) / 1.26) ** 2))
        cuts += score * smooth((11 - abs(along)) / 5) * smooth((-y - 26) / 9)
    d = rough * (0.77 * scallop - 1.05 * cuts)
    d += wedge * (
        0.19 * tooth + 0.13 * grain(u + 0.62 * t, t * 0.66, w, 1.18, 44) + 0.07 * grit
    )
    d += (
        0.26 * grain(x, y, t, 17, 61)
        + 0.104 * grain(x, y, t, 6.75, 6)
        + 0.021 * grain(x, y, t, 2.24, 4)
        + 0.007 * grit
    )
    v = v + (d * smooth((floor - t) / 3))[:, None] * n
    # The underside is a plane, seated firmly on the museum pedestal.
    v[v[:, 2] > floor - 0.02, 2] = floor
    return v


if __name__ == "__main__":
    data = np.load(tmp / "form.npz")
    v = data["v"].astype("f")
    f = np.ascontiguousarray(data["f"][:, ::-1], dtype="i")
    # A closed intersection, wholly inside the arm, can create a tiny
    # enclosed shell. Keep only the stone's connected outer surface.
    edges = coo_matrix(
        (np.ones(f.size, dtype="b"), (f.ravel(), np.roll(f, 1, 1).ravel())),
        shape=(len(v), len(v)),
    )
    count, component = connected_components(edges, directed=False)
    if count > 1:
        keep = component == np.bincount(component).argmax()
        f = (np.cumsum(keep) - 1)[f[keep[f[:, 0]]]].astype("i")
        v = v[keep]
    v = relief_pass(v, f)
    np.savez(tmp / "stone.npz", v=v, f=f)
    print("Original", v.shape, f.shape, flush=True)
