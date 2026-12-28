"""Carve Couple as one continuous isosurface. Units here match the front photograph.
x is the image horizontal relative to the base centre, y runs towards the rear
and t increases from the crown down the block. See README for rebuild commands.
"""

import sys
from pathlib import Path

import numpy as np
from scipy.interpolate import CubicSpline, PchipInterpolator
from scipy.ndimage import gaussian_filter
from skimage.measure import marching_cubes

root = Path(__file__).resolve().parents[2]
work = root / ".local/sculpture"
tmp = work / "temp"
tmp.mkdir(exist_ok=True, parents=True)
floor = 316
a = np.deg2rad(-28)
c, s = np.cos(a), np.sin(a)


def local(x, y):
    return c * x + s * y, -s * x + c * y


def sm(a, b, k=2):
    return np.minimum(a, b) - np.square(np.maximum(k - np.abs(a - b), 0)) / (4 * k)


def sx(a, b, k=2):
    return -sm(-a, -b, k)


def sat(x):
    return np.clip(x, 0, 1)


def smooth(t):
    u = sat(t)
    return u * u * (3 - 2 * u)


def relief(x, y, t):
    u, v = local(x, y)
    # Ridges left behind the figures and the two broken ledges over the front planes.
    lip = (
        183
        - 0.60 * v
        + 0.03 * u
        + 5 * np.sin(0.059 * u + 0.046 * v)
        + 3 * np.cos(0.13 * u - 0.025 * v)
    )
    lip -= 15 * np.exp(-((x + 26) ** 2 + (y + 29) ** 2) / 410)
    lip += 16 * np.exp(-((x - 19) ** 2 + (y + 36) ** 2) / 102)
    return lip


def chisel(x, y, t):
    u, v = local(x, y)
    front = smooth((-v - 32) / 11)
    return u, v, front


def quarry(x, y, t):
    u, v = local(x, y)
    # The fan of oblique cuts across the front face. Narrow flutes isolate its edge.
    line = (t - 231) - 0.48 * (u + 48) - 0.0035 * (u + 48) ** 2
    bevel = smooth((u - 30) / 16)
    slope = sat((-line) / 24)
    facet = slope * (1 - bevel) * (2 + sat((255 - t) / 37) * 3)
    d = (
        -v
        - 46
        + facet
        + 1.05 * np.exp(-((line / 1.65) ** 2))
        + 2.05 * smooth(-line / 5)
    )
    d += 3.15 * np.exp(-(((u - 40) / 1.90) ** 2))
    d += 0.7 * np.exp(-(((u + 43) / 1.2) ** 2))
    # Rhomboid plane on the left side, with two inclined margins.
    plane1 = (v + 45) - 0.295 * (t - 214)
    plane2 = (45 - v) - 0.21 * (t - 213)
    side = (
        -u
        - 46
        + 2.7 * smooth(-plane1 / 6)
        + 1.8 * np.exp(-((plane1 / 1.8) ** 2))
        + 2 * smooth(-plane2 / 6)
    )
    d = sx(d, side, 2.1)
    d = sx(d, v - 46 + 1.9 * np.exp(-(((u + 37 + 0.2 * (t - 225)) / 1.6) ** 2)), 2.2)
    d = sx(d, u - 46 + 2.45 * np.exp(-(((v + 40) / 1.65) ** 2)), 2.8)
    d = sx(d, (abs(u) + abs(v) - 88) * 0.707, 1.2)
    lip = relief(x, y, t)
    d += smooth((lip + 6 - t) / 34) * 4.5
    d = sx(d, (lip - t) * 0.85, 8)
    return d


def sculpt(step):
    bins = np.arange(-70, 70 + step, step, dtype="f")
    levels = np.arange(15, floor + 3 * step, step, dtype="f")
    X, Y = bins[:, None], bins[None, :]
    form = np.full((len(levels), len(bins), len(bins)), 120, dtype="f")
    for i, t in enumerate(levels):
        if t >= 110:
            form[i] = quarry(X, Y, t)

    # Each loft is drafted with cross-section centre, two half widths and an
    # optional shear. Near-horizontal incisions are made by the changes of section.
    def loft(rows, k, p=2):
        curve = np.asarray(rows, dtype="f")
        cvals = PchipInterpolator(curve[:, 0], curve[:, 1:], axis=0)
        ts = levels[(levels >= curve[0, 0]) & (levels <= curve[-1, 0])]
        for i, (x, y, rx, ry, *skew) in zip(
            np.searchsorted(levels, ts), cvals(ts).astype("f")
        ):
            dx = (X - x) / max(rx, 0.05)
            dy = (Y - y - (skew[0] if skew else 0) * dx) / max(ry, 0.05)
            if p == 2:
                r = np.sqrt(dx * dx + dy * dy)
            else:
                r = (abs(dx) ** p + abs(dy) ** p) ** (1 / p)
            dist = (r - 1) * min(rx, ry)
            form[i] = sm(form[i], dist, k)

    def sweep(keys, k, sc=(1, 1, 1)):
        # Interpolating a centreline avoids joints in the looping arms.
        key = np.array(keys)
        ds = np.linalg.norm(np.diff(key[:, :3], axis=0), axis=1)
        d = np.r_[0, np.cumsum(ds)]
        path = CubicSpline(d, key, bc_type="natural")(
            np.linspace(0, d[-1], int(d[-1] / (step * 0.82)) + 2)
        )
        Q = np.full_like(form, 120)
        A, B, C = sc
        for x, y, t, r in path.astype("f"):

            def span(axis, ctr, w):
                return slice(*np.searchsorted(axis, [ctr - w, ctr + w]))

            h, j, l = (
                span(levels, t, (r + k) * C),
                span(bins, x, (r + k) * A),
                span(bins, y, (r + k) * B),
            )
            dist = (
                np.sqrt(
                    ((levels[h, None, None] - t) / C) ** 2
                    + ((X[j, :] - x) / A) ** 2
                    + ((Y[:, l] - y) / B) ** 2
                )
                - r
            )
            np.minimum(Q[h, j, l], dist, out=Q[h, j, l])
        band = Q < 119
        form[band] = sm(form[band], Q[band], k)

    # The unpolished shoulders of the block: small left ledge, high right return
    # and a serrated ridge separating the two long descending forms.
    loft(
        [
            (122, 14, 26, 0, 0),
            (133, 15, 26, 17, 11),
            (145, 14, 23, 34, 19),
            (166, 12, 20, 43, 26),
            (186, 10, 18, 44, 23),
            (207, 6, 13, 45, 26),
            (226, 4, 10, 35, 27),
            (251, 3, 10, 10, 10),
        ],
        5,
        2.35,
    )
    loft(
        [
            (179, -34, -14, 0, 0),
            (188, -35, -15, 12, 14),
            (205, -35, -14, 15, 20),
            (227, -34, -11, 18, 24),
            (245, -31, -7, 14, 17),
            (260, -30, -8, 0, 0),
        ],
        5,
    )
    loft(
        [
            (166, -5, -31, 0, 0),
            (173, -5, -32, 11, 12),
            (188, -6, -33, 17, 16),
            (211, -6, -37, 20, 14),
            (225, -7, -35, 18, 12),
            (242, -10, -30, 11, 8),
            (256, -9, -24, 0, 0),
        ],
        4,
    )
    # Seated right hip. A narrow undercut separates it from the inclined leg.
    loft(
        [
            (126, 19, -1, 0, 0),
            (136, 21, -5, 11, 14),
            (145, 24, -6, 18.5, 20),
            (156, 24, -6, 21, 23),
            (178, 24, -7, 19, 21),
            (199, 22, -9, 14, 17),
            (219, 23, -6, 8, 10),
            (234, 22, 0, 0, 0),
        ],
        4.3,
        2.24,
    )
    # Left figure, canted torso with the arc of the raised knee.
    loft(
        [
            (71, -1, 3, 0, 0),
            (77, -2, 3, 7, 11),
            (84, -5, 3, 15, 16),
            (92, -5, 2, 17, 20),
            (110, -6, -2, 18, 26),
            (128, -11, -7, 21, 34),
            (141, -12, -7, 22, 38),
            (154, -15, -5, 22, 35),
            (171, -19, -2, 20, 31),
            (192, -20, 1, 20, 26),
            (215, -18, 0, 15, 20),
            (236, -20, 0, 0, 0),
        ],
        8,
        2.16,
    )
    loft(
        [
            (103, -12, -21, 0, 0),
            (116, -12, -24, 13, 14),
            (132, -15, -26, 18, 20),
            (145, -16, -26, 18, 21),
            (160, -19, -24, 18, 17),
            (177, -20, -22, 15, 12),
            (195, -22, -19, 11, 9),
            (209, -22, -17, 7, 6),
            (218, -22, -15, 0, 0),
        ],
        5,
    )
    # The long arm at the left profile drops almost vertically into a chisel scar.
    sweep(
        [
            (-18, -3, 94, 10.6),
            (-25, -3.4, 116, 10.2),
            (-31, -4.5, 142, 9.9),
            (-34, -5, 162, 9.2),
            (-35, -6, 182, 7.5),
            (-35, -7, 198, 3),
        ],
        1.85,
        (1, 1.14, 1),
    )
    # Narrow diagonal carving extending to the rough ledge near the front.
    sweep(
        [
            (-21, -35, 155, 7.1),
            (-23, -38, 167, 7.0),
            (-25, -39, 187, 6.2),
            (-26, -38, 205, 4.1),
            (-27, -36, 217, 1.9),
        ],
        2.75,
        (0.92, 1.14, 1),
    )
    # Second torso: swept back into the block, waist set in below the arm.
    loft(
        [
            (69, 23, 7, 0, 0, 0),
            (74, 23, 6, 9, 10, 0),
            (78, 23, 5, 18, 16, 2),
            (84, 23, 4, 22, 21, 2),
            (100, 22, 4, 23, 23, 2),
            (114, 21, 5, 24, 21, 2),
            (127, 20, 2, 24, 20, 1),
            (137, 19, 4, 22, 17, 1),
            (153, 19, 1, 17, 14, 0),
            (173, 18, 1, 5, 6, 0),
        ],
        7,
        2.15,
    )
    # Matched hand-polished lobes under the collar, rounded on the undersides.
    loft(
        [
            (76, 11, -9, 0, 0),
            (82, 10, -15, 7, 12),
            (90, 8, -21, 11, 17),
            (99, 8, -25, 11, 17),
            (106, 9, -25, 9, 13),
            (111, 11, -20, 5, 9),
            (113, 11, -19, 0, 0),
        ],
        4.2,
    )
    loft(
        [
            (75, 25, -9, 0, 0),
            (82, 25, -14, 9, 11),
            (89, 23, -20, 12, 15),
            (98, 22, -23, 13, 16),
            (105, 21, -24, 11, 13),
            (111, 20, -19, 7, 9),
            (114, 19, -17, 0, 0),
        ],
        2.2,
    )
    # Arm enclosing the other figure. Elbow sweeps forward, hand turns back.
    sweep(
        [
            (39, 7, 84, 10.1),
            (39, -1, 97, 11.5),
            (34, -13, 112, 12.0),
            (28, -23, 120, 11.9),
            (17, -29, 121.5, 9.5),
            (6, -31, 120.5, 8.6),
            (-3, -32, 118, 8.0),
            (-9, -30, 115, 6.1),
        ],
        4.5,
        (0.95, 1, 1),
    )
    sweep(
        [
            (-3, -35, 117, 7.1),
            (-7, -39, 120, 6.5),
            (-7, -41, 126, 5.8),
            (-3, -43, 131, 4.3),
            (3, -40, 133, 2.4),
        ],
        2.5,
    )
    sweep(
        [
            (-4, -40, 119, 3.65),
            (-4, -43, 122, 3.85),
            (-2, -44, 126, 3.1),
            (2, -43, 129, 2.15),
        ],
        1.25,
    )
    # A softly cut second wrist and the touch of fingers behind the shoulder.
    sweep(
        [
            (-19, 7, 92, 6),
            (-17, 16, 91.5, 6),
            (-11, 22, 101, 6.5),
            (1, 23, 111, 7),
            (14, 21, 114, 6.2),
            (20, 20, 112, 4),
        ],
        4.4,
    )
    # Smaller head and its narrowing root. Both profiles are asymmetric,
    # approaching each other near the brow and opening below the jaws.
    loft(
        [
            (29, 2, 4, 0, 0),
            (30, 1, 4, 6, 6),
            (33, -1, 3, 11, 11),
            (39, -3, 1, 15.6, 16.6),
            (47, -4, -1, 17, 21),
            (53, -4, -1, 16, 20),
            (61, -2, 1, 13, 16),
            (68, 0, 3, 8, 10),
            (73, -1, 4, 8.4, 10),
            (82, -2, 5, 12, 12),
            (90, -3, 3, 9, 8),
            (97, -2, 2, 0, 0),
        ],
        5.4,
        2.2,
    )
    loft(
        [
            (20, 22, 4, 0, 0, 0),
            (21, 22, 4, 5.2, 6, -0.1),
            (24, 22, 3, 10.8, 11.6, 0),
            (31, 23, 1.5, 15.6, 18.1, 0),
            (40, 24, -1.8, 17.9, 23.4, 0),
            (46, 24.5, -2.1, 18.4, 25, 0),
            (54, 25.4, -0.4, 17.9, 24.2, 1),
            (62, 25, 3.75, 14.6, 19.6, 1),
            (68, 25, 8.35, 10.1, 14.2, 0),
            (73, 25, 7, 10.5, 12, 0),
            (79, 25, 6, 12, 12, 0),
            (88, 25, 4, 9, 8, 0),
            (95, 25, 4, 0, 0, 0),
        ],
        3.3,
        2.14,
    )
    # A thin web of stone is visible in shadow between the necks.
    loft(
        [
            (46, 11, 8, 0, 0),
            (56, 10, 9, 10, 9),
            (68, 10, 9, 10, 7.5),
            (75, 11, 9, 12, 9),
            (85, 11, 7, 13, 12),
            (95, 11, 5, 0, 0),
        ],
        4.6,
    )
    # Keep the top caps round, with a slightly softer finish across the brows.
    np.clip(form, -4, 4, out=form)
    form = gaussian_filter(form, 0.94 / step, truncate=2.6)
    crown = levels < 87
    weight = smooth((83 - levels[crown, None, None]) / 12)
    form[crown] += weight * (
        gaussian_filter(form[crown], 1.25 / step, truncate=2.6) - form[crown]
    )
    form = np.maximum(form, levels[:, None, None] - floor)
    verts, faces, _, _ = marching_cubes(
        form, 0, gradient_direction="ascent", allow_degenerate=False
    )
    verts = verts[:, [1, 2, 0]] * step + np.array([bins[0], bins[0], levels[0]])
    return verts, faces


if __name__ == "__main__":
    step = float(sys.argv[1])
    v, f = sculpt(step)
    print(v.shape, f.shape, v.min(0), v.max(0), flush=True)
    np.savez(tmp / "form.npz", v=v, f=f)
