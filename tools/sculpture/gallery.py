"""Bake mineral grain and short-range occlusion, then package a core glTF 2.0 GLB."""

import json
import struct
from io import BytesIO

import numpy as np
from carve import floor, root, tmp
from embreex.mesh_construction import TriangleMesh
from embreex.rtcore_scene import EmbreeScene
from PIL import Image
from scipy.ndimage import gaussian_filter
from stone import grain, normal, unit


def limestone():
    rng = np.random.default_rng(268)

    def strata(width):
        a = gaussian_filter(rng.standard_normal((768, 768)), width, mode="wrap")
        return a / a.std()

    chalk = strata(0.46)
    fine = strata(1.1)
    shell = strata(2.4)
    ooid = strata(6)
    dots = np.clip((shell + 0.48 * fine - 2.12) * 0.8, 0, 1)
    pores = np.clip((fine + 0.44 * chalk - 2.0) * 0.72, 0, 1)
    white = np.clip((fine + 0.3 * chalk + 2.8) * -1.1, 0, 1)
    val = (
        chalk * 0.012
        + fine * 0.015
        + shell * 0.013
        + ooid * 0.01
        + white * 0.09
        - 0.14 * dots
        - 0.085 * pores
    )
    hue = ooid * 0.008 + shell * 0.01 - dots * 0.055
    albedo = np.array([235, 218, 188]) * (1.0 + val[..., None]) + hue[..., None] * [
        0,
        65,
        230,
    ]
    height = 0.068 * chalk + 0.15 * fine + 0.092 * shell - 0.73 * pores - 0.32 * dots
    du, dv = np.gradient(height)
    n = (unit(np.stack([-dv, du, np.ones_like(dv)], axis=-1)) * 0.5 + 0.5) * 255

    def encode(rgb, fmt):
        b = BytesIO()
        Image.fromarray(np.clip(rgb, 0, 255).astype("uint8")).save(
            b, fmt, quality=94, subsampling=0
        )
        return b.getvalue()

    return encode(albedo, "JPEG"), encode(n, "JPEG")


def occlusion(v, f, n):
    scene = EmbreeScene()
    _mesh = TriangleMesh(scene, v.astype("f"), f.astype("i"))
    ao = np.zeros(len(v))
    count = 80
    phi = (np.sqrt(5) - 1) * np.pi
    for j in range(count):
        t = j * phi
        z = 2 * (j + 0.5) / count - 1
        r = np.sqrt(1 - z * z)
        direction = np.array([np.cos(t) * r, np.sin(t) * r, z], dtype="f")
        dot = n @ direction
        mask = dot > 0
        p = (v[mask] + 0.135 * n[mask]).astype("f")
        d = np.broadcast_to(direction, p.shape).copy()
        hit = scene.run(p, d, query="DISTANCE")
        ao[mask] += np.clip(1.0 - hit / 38, 0, 1) * dot[mask] * 4 / count
    return 1.0 - np.clip(ao * 0.65, 0, 0.62)


def tint(v):
    x, y, t = v.T
    ochre = grain(x, y, t, 14, 15) * 0.025 + grain(x, y, t, 4, 77) * 0.017
    var = grain(x, y, t, 1.27, 26) * 0.026 + grain(x, y, t, 7, 51) * 0.016
    rust = np.maximum(grain(x, y, t, 1.58, 41) - 1.95, 0) * 0.075
    return np.clip(
        0.90
        + var[:, None]
        + ochre[:, None] * [0.4, 1, 1.8]
        - rust[:, None] * [1, 1.5, 2],
        0,
        1,
    )


def glb(v, f):
    # The side lengths of the dressed stone are measured in the three
    # catalogue directions. In the display orientation the front faces +Z.
    stone = np.copy(v)
    n = normal(v, f)
    colours = tint(v) * occlusion(v, f, n)[:, None]
    v = np.column_stack((v[:, 0], floor - v[:, 2], -v[:, 1]))
    v *= np.array([0.3, 0.8, 0.3]) / np.ptp(v, axis=0)
    f = np.ascontiguousarray(f[:, ::-1])
    n = normal(v, f)
    # Triangles pick one of three grain directions. Duplicate only the indices
    # along projection seams. The underlying normals are shared across seams.
    a, b, c = v[f].transpose(1, 0, 2)
    axis = np.argmax(abs(np.cross(b - a, c - a)), axis=1)
    ids, mapped = np.unique(f + axis[:, None] * len(v), return_inverse=True)
    idx = ids % len(v)
    axis = ids // len(v)
    p = stone[idx][:, [0, 2, 1]]
    uv = (
        np.column_stack(
            [p[np.arange(len(p)), (axis + 1) % 3], p[np.arange(len(p)), (axis + 2) % 3]]
        )
        / 67
    )
    points = v[idx].astype("<f4")
    normals = n[idx].astype("<f4")
    colours = np.column_stack([colours[idx], np.ones(len(idx))])
    print(
        "Extent",
        np.ptp(points, axis=0),
        "triangles",
        len(f),
        "packed vertices",
        len(points),
        flush=True,
    )
    binary = bytearray()
    views = []
    access = []

    def write(b, target=None):
        binary.extend(b"\0" * (-len(binary) % 4))
        views.append({"buffer": 0, "byteOffset": len(binary), "byteLength": len(b)})
        if target:
            views[-1]["target"] = target
        binary.extend(b)
        return len(views) - 1

    def put(a, dim, component, **kwargs):
        target = 34963 if dim == "SCALAR" else 34962
        access.append(
            dict(
                bufferView=write(a.tobytes(), target),
                componentType=component,
                count=len(a),
                type=dim,
                **kwargs,
            )
        )
        return len(access) - 1

    attributes = {
        "POSITION": put(
            points, "VEC3", 5126, min=points.min(0).tolist(), max=points.max(0).tolist()
        ),
        "NORMAL": put(normals, "VEC3", 5126),
        "TEXCOORD_0": put(uv.astype("<f4"), "VEC2", 5126),
        "COLOR_0": put(
            np.round(colours * 255).astype("uint8"), "VEC4", 5121, normalized=True
        ),
    }
    primitive = {
        "attributes": attributes,
        "indices": put(mapped.astype("<u4").ravel(), "SCALAR", 5125),
        "material": 0,
    }
    textures = limestone()
    images = [{"bufferView": write(im), "mimeType": "image/jpeg"} for im in textures]
    material = {
        "name": "Calcaire du Jura",
        "pbrMetallicRoughness": {
            "baseColorTexture": {"index": 0},
            "metallicFactor": 0.0,
            "roughnessFactor": 0.68,
        },
        "normalTexture": {"index": 1, "scale": 0.64},
    }
    gltf = {
        "asset": {"version": "2.0", "generator": "Couple | Blender and Python"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0, "name": "Couple"}],
        "meshes": [{"name": "Couple", "primitives": [primitive]}],
        "materials": [material],
        "images": images,
        "textures": [{"source": 0}, {"source": 1}],
        "buffers": [{"byteLength": len(binary)}],
        "bufferViews": views,
        "accessors": access,
    }
    js = json.dumps(gltf, ensure_ascii=True, separators=(",", ":")).encode()
    js += b" " * (-len(js) % 4)
    binary.extend(b"\0" * (-len(binary) % 4))
    out = root / "public/sculpture/couple.glb"
    out.parent.mkdir(parents=True, exist_ok=True)
    with (tmp / "couple.glb").open("wb") as data:
        data.write(
            struct.pack(
                "<4sIII4s", b"glTF", 2, 28 + len(js) + len(binary), len(js), b"JSON"
            )
        )
        data.write(js)
        data.write(struct.pack("<I4s", len(binary), b"BIN\0"))
        data.write(binary)
    (tmp / "couple.glb").replace(out)
    print(out, out.stat().st_size, "bytes")


if __name__ == "__main__":
    data = np.load(tmp / "tour.npz")
    glb(data["v"], data["f"])
