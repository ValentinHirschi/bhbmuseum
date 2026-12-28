"""Original LC2 Petit Modèle study. Run with Blender in background mode.

Dimensions in mm in a Y-up frame. The camera-facing arms are at +Z.
The glTF has three indexed meshes. WebGL supplies the two leather maps.
"""
from pathlib import Path
from math import cos, sin, sqrt, pi
import os

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree
import numpy as np

root = Path(__file__).resolve().parents[2]
out = root / 'public/chair'
out.mkdir(exist_ok=True, parents=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def unit(v):
    return v / np.linalg.norm(v, axis=-1, keepdims=True)


class Batch:
    def __init__(self, name, color, roughness, metalness=0):
        self.points, self.faces, self.uvs, self.tint = [], [], [], []
        self.material = mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        mat.use_backface_culling = True
        shader = mat.node_tree.nodes.get('Principled BSDF')
        shader.inputs['Base Color'].default_value = (*color, 1)
        shader.inputs['Roughness'].default_value = roughness
        shader.inputs['Metallic'].default_value = metalness

    def grid(self, points, uv=None, tint=1, loop=False, weld=None):
        # Keep upholstery normals continuous across UV seams.
        indices = []
        for row in points:
            ring = []
            for p in row:
                i = len(self.points)
                if weld is not None:
                    i = weld.setdefault(tuple(p.round(4)), i)
                if i == len(self.points):
                    self.points.append((p[0]/1000, -p[2]/1000, p[1]/1000))
                    self.tint.append(tint)
                ring.append(i)
            indices.append(ring)
        for j in range(1, len(indices)):
            for i in range(0 if loop else 1, len(indices[0])):
                face = [(j-1, i-1), (j-1, i), (j, i), (j, i-1)]
                self.faces.append([indices[a][b] for a, b in face])
                if uv is not None:
                    self.uvs.extend(uv[a, b] for a, b in face)

    def build(self):
        mesh = bpy.data.meshes.new(self.material.name)
        mesh.from_pydata(self.points, [], self.faces, shade_flat=False)
        mesh.materials.append(self.material)
        if self.uvs:
            layer = mesh.uv_layers.new(name='Hide')
            layer.uv.foreach_set('vector', np.asarray(self.uvs, dtype='f').ravel())
        mesh.update()
        self.obj = bpy.data.objects.new(mesh.name, mesh)
        scene.collection.objects.link(self.obj)
        return self.obj


hide = Batch('Leather', (1, 1, 1), .437)
steel = Batch('Chrome', (.78, .81, .83), .145, .985)
rubber = Batch('Glides', (.008, .007, .006), .72)


def tube(batch, points, radius, count, tint=1):
    # Transport the cross section around the path, including the two elbows
    # where the uprights bend out and then wrap around the outside of the arm.
    tangent = unit(np.diff(points, axis=0))
    tangent = unit(np.vstack([tangent[0], tangent[1:]+tangent[:-1], tangent[-1]]))
    normal = np.eye(3)[np.argmin(abs(tangent[0]))]
    normals = []
    for t in tangent:
        normal = unit(normal - normal.dot(t)*t)
        normals.append(normal)
    normal = np.array(normals)
    b = np.cross(tangent, normal)
    phi = 2*pi*np.arange(count)[None, :, None]/count
    shell = points[:, None] + radius*(np.cos(phi)*normal[:, None] + np.sin(phi)*b[:, None])
    uv = None
    if batch is hide:
        # Edging is bound from a single narrow strip.
        uv = np.zeros((*shell.shape[:2], 2))
        uv[:, :, 0] = np.linspace(.43, .443, count)
        uv[:, :, 1] = np.linspace(.03, .97, len(points))[:, None]
    batch.grid(shell, uv, tint, loop=True)


def rail(coords, radius, bend):
    p = np.array(coords, dtype=float)
    arc = [p[0]]
    for i in range(1, len(p)-1):
        u, v = unit(p[i-1]-p[i]), unit(p[i+1]-p[i])
        center = p[i] + bend*(u+v)
        for a in np.linspace(0, pi/2, 9):
            arc.append(center - bend*(cos(a)*v + sin(a)*u))
    arc.append(p[-1])
    tube(steel, np.array(arc), radius, 24 if radius > 5 else 12)


def frame():
    # A single 25 mm tube from one front glide to the other, a thinner stay
    # below, and a pair of closer-spaced rear posts welded under the top rail.
    for h, x, z, r, bend in [(540, 367.5, 337.5, 12.5, 21), (238, 360, 330, 4.5, 15)]:
        path = [(-290,h,z), (-x,h,z), (-x,h,-z), (x,h,-z), (x,h,z), (290,h,z)]
        if h == 540:
            path = [(-290,6,z)] + path + [(290,6,z)]
        rail(path, r, bend)

    for s in (-1, 1):
        rail([(s*198, 6, -337.5), (s*198, 540, -337.5)], 12.5, 0)
        for x, z in [(s*290, 337.5), (s*198, -337.5)]:
            # Rounded black polymer glides with a recessed collar.
            angle = np.arange(24)*2*pi/24
            profile = [(11,0), (13.8,1.1), (14,3), (13.3,4.5), (12.2,4.8), (12.2,7)]
            foot = np.array([np.stack([x+r*np.cos(angle), y+0*angle, z-r*np.sin(angle)], -1)
                             for r, y in profile])
            rubber.grid(foot, loop=True)
    panel('base', (0, 108, 0), (714, 26, 652), 2.6)


def gaussian(x):
    return np.exp(-x*x)


def stuff(part, p, center, half, phase):
    # Each cut panel has its own crown. Draw the fill back in where the cage
    # bears on it, then loosen the leather between those points of contact.
    x, y, z = p.T.copy()
    u, v, w = ((p-center)/half).T
    a, b, c = np.maximum(0, 1 - abs(np.stack([u,v,w]))**3)**.72
    upper = gaussian((y-670)/108)
    wave = np.sin(z*.045 + phase + .012*x) + .56*np.sin(z*.076 - phase - .021*x)
    cross = np.cos(x*.043 + .006*z - phase) + .43*np.sin(.084*x + phase)
    belt = gaussian((y-540)/29) + .90*gaussian((y-238)/17)
    if part == 'arm':
        s = np.sign(center[0])
        outer = np.maximum(0, s*u)
        lip = gaussian((y-622)/59)
        x += u*(10*b*c + 7*lip*c + 2.1*wave*upper)
        x += s*outer*(7*b*c - (16*b*c + .8)*belt)
        x += s*(4*lip + 1.6*wave*b + 1.8*np.cos(.021*y + .007*z + phase))
        x -= s*outer*4.3*lip*(1-c)
        # Eased arm tops, with diagonal wrinkles tapering back from the cord.
        pinch = np.sin(.132*z - .027*x + phase) * np.sin(.037*z + .016*x - phase)
        y += v*a*c*(3 + 11*np.maximum(v,0)) + upper*(1.95*wave + 1.8*c + 1.6*a*pinch)
        z += w*(6*b*a + 4.5*lip + 1.7*np.sin(.053*y + phase + u))
        z += w*lip*(8*a + 2.5*np.sin(.099*y - 2.4*s*u + phase))
        z -= np.maximum(0, w)*(7*b + 6*lip)*gaussian((x-s*290)/27)
        z -= w*(4*b*a + .4)*belt
    elif part == 'back':
        x += 6*u*b*c
        z += w*(9*a*b + 1.7*cross*upper) + 7*b - 3*upper
        z += np.maximum(-w,0)*(2*b*belt + 3*gaussian((abs(x)-198)/24))
        z += np.maximum(w,0)*gaussian((y-515)/105)*(12*a + 2.6*cross)
        y += v*c*a*14 + upper*(1.8*cross + 2.8*a)
    elif part == 'seat':
        x += 9*u*b*c
        y += v*a*c*(7 + 22*np.maximum(0,v))
        y += 4*w + 1.1*wave + 1.45*cross + 2.6*np.sin(x*.013+z*.007)*a*c
        z += w*(9*a*b + 1.55*cross + 1.45*np.sin(.022*x + 2*v))
    elif part == 'box':
        x += 7*u*b*c
        y += v*4*a*c + v*1.2*cross
        z += w*(6*a*b + cross + .58*np.sin(y*.042 + x*.015))
    return np.stack([x,y,z], -1)


def panel(part, origin, dimensions, radius, phase=0):
    half, center = np.array(dimensions)*.5, np.array(origin)
    body = steel if part == 'base' else hide
    weld = {}

    # A cut panel wraps partway around a rounded edge, meeting the next at
    # its 45-degree tangent. Use the same parameterization for the piping.
    def surface(q):
        core = np.clip(q, radius-half, half-radius)
        p = center + core + radius*unit(q-core)
        return stuff(part, p, center, half, phase)

    def axis(i):
        h = half[i]
        if part == 'base':
            return np.array([-h, radius-h, h-radius, h])
        margin = np.array([0, .45, 1, 1.8])*radius
        spacing = 16 if part == 'arm' and i == 2 else 28
        vals = np.linspace(-h+margin[-1], h-margin[-1], max(3, int(2*h/spacing)))
        if i == 1 and part in ('arm','back'):
            for level in [238, 540]:
                values = level-center[i] + np.array([-29, -13, 0, 13, 29])
                vals = np.r_[vals[abs(vals-(level-center[i]))>39], values]
        return np.sort(np.r_[margin[:-1]-h, vals, h-margin[:-1]])

    axes = [axis(i) for i in range(3)]
    for k in range(3):
        i, j = (k+1)%3, (k+2)%3
        for side in [-1, 1]:
            u, v = np.meshgrid(side*axes[i], axes[j])
            q = np.stack([u,v,side*half[k]*np.ones_like(u)], -1)
            points = surface(np.roll(q, k+1, axis=2).reshape(-1,3)).reshape(q.shape)
            uv = None
            if body is hide:
                # Orient the long grain with each piece. Shift and flip between
                # pieces so adjacent panels do not repeat the same creases.
                uv = np.stack([u, v], axis=2) / (2*max(half[i], half[j]))
                if half[i] > half[j]:
                    uv[:, :, 1] += .5 - half[j]/(2*half[i])
                else:
                    uv[:, :, 0] -= .5 - half[i]/(2*half[j])
                uv = np.roll(uv, int(phase+k)%2, axis=2)
                uv = .5 + uv * [.992*side*(-1 if phase>3 else 1), .992*(-1 if phase>2 else 1)]
            body.grid(points, uv, weld=weld)

        if body is steel:
            continue
        for si in (-1,1):
            for sj in (-1,1):
                # Omit binding against the underside of the tray.
                if (i == 1 and si < 0 or j == 1 and sj < 0) and part != 'seat':
                    continue
                q = np.empty((len(axes[k]), 3))
                q[:, k], q[:, i], q[:, j] = axes[k], si*half[i], sj*half[j]
                tube(hide, surface(q), 1.86, 7, tint=.69)


def occlusion(samples):
    # Bake indirect self-shadow into vertex colours. This follows the chair
    # when it is rotated or moved, independent of the room's shadow map.
    vertices, faces = [], []
    for batch in (hide, steel, rubber):
        start = len(vertices)
        vertices.extend(batch.points)
        faces.extend([[i+start for i in face] for face in batch.faces])
    tree = BVHTree.FromPolygons(vertices, faces)
    rays = []
    for i in range(samples):
        r = sqrt((i+.5)/samples)
        rays.append(Vector((r*cos(i*2.399963), r*sin(i*2.399963), sqrt(1-r*r))))
    for batch in (hide, steel):
        mesh = batch.obj.data
        shade = []
        for vertex, tint in zip(mesh.vertices, batch.tint):
            n = vertex.normal
            start = vertex.co + n*.00028
            rotation = n.to_track_quat('Z', 'Y')
            blocked = 0
            for ray in rays:
                d = tree.ray_cast(start, rotation@ray, .65)[3]
                if d is not None:
                    blocked += .19/(.19+d)
            value = tint * (1-.92*blocked/samples)**1.8
            shade.append((value, value, value, 1))
        attr = mesh.color_attributes.new(name='AO', type='BYTE_COLOR', domain='POINT')
        attr.data.foreach_set('color', np.array(shade, dtype='f').ravel())
        mesh.color_attributes.active_color = attr


frame()
panel('arm', (-287.5, 397.5, 0), (135, 557, 648), 23, 1.1)
panel('arm', (287.5, 397.5, 0), (135, 557, 648), 23, 3.9)
panel('back', (0, 397, -254), (443, 556, 141), 24, 2.1)
panel('box', (0, 224, 67), (441, 210, 516), 10, .5)
panel('seat', (0, 395, 75), (440, 142, 525), 24, 4.7)

for batch in (hide, steel, rubber):
    batch.build()
    print(batch.material.name, len(batch.points), 'vertices,', 2*len(batch.faces), 'triangles')
occlusion(int(os.getenv('CHAIR_SAMPLES', '128')))

bpy.ops.export_scene.gltf(filepath=str(out / 'lc2.glb'), export_format='GLB',
                          export_animations=False, export_vertex_color='ACTIVE')
