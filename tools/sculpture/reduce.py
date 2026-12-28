"""Run in Blender in background mode, quadric edge collapse keeping manifold topology."""

from pathlib import Path

import bpy
import numpy as np

tmp = Path(__file__).resolve().parents[2] / ".local/sculpture/temp"


def load(data):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    v, f = data["v"].astype("f"), data["f"].astype("i")
    m = bpy.data.meshes.new("Couple | Jura")
    m.vertices.add(len(v))
    m.vertices.foreach_set("co", v.ravel())
    m.loops.add(f.size)
    m.loops.foreach_set("vertex_index", f.ravel())
    m.polygons.add(len(f))
    m.polygons.foreach_set("loop_start", np.arange(0, f.size, 3, dtype="i"))
    m.update(calc_edges=True)
    m.validate(verbose=False)
    obj = bpy.data.objects.new("Couple", m)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active = obj
    return obj


if __name__ == "__main__":
    ob = load(np.load(tmp / "stone.npz"))
    mod = ob.modifiers.new("Sculptural relief", "DECIMATE")
    mod.ratio = 174000 / len(ob.data.polygons)
    mod.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=mod.name)
    m = ob.data
    v = np.zeros((len(m.vertices), 3), "f")
    m.vertices.foreach_get("co", v.ravel())
    f = np.zeros((len(m.polygons), 3), "i")
    m.loops.foreach_get("vertex_index", f.ravel())
    v[v[:, 2] > 315.98, 2] = 316.0
    np.savez(tmp / "tour.npz", v=v, f=f)
    print("Gallery edition", v.shape, f.shape)
