"""Run with npm run bake. Generates shared geometry, UVs and diffuse daylight in Cycles."""
import json, math, os
from pathlib import Path
import bpy
import numpy as np
from mathutils import Vector

root = Path(__file__).resolve().parents[1]
out = root / 'public/room'
out.mkdir(parents=True, exist_ok=True)
(root / '.local').mkdir(exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
variant = os.getenv('BHB_ROOM', 'garden')
assert variant in ('garden','garden-lamps','sculpture','lamps','music','music-lamps','jewel','jewel-lamps')
# Les salles 3 et 4 ont leur propre géométrie, donc aussi leur propre calcul des lampes.
music = variant.startswith('music')
jewel = variant.startswith('jewel')
lamps_only = variant.endswith('lamps')
arrangement = json.loads((root / 'src/arrangement.json').read_text())
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.samples = int(os.getenv('BHB_SAMPLES', '160'))
scene.cycles.use_adaptive_sampling = False
scene.cycles.max_bounces = 5
scene.cycles.diffuse_bounces = 5
scene.cycles.sample_clamp_indirect = 4
scene.render.threads_mode = 'FIXED'
scene.render.threads = min(os.cpu_count() or 4, 8)
scene.render.bake.margin = 5
scene.render.bake.margin_type = 'EXTEND'
scene.render.bake.use_pass_color = False
scene.render.bake.use_pass_direct = True
scene.render.bake.use_pass_indirect = True
scene.world = bpy.data.worlds.new('Daylight')
scene.world.use_nodes = True
bg = scene.world.node_tree.nodes.get('Background')
bg.inputs['Color'].default_value = (0.79,0.885,1,1)
bg.inputs['Strength'].default_value = 0 if lamps_only else 2.15
if jewel:
    # Les toiles de lin retiennent la moitié du jour et le réchauffent un peu.
    bg.inputs['Color'].default_value = (.95,.89,.79,1)
    bg.inputs['Strength'].default_value *= .5
pref = bpy.context.preferences.addons["cycles"].preferences
try:
    pref.compute_device_type = 'METAL'
    pref.refresh_devices()
    if any(device.type == 'METAL' for device in pref.devices):
        scene.cycles.device = 'GPU'
        for device in pref.devices:
            device.use = device.type == 'METAL'
except (ValueError,TypeError):
    pass

# Coordinates are metres, in the same Y-up system as the interactive tour.
def xyz(p):
    return (p[0],-p[2],p[1])

# Compact skyline packing. The lighting atlas is independent of the tiled material UVs.
size = 1024
scale = 48 if music else 58 if jewel else 34
pad = 6
faces = []
def face(kind,origin,u,v):
    faces.append(dict(kind=kind, o=origin, u=u, v=v))

# Toutes les salles sont carrées.
X,Z,H = 5.9, 5.9, 4.25
top = 5.16
windows = [[-2.05,3.05,-3.2,2.2],
           [-5.68,-4.73,-4.4,4.4], [4.73,5.68,-4.4,4.4],
           [-4.4,4.4,-5.68,-4.73], [-4.4,4.4,4.73,5.68]]
garden = [0.58,-0.54]
# Each wall's array follows the walk clockwise, starting on the left.
# Salle 2 : six « Tu, Mio », trois anges, puis deux murs de « Passagère ».
hang = [[2.875,1.725,.575,-.575,-1.725,-2.875], [-2.1,0,2.1], [-1.6,0,1.6], [1.925,-.275,-2.2]]
if music:
    X,Z,H,top = 5,5,3.75,4.65
    oculus = [0,0,1.65]
    cx,cz,r = oculus
    windows = [[cx-r,cx+r,cz-r,cz+r]]
    # Dans le sens de la visite : Mouvements, la gamme, Schubert, les écoutants.
    hang = [[2.1,0,-2.1], [-3.6,-2.4,-1.2,0,1.2,2.4,3.6], [-1.3,1.3], [2.5,0,-2.5]]

rail = 1.65
if jewel:
    X,Z,H,top = 3.2,3.2,3.3,3.66
    rail = 1.2
    windows = [[a,a+1.1,b,b+1.1] for b in (-1.4,.3) for a in (-1.4,.3)]
    # Deux cadres carrés par mur, centrés et rapprochés.
    hang = [[.6,-.6], [-.6,.6], [-.6,.6], [.6,-.6]]

def mesh_face(kind,size,points,uvs,quads):
    faces.append(dict(kind=kind,u=[size[0],0,0],v=[0,size[1],0],
        points=[[round(c,5) for c in p] for p in points],uvs=[[round(c,6) for c in p] for p in uvs],quads=quads))

def round_ceiling():
    # Un anneau de quadrilatères relie le cercle au bord rectangulaire du plafond.
    corners = [math.atan2(sz*Z-cz,sx*X-cx) for sx in (-1,1) for sz in (-1,1)]
    angles = sorted({round(i*math.tau/96-math.pi,9) for i in range(96)} | {round(a,9) for a in corners})
    n = len(angles)
    inner,outer = [],[]
    for a in angles:
        c,s = math.cos(a),math.sin(a)
        reach = min(((X if c>0 else -X)-cx)/c if abs(c)>1e-9 else 1e9, ((Z if s>0 else -Z)-cz)/s if abs(s)>1e-9 else 1e9)
        inner.append((cx+r*c,H,cz+r*s))
        outer.append((cx+reach*c,H,cz+reach*s))
    points = inner+outer
    mesh_face('ceiling',(2*X,2*Z),points,[((x+X)/(2*X),(z+Z)/(2*Z)) for x,y,z in points],
        [[i,n+i,n+(i+1)%n,(i+1)%n] for i in range(n)])
    around = [i*math.tau/96 for i in range(97)]
    wall = [(cx+r*math.cos(a),y,cz+r*math.sin(a)) for y in (H,top) for a in around]
    mesh_face('reveal',(math.tau*r,top-H),wall,[(i/96,j) for j in (0,1) for i in range(97)],
        [[i,i+1,98+i,97+i] for i in range(96)])

def sides(x1,x2,z1,z2,y,h,kind):
    face(kind,[x1,y,z2],[0,0,z1-z2],[0,h,0])
    face(kind,[x1,y,z1],[x2-x1,0,0],[0,h,0])
    face(kind,[x2,y,z1],[0,0,z2-z1],[0,h,0])
    face(kind,[x2,y,z2],[x1-x2,0,0],[0,h,0])

face('floor',[-X,0,Z],[X*2,0,0],[0,0,-Z*2])
sides(-X,X,-Z,Z,0,H,'wall')
# Split the ceiling only where pierced by skylights.
spans = [(-X,X,-Z,Z)]
if music:
    round_ceiling()
    spans = []
for a,b,c,d in ([] if music else windows):
    sides(a,b,c,d,H,top-H,'reveal')
    clipped=[]
    for l,r,f,k in spans:
        if l>=b or r<=a or f>=d or k<=c:
            clipped.append((l,r,f,k))
            continue
        if l<a: clipped.append((l,a,f,k))
        if r>b: clipped.append((b,r,f,k))
        if f<c: clipped.append((max(a,l),min(b,r),f,c))
        if k>d: clipped.append((max(a,l),min(b,r),d,k))
    spans = clipped
for l,r,f,k in spans:
    face('ceiling',[l,H,f],[r-l,0,0],[0,0,k-f])

heights = [0]*size
rects = []
for s in sorted(faces,key=lambda f:-math.hypot(*f['v'])):
    w,h = (max(4,round(scale*math.hypot(*s[k]))) for k in ('u','v'))
    pw = w+2*pad
    y,x=min((max(heights[i:i+pw]),i) for i in range(0,size-pw+1,2))
    assert y+h+2*pad <= size, "Lightmap full"
    heights[x:x+pw] = [y+h+2*pad]*pw
    x += pad
    y += pad
    s['atlas'] = [x/size,y/size,w/size,h/size]
    rects.append((x,y,w,h))

def subset(geom):
    data = {'x':X, 'z':Z, 'height':H, 'top': top, 'openings':windows}
    data |= {'oculus':oculus} if music else {'clear':4,'rail':rail} if jewel else {'garden':garden}
    return data | {'hang':hang, 'faces':geom}
(root / 'src' / ('music.json' if music else 'jewel.json' if jewel else 'room.json')).write_text(json.dumps(subset(faces),indent=None if music else 2)+'\n')
atlas = bpy.data.images.new('Diffuse skylight',size,size,alpha=False,float_buffer=True)
atlas.colorspace_settings.name = 'Non-Color'
def diffuse(name, color, target=False):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    nodes.clear()
    bsdf = nodes.new('ShaderNodeBsdfDiffuse')
    bsdf.inputs[0].default_value = (*color,1)
    mat.node_tree.links.new(bsdf.outputs[0],nodes.new('ShaderNodeOutputMaterial').inputs[0])
    if target:
        tex = nodes.new('ShaderNodeTexImage')
        tex.image = atlas
        nodes.active = tex
    return mat

mats = {'floor':(.49,.34,.195),'wall':(.795,.77,.725),'ceiling':(.78,.763,.721),'reveal':(.82,.813,.8)}
if music:
    mats = {'floor':(.285,.17,.088),'wall':(.034,.066,.098),'ceiling':(.56,.545,.51),'reveal':(.82,.813,.8)}
if jewel:
    mats = {'floor':(.285,.17,.088),'wall':(.215,.014,.026),'ceiling':(.6,.57,.53),'reveal':(.82,.813,.8)}
verts = []
quads = []
uvs = []
owner = []
for i,s in enumerate(faces):
    a,b,w,h = s['atlas']
    if 'points' in s:
        first = len(verts)
        verts.extend(map(xyz,s['points']))
        for quad in s['quads']:
            quads.append([first+k for k in quad])
            uvs.extend((a+w*s['uvs'][k][0],b+h*s['uvs'][k][1]) for k in quad)
            owner.append(i)
        continue
    owner.append(i)
    o,u,v = [Vector(s[k]) for k in ('o','u','v')]
    quads.append([len(verts)+i for i in range(4)])
    verts.extend(map(xyz,[o,o+u,o+u+v,o+v]))
    uvs.extend([(a,b),(a+w,b),(a+w,b+h),(a,b+h)])
mesh = bpy.data.meshes.new('Gallery shell')
mesh.from_pydata(verts,[],quads)
uv = mesh.uv_layers.new(name='Irradiance')
for i,coord in enumerate(uvs):
    uv.data[i].uv=coord
for name,rgb in mats.items():
    mesh.materials.append(diffuse(name,rgb,True))
for polygon,i in zip(mesh.polygons,owner):
    polygon.material_index=list(mats).index(faces[i]['kind'])
mesh.update()
room=bpy.data.objects.new('Salle 01',mesh)
scene.collection.objects.link(room)
# These proxies add broad ambient shadows and reflected colors to the baked light.
# Fine foliage, framing, skylight bars and the moving eye's reflections use WebGL.
def box(name,p,d,rgb,yaw=0):
    bpy.ops.mesh.primitive_cube_add(size=1,location=xyz(p))
    obj=bpy.context.object
    obj.dimensions=tuple(abs(k) for k in xyz(d))
    obj.rotation_euler.z = yaw
    obj.data.materials.append(diffuse(name,rgb))
if variant == 'sculpture':
    plinth=arrangement['plinth']
    width,h = plinth['side'],plinth['height']
    box('Podium',(0,h/2,0),(width,h,width),(.81,.80,.74),plinth['yaw'])
    box('Couple',(0,h+.4,0),(.29,.8,.28),(.68,.59,.45),plinth['yaw'])
    for x,z,yaw in arrangement['chairs']:
        box('LC2',(x,.43,z),(.75,.53,.69),(.21,.08,.044),yaw)
elif variant.startswith('garden'):
    # Le gravier, à fleur de parquet et presque de sa clarté, n'a pas besoin de volume.
    for x,z,yaw in arrangement['parkChairs']:
        box('Assise',(x,.455,z),(.39,.01,.43),(.16,.27,.04),yaw)
        box('Dossier',(x-.27*math.sin(yaw),.735,z-.27*math.cos(yaw)),(.42,.18,.01),(.16,.27,.04),yaw)
elif music:
    # Le violoncelle et la chaise sont minces : leur importance tient à l'ombre posée au sol.
    plan = json.loads((root / 'src/music-arrangement.json').read_text())
    chair, place, seat = plan['chair'], plan['cello'], plan['bench']
    box('Banquette',(seat['x'],seat['height']-.085,seat['z']),(seat['length'],.17,seat['depth']),(.09,.03,.03))
    c, s = math.cos(chair['yaw']), math.sin(chair['yaw'])
    def near(x, y, z): return (chair['x']+x*c+z*s, y, chair['z']-x*s+z*c)
    box('Assise',near(0,.40,.02),(.44,.12,.41),(.09,.03,.03),chair['yaw'])
    box('Traverse',near(0,.80,-.257),(.40,.06,.02),(.07,.04,.02),chair['yaw'])
    for x in (-.2,.2):
        box('Montant',near(x,.45,-.23),(.028,.9,.028),(.07,.04,.02),chair['yaw'])
        box('Pied',near(x,.17,.19),(.032,.34,.032),(.07,.04,.02),chair['yaw'])
    bpy.ops.import_scene.gltf(filepath=str(root / 'public/cello/cello.glb'))
    cello = bpy.data.objects.new('Violoncelle',None)
    scene.collection.objects.link(cello)
    for part in bpy.context.selected_objects:
        if not part.parent: part.parent = cello
    cello.location = xyz(near(place['x'],0,place['z']))
    cello.rotation_euler = (0,place['roll'],chair['yaw'])
elif jewel:
    # L'indiscret : trois assises rondes et leurs dossiers enroulés.
    sofa = json.loads((root / 'src/jewel-arrangement.json').read_text())['sofa']
    velvet = diffuse('Velours',(.215,.014,.026))
    for k in range(3):
        a = k*math.tau/3
        def spot(r,b=None):
            x,z = sofa['seat']*math.cos(a),sofa['seat']*math.sin(a)
            if b is not None: x,z = x+r*math.cos(b),z+r*math.sin(b)
            c,s = math.cos(sofa['yaw']),math.sin(sofa['yaw'])
            return sofa['x']+x*c+z*s, sofa['z']-x*s+z*c
        x,z = spot(0)
        bpy.ops.mesh.primitive_cylinder_add(vertices=48,radius=sofa['seat']+.05,depth=.4,location=xyz((x,.205,z)))
        bpy.context.object.data.materials.append(velvet)
        for i in range(12):
            t = (i+.5)/12
            x,z = spot(sofa['seat'],a+math.pi-t*math.pi)
            high = .722-.154*max(0,(t-.42)/.58)
            bpy.ops.mesh.primitive_cylinder_add(vertices=16,radius=.051,depth=high,location=xyz((x,high/2,z)))
            bpy.context.object.data.materials.append(velvet)
if music or jewel:
    # Éclairage indirect discret : sans lui, les murs sombres vireraient au noir.
    for y,power,flip in ((2.4,42,math.pi),(H-.05,30,0)) if music else ((2.2,24,math.pi),(H-.05,34,0)):
        lamp = bpy.data.lights.new('Indirect','AREA')
        lamp.energy,lamp.color = power,(1,.93,.84)
        lamp.shape,lamp.size,lamp.size_y = 'RECTANGLE',2*X-1.2,2*Z-1.2
        obj = bpy.data.objects.new('Indirect',lamp)
        obj.location = xyz((0,y,0))
        obj.rotation_euler = (flip,0,0)
        scene.collection.objects.link(obj)
# Four warm gallery tracks gently lift the framed papers against the walls.
if variant.startswith('garden'):
    groups = json.loads((root / 'src/garden-arrangement.json').read_text())['groups']
else:
    groups = [dict(wall=i, columns=cols, rows=[1.55]) for i,cols in enumerate(hang)]
for group in groups:
    wall, rows = group['wall'], group['rows']
    y = (rows[0] + rows[-1]) / 2
    for p in group['columns']:
        pos = [(-X,y,p),(p,y,-Z),(X,y,p),(p,y,Z)][wall]
        v = [(-1,0,0),(0,0,-1),(1,0,0),(0,0,1)][wall]
        lamp = bpy.data.lights.new('Wall wash','SPOT')
        lamp.energy = 120 if music else 72 if jewel else 87
        lamp.color = (1,.87,.74) if music or jewel else (1,.805,.613)
        # Salles 1 et 2 : le haut du mur, plus proche du projecteur, prendrait un halo trop
        # vif. Le faisceau est serré, fondu et vise un peu sous le centre de l'œuvre.
        soft = not (music or jewel)
        lamp.spot_size=math.radians(44 if music else 50 if jewel else 34)
        lamp.spot_blend=1 if soft else .97
        lamp.shadow_soft_size=.19
        obj=bpy.data.objects.new('Wall wash',lamp)
        obj.location=xyz((pos[0]-rail*v[0],H-.22,pos[2]-rail*v[2]))
        aim = (pos[0], pos[1]-(.25 if soft else 0), pos[2])
        obj.rotation_euler=(Vector(xyz(aim))-obj.location).to_track_quat('-Z','Y').to_euler()
        scene.collection.objects.link(obj)
bpy.ops.object.select_all(action='DESELECT')
room.select_set(True)
bpy.context.view_layer.objects.active = room
scene.render.bake.use_clear = True
print('Baking',len(faces),'surfaces on',scene.cycles.device,flush=True)
bpy.ops.object.bake(type='DIFFUSE',pass_filter={'DIRECT','INDIRECT'},margin=5)
raw = np.array(atlas.pixels[:],dtype=np.float32).reshape(size,size,4)[:,:,:3]
np.save(root / f'.local/lighting-{variant}.npy',raw)
# Denoise each chart separately so light never leaks through corners or seams.
for x,y,w,h in rects:
    chart = raw[y:y+h,x:x+w].copy()
    # Le centre de la verrière reste vide : il ne doit pas assombrir son bord.
    known = (chart.sum(axis=2,keepdims=True)>0).astype(np.float32)
    for step in (1,2,3):
        for axis in (0,1):
            left=np.take(chart,np.maximum(0,np.arange(chart.shape[axis])-step),axis=axis)
            right=np.take(chart,np.minimum(chart.shape[axis]-1,np.arange(chart.shape[axis])+step),axis=axis)
            chart=(left+2*chart+right)/4
            known=(np.take(known,np.maximum(0,np.arange(chart.shape[axis])-step),axis=axis)+2*known
                +np.take(known,np.minimum(chart.shape[axis]-1,np.arange(chart.shape[axis])+step),axis=axis))/4
    chart /= np.maximum(known,1e-4)
    raw[y-pad:y+h+pad,x-pad:x+w+pad]=np.pad(chart,((pad,pad),(pad,pad),(0,0)),mode='edge')
    if h>120:
        print(x,y,w,h,'mean',chart.mean(axis=(0,1)),'range',chart.min(),chart.max(),flush=True)
# Encode a two-stop linear range with sRGB companding for an 8-bit texture.
rgb = bpy.data.images.new('Room lighting',size,size,alpha=False,float_buffer=True)
rgb.pixels.foreach_set(np.dstack((raw/4,np.ones((size,size),dtype=np.float32))).astype('f').ravel())
rgb.file_format = 'PNG'
rgb.filepath_raw = str(root / f'.local/{variant}.png')
rgb.save()
atlas.pack()
bpy.ops.wm.save_as_mainfile(filepath=str(root / f'.local/{variant}.blend'),compress=True)
