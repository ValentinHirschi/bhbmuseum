"""Make the standalone Blender master and a Cycles portrait under soft studio light.
Run with blender -b --factory-startup -P tools/sculpture/studio.py -- [draft|web|final].
"""

import os
import sys
from math import cos, pi, radians, sin
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from reduce import load, tmp

root = tmp.parents[2]
out = tmp.parent
mode = sys.argv[-1]
web = mode == "web"
draft = mode != "final"
if web:
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(root / "public/sculpture/couple.glb"))
    art = next(o for o in bpy.context.scene.objects if o.type == "MESH")
else:
    data = np.load(tmp / "stone.npz")
    v, f = data["v"].astype("f"), data["f"].astype("i")
    v[:, 2] = 316 - v[:, 2]
    v *= np.array([0.30, 0.30, 0.80]) / np.ptp(v, axis=0)
    art = load({"v": v, "f": np.ascontiguousarray(f[:, ::-1])})
    art.data.polygons.foreach_set("use_smooth", np.ones(len(f), dtype=bool))

scene = bpy.context.scene
scene.name = "Couple | Calcaire du Jura"
scene.unit_settings.system = "METRIC"
scene.render.engine = "CYCLES"
bpy.context.preferences.filepaths.save_version = 0
scene.cycles.samples = 12 if draft else 72
scene.cycles.use_denoising = True
scene.cycles.max_bounces = 6
scene.cycles.diffuse_bounces = 3
scene.cycles.use_adaptive_sampling = True
scene.cycles.adaptive_threshold = 0.035 if draft else 0.008
prefs = bpy.context.preferences.addons["cycles"].preferences
try:
    prefs.compute_device_type = "METAL"
    prefs.get_devices()
    for dev in prefs.devices:
        dev.use = dev.type == "METAL"
    if any(d.use for d in prefs.devices):
        scene.cycles.device = "GPU"
except TypeError:
    pass
scene.render.resolution_x = 652 if draft else 1800
scene.render.resolution_y = 912 if draft else 2520
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = "PNG"
scene.render.image_settings.color_mode = "RGB"
scene.render.image_settings.color_depth = "8" if draft else "16"
scene.view_settings.view_transform = "AgX"
scene.view_settings.look = "AgX - Medium High Contrast"
scene.view_settings.exposure = -0.98
scene.world = bpy.data.worlds.new("Soft studio bounce")
scene.world.color = (0.052, 0.062, 0.08)


def simple(name, colour, rough=0.64):
    mat = bpy.data.materials.new(name)
    if not mat.node_tree:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    bsdf.inputs["Base Color"].default_value = (*colour, 1)
    bsdf.inputs["Roughness"].default_value = rough
    return mat, bsdf


def limestone():
    mat, bsdf = simple("Jura | Chalk, shell, ochre", (0.79, 0.64, 0.42), 0.62)
    bsdf.location = (910, 480)
    bsdf.inputs["IOR"].default_value = 1.49
    bsdf.inputs["Subsurface Weight"].default_value = 0.065
    bsdf.inputs["Subsurface Scale"].default_value = 0.0012
    nodes = mat.node_tree.nodes
    nodes.get("Material Output").location = (1240, 490)
    connect = mat.node_tree.links.new

    def node(t, name, x, y):
        n = nodes.new(t)
        n.name = n.label = name
        n.location = (x, y)
        return n

    coords = node("ShaderNodeTexCoord", "Metric space", -1420, 200)

    def noise(label, freq, detail, rough, distort, y):
        v = node("ShaderNodeTexNoise", label, -1110, y)
        connect(coords.outputs["Object"], v.inputs["Vector"])
        for name, val in zip(
            ["Scale", "Detail", "Roughness", "Distortion"],
            [freq, detail, rough, distort],
        ):
            v.inputs[name].default_value = val
        return v.outputs["Fac"]

    def ramp(inp, label, vals, x, y):
        v = node("ShaderNodeValToRGB", label, x, y)
        connect(inp, v.inputs["Fac"])
        col = v.color_ramp
        col.elements.remove(col.elements[1])
        for i, (pos, r, g, b) in enumerate(vals):
            el = col.elements.new(pos) if i else col.elements[0]
            el.position = pos
            el.color = (r, g, b, 1)
        return v.outputs[0]

    def multiply(a, b, label, x, y):
        v = node("ShaderNodeMixRGB", label, x, y)
        v.blend_type = "MULTIPLY"
        v.inputs[0].default_value = 1.0
        connect(a, v.inputs[1])
        connect(b, v.inputs[2])
        return v.outputs[0]

    beds = noise("Sedimentary clouds", 15.5, 5.2, 0.62, 0.17, 950)
    fossil = noise("Fossil flecks", 182, 2.4, 0.61, 0.27, 550)
    pits = noise("Pores", 550, 2.1, 0.57, 0.085, 140)
    grains = noise("Calcite crystals", 1890, 2.0, 0.57, 0.03, -260)
    tone = ramp(
        beds,
        "Warm grey to pale straw",
        [
            (0.26, 0.59, 0.453, 0.29),
            (0.485, 0.78, 0.65, 0.46),
            (0.75, 0.91, 0.812, 0.644),
        ],
        -800,
        935,
    )
    mottling = ramp(
        fossil,
        "Ochre and calcite",
        [
            (0.21, 0.43, 0.285, 0.15),
            (0.335, 0.8, 0.731, 0.64),
            (0.445, 0.951, 0.931, 0.89),
            (0.67, 1.0, 1.0, 1.0),
        ],
        -800,
        550,
    )
    freckle = ramp(
        pits,
        "Mineral inclusions",
        [
            (0.22, 0.42, 0.293, 0.20),
            (0.30, 0.73, 0.658, 0.53),
            (0.39, 0.945, 0.929, 0.881),
            (0.71, 1.0, 1.0, 1.0),
        ],
        -800,
        140,
    )
    fine = ramp(
        grains,
        "Particle variation",
        [(0.23, 0.795, 0.77, 0.73), (0.59, 1.0, 1.0, 1.0)],
        -800,
        -258,
    )
    a = multiply(tone, mottling, "Stone and fossils", -420, 820)
    b = multiply(freckle, fine, "Granules", -420, 185)
    albedo = multiply(a, b, "Limestone", -70, 613)
    connect(albedo, bsdf.inputs["Base Color"])
    r = ramp(
        fossil,
        "Honed finish",
        [(0.24, 0.74, 0.74, 0.74), (0.69, 0.5, 0.5, 0.5)],
        260,
        316,
    )
    connect(r, bsdf.inputs["Roughness"])

    def bump(label, src, strength, distance, x, y, base=None):
        v = node("ShaderNodeBump", label, x, y)
        v.inputs["Strength"].default_value = strength
        v.inputs["Distance"].default_value = distance
        connect(src, v.inputs["Height"])
        if base is not None:
            connect(base, v.inputs["Normal"])
        return v.outputs[0]

    broken = bump("Shell detail", mottling, 0.39, 0.00075, -42, -40)
    chips = bump("Pitting", freckle, 0.42, 0.00045, 205, -81, broken)
    tooth = bump("Fine grain", grains, 0.34, 0.000175, 470, -125, chips)
    connect(tooth, bsdf.inputs["Normal"])
    return mat


if not web:
    art.data.materials.append(limestone())
art["Title"] = "Couple"
art["Material"] = "Calcaire du Jura"
art["Source"] = "Sculptural interpretation from four supplied photographs"
art["Height (m)"] = 0.8
print("Sculpture dimensions", tuple(art.dimensions), flush=True)

studio = bpy.data.collections.new("Studio")
scene.collection.children.link(studio)


def aim(ob, at):
    ob.rotation_euler = (Vector(at) - ob.location).to_track_quat("-Z", "Y").to_euler()


def area(name, loc, at, power, size, colour, height=None):
    lum = bpy.data.lights.new(name, "AREA")
    lum.energy = power
    lum.color = colour
    lum.shape = "DISK" if height is None else "RECTANGLE"
    lum.size = size
    if height is not None:
        lum.size_y = height
    o = bpy.data.objects.new(name, lum)
    studio.objects.link(o)
    o.location = loc
    aim(o, at)
    return o


# Seamless charcoal cyclorama. No plinth is included in the artwork mesh.
curve = [(-6, -0.00012), (0.50, -0.00012)]
for j in range(1, 49):
    phi = pi * 0.5 * j / 48
    curve.append((0.5 + 0.6 * sin(phi), -0.00012 + 0.60 * (1 - cos(phi))))
curve.append((1.1, 5))
m = bpy.data.meshes.new("Sweep")
m.from_pydata(
    [(x, y, z) for y, z in curve for x in [-6, 6]],
    [],
    [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(len(curve) - 1)],
)
for p in m.polygons:
    p.use_smooth = True
m.materials.append(simple("Graphite paper", (0.032, 0.034, 0.038), 0.91)[0])
back = bpy.data.objects.new("Seamless backdrop", m)
studio.objects.link(back)
area(
    "Window | right",
    (1.0, -0.52, 1.10),
    (0.01, 0, 0.46),
    41,
    0.46,
    (1.0, 0.925, 0.818),
    0.71,
)
area(
    "Bounce | left",
    (-0.85, -0.48, 0.77),
    (0.02, 0, 0.34),
    3.8,
    0.82,
    (0.788, 0.877, 1.0),
)
area(
    "Rim | upper left",
    (-0.50, 0.48, 1.045),
    (0.04, 0.02, 0.51),
    13,
    0.36,
    (1.0, 0.94, 0.862),
    0.72,
)
area(
    "Skylight | crown",
    (0.12, 0.02, 1.42),
    (0.01, 0, 0.51),
    2.8,
    0.55,
    (1.0, 0.976, 0.9),
)
area(
    "Grazing | relief",
    (-0.46, -0.55, 0.16),
    (0, -0.05, 0.27),
    1.15,
    0.52,
    (1.0, 0.90, 0.81),
)
camera = bpy.data.cameras.new("Portrait | 86 mm")
camera.lens = 86
camera.sensor_fit = "VERTICAL"
camera.sensor_height = 36
ob = bpy.data.objects.new("Portrait", camera)
studio.objects.link(ob)
scene.camera = ob
angle = radians(float(os.environ.get("ANGLE", "6")))
ob.location = (0.016 + 2.39 * sin(angle), -2.39 * cos(angle), 0.524)
back.rotation_euler.z = angle
aim(ob, (0.017, 0, 0.402))
for o in bpy.context.selected_objects:
    o.select_set(False)
art.select_set(True)
bpy.context.view_layer.objects.active = art
for screen in bpy.data.screens:
    for space in screen.areas:
        if space.type == "VIEW_3D":
            space.spaces.active.region_3d.view_perspective = "CAMERA"
            space.spaces.active.overlay.show_overlays = False
            space.spaces.active.clip_start = 0.002
scene.render.filepath = str((tmp / (mode + ".png")) if draft else (out / "Couple.png"))
if not draft:
    scene.render.filepath = "//Couple.png"
    bpy.ops.wm.save_as_mainfile(filepath=str(out / "Couple.blend"), compress=True)
    scene.render.filepath = str(out / "Couple.png")
bpy.ops.render.render(write_still=True)
