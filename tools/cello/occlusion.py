"""Occlusion ambiante par sommet, calculée dans Blender (appelé par model.py)."""
import sys
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

folder = sys.argv[-1]
data = np.load(folder+'/mesh.npz')
names = [k[:-2] for k in data.files if k.endswith('_p')]
points, faces, first = [], [], 0
for k in names:
    if k == 'Interior':
        continue
    points.append(data[k+'_p']); faces.append(data[k+'_f']+first)
    first += len(points[-1])
tree = BVHTree.FromPolygons(np.vstack(points).tolist(), np.vstack(faces).tolist(), all_triangles=True)
# Mêmes directions pour tous les sommets : aucune moucheture sur le vernis.
n = 220
i = np.arange(n)+.5
z = 1-2*i/n
a = np.pi*(1+5**.5)*i
rays = np.stack([np.cos(a)*np.sqrt(1-z*z), z, np.sin(a)*np.sqrt(1-z*z)], 1)
vectors = [Vector(r) for r in rays]
REACH = .30
result = {}
for k in names:
    p, m = data[k+'_p'], data[k+'_n']
    ao = np.ones(len(p))
    if k != 'Interior':
        weight = np.maximum(m@rays.T-.04, 0)
        for v in range(len(p)):
            o = Vector(p[v]+m[v]*.0005)
            w = weight[v]
            lost = 0.
            for r in np.nonzero(w)[0]:
                d = tree.ray_cast(o, vectors[r], REACH)[3]
                if d is not None:
                    lost += w[r]*(1-(d/REACH)**.7)
            ao[v] = 1-lost/w.sum()
    result[k] = np.clip(ao, 0, 1)
np.savez(folder+'/ao.npz', **result)
