"""Called by tools/bake_rotunda.mjs. Daylight of the spiral: sky, bounce of the sun, main direction."""
import json, math, sys, time
from pathlib import Path
import bpy
import numpy as np
from mathutils import Vector

work, mode = Path(sys.argv[-2]), sys.argv[-1]
plan = json.loads((work/'masonry.json').read_text())
W, H = plan['atlas']['width'], plan['atlas']['height']
draft = mode == 'draft'
began = time.time()
# The small faces share one corner of the atlas.
charts = np.array(plan['charts'])
corner = charts[:,:2].min(axis=0)
extent = (charts[:,:2]+charts[:,2:]).max(axis=0)-corner

def bake_all():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    c = scene.cycles
    c.use_adaptive_sampling = False
    c.max_bounces = c.diffuse_bounces = 10
    c.sample_clamp_indirect = 6
    c.sample_clamp_direct = 0
    # Never on the processor and the GPU at once: this is a laptop in use.
    pref = bpy.context.preferences.addons['cycles'].preferences
    pref.compute_device_type = 'METAL'
    pref.refresh_devices()
    for device in pref.devices:
        device.use = device.type == 'METAL'
    c.device = 'GPU'
    b = scene.render.bake
    b.margin = 0
    b.use_clear = True
    b.use_pass_color = False

    def xyz(p):
        return np.stack((p[:,0],-p[:,2],p[:,1]),axis=1)

    def material(name, colour):
        """Diffuse. The normal can come from an attribute, to weigh the light from another side."""
        m = bpy.data.materials.new(name)
        m.use_nodes = True
        tree = m.node_tree
        tree.nodes.clear()
        out = tree.nodes.new('ShaderNodeOutputMaterial')
        bsdf = tree.nodes.new('ShaderNodeBsdfDiffuse')
        bsdf.inputs[0].default_value = (*colour,1)
        tree.links.new(bsdf.outputs[0],out.inputs[0])
        lean = tree.nodes.new('ShaderNodeAttribute')
        glow = tree.nodes.new('ShaderNodeEmission')
        target = tree.nodes.new('ShaderNodeTexImage')
        tree.nodes.active = target
        return dict(material=m,tree=tree,out=out,bsdf=bsdf,lean=lean,glow=glow,target=target)
    plaster = material('Plaster',(.88,.872,.852))
    stone = material('Stone',(.66,.645,.615))
    # The totem, half ink and half paper.
    drawing = material('Drawing',(.26,.255,.243))
    concrete = material('Concrete',(.31,.305,.295))
    coats = (plaster,stone,drawing,concrete)
    coat_of = dict(floor=1,ground=1,reveals=1,drums=2,stand=3,side=3)

    points, normals, texels, faces, owner = [], [], [], [], []
    base = 0
    for name, size in plan['parts'].items():
        n = size['vertices']
        raw = np.fromfile(work/f'{name}.bin',dtype=np.float32,count=8*n)
        quads = np.fromfile(work/f'{name}.bin',dtype=np.uint32,offset=32*n).reshape(-1,3)
        p, m, t = raw[:3*n].reshape(-1,3), raw[3*n:6*n].reshape(-1,3), raw[6*n:].reshape(-1,2)
        area = np.linalg.norm(np.cross(p[quads[:,1]]-p[quads[:,0]],p[quads[:,2]]-p[quads[:,0]]),axis=1)
        quads = quads[area>1e-9]
        points.append(xyz(p)); normals.append(xyz(m)); texels.append(t)
        faces.append(quads+base)
        owner.append(np.full(len(quads),coat_of.get(name,0)))
        base += n
    points, normals, texels, faces, owner = map(np.concatenate,(points,normals,texels,faces,owner))
    # Painted bars and the shadow gap only cast their shadow.
    baked = ((texels[faces][:,:,0]>=0)&(texels[faces][:,:,0]<10000)).all(axis=1)

    def solid(name, keep):
        f = faces[keep]
        mesh = bpy.data.meshes.new(name)
        used, index = np.unique(f,return_inverse=True)
        mesh.from_pydata(points[used].tolist(),[],index.reshape(-1,3).tolist())
        for coat in coats:
            mesh.materials.append(coat['material'])
        mesh.polygons.foreach_set('material_index',owner[keep].astype(np.int32))
        mesh.polygons.foreach_set('use_smooth',np.ones(len(f),dtype=bool))
        n = normals[used]
        mesh.normals_split_custom_set_from_vertices(n.tolist())
        uv = mesh.uv_layers.new(name='Atlas')
        uv.data.foreach_set('uv',(texels[f.ravel()]/(W,H)).astype('f').ravel())
        # The same faces again, with the small charts alone across the whole image.
        uv = mesh.uv_layers.new(name='Small')
        uv.data.foreach_set('uv',((texels[f.ravel()]-corner)/extent).astype('f').ravel())
        # A frame along the surface, and three directions around the normal.
        side = np.cross(np.where(np.abs(n[:,2:])>.7,[[1.,0,0]],[[0,0,1.]]),n)
        side /= np.maximum(np.linalg.norm(side,axis=1,keepdims=True),1e-6)
        high = np.cross(n,side)
        for k in range(3):
            a, tilt = k*math.tau/3, math.radians(35)
            v = n*math.cos(tilt)+(side*math.cos(a)+high*math.sin(a))*math.sin(tilt)
            layer = mesh.attributes.new(f'lean{k}','FLOAT_VECTOR','POINT')
            layer.data.foreach_set('vector',v.astype('f').ravel())
        for k,v in (('side',side),('high',high)):
            layer = mesh.attributes.new(k,'FLOAT_VECTOR','POINT')
            layer.data.foreach_set('vector',(v*.5+.5).astype('f').ravel())
        mesh.update()
        obj = bpy.data.objects.new(name,mesh)
        scene.collection.objects.link(obj)
        return obj
    shell = solid('Masonry',baked)
    solid('Details',~baked)
    # The galleries send some of their own light through the openings, and close them.
    doors = []
    for o in plan['openings']:
        q = np.array(o['corners'])
        mesh = bpy.data.meshes.new('Gallery')
        mesh.from_pydata(xyz(q).tolist(),[],[[0,1,2,3]])
        glow = material('Gallery',(0,0,0))
        # Garden and sculpture are bright rooms, music and jewel dark ones.
        level = {1:(.115,.112,.105),2:(.105,.1,.092),3:(.03,.029,.028),4:(.04,.018,.016)}[o['level']]
        glow['glow'].inputs[0].default_value = (*level,1)
        glow['tree'].links.new(glow['glow'].outputs[0],glow['out'].inputs[0])
        doors.append(glow['glow'])
        mesh.materials.append(glow['material'])
        scene.collection.objects.link(bpy.data.objects.new('Gallery',mesh))

    scene.world = bpy.data.worlds.new('Sky')
    scene.world.use_nodes = True
    sky = scene.world.node_tree.nodes['Background']
    sky.inputs[0].default_value = (1,1,1,1)
    scene.world.cycles.sampling_method = 'MANUAL'
    scene.world.cycles.sample_map_resolution = 64
    def lamp(kind):
        data = bpy.data.lights.new(kind,kind)
        obj = bpy.data.objects.new(kind,data)
        scene.collection.objects.link(obj)
        return data, obj
    # A uniform sky, sampled through the round opening only.
    portal, at = lamp('AREA')
    portal.shape, portal.size = 'DISK', 2*plan['oculus']['radius']
    portal.cycles.is_portal = True
    at.location = (0,0,plan['oculus']['curb']+.01)
    sun, at = lamp('SUN')
    sun.angle = math.radians(.53)
    toward = Vector((plan['slant'][0],-plan['slant'][1],1))
    at.rotation_euler = toward.to_track_quat('Z','Y').to_euler()

    bpy.ops.object.select_all(action='DESELECT')
    shell.select_set(True)
    bpy.context.view_layer.objects.active = shell

    def bake(name, w, h, samples, kind='DIFFUSE', passes={'DIRECT','INDIRECT'}, layer='Atlas'):
        start = time.time()
        image = bpy.data.images.new(name,w,h,alpha=True,float_buffer=True)
        image.colorspace_settings.name = 'Non-Color'
        image.generated_color = (0,0,0,0)
        for coat in coats:
            coat['target'].image = image
        c.samples = samples
        filters = dict(pass_filter=passes) if kind=='DIFFUSE' else {}
        bpy.ops.object.bake(type=kind,margin=0,uv_layer=layer,**filters)
        out = np.empty(w*h*4,dtype=np.float32)
        image.pixels.foreach_get(out)
        np.save(work/f'{name}.npy',out.reshape(h,w,4))
        bpy.data.images.remove(image)
        print(f'{name} {w}×{h} {samples} spp {time.time()-start:.0f} s, {time.time()-began:.0f} s in all',flush=True)
    k, whole = 2 if draft else 1, mode != 'doors'
    def small(name, **more):
        # Little light finds its way into the openings: many more rays, on few texels.
        w, h = (int(v)*2 for v in extent)
        bake(name+'-small',w,h,64 if draft else 1024,layer='Small',**more)
    # Radiance of a white surface: 1 is the brightness of the sky itself.
    sun.energy = 0
    if whole:
        bake('sky',W//k,H//k,48 if draft else 128)
    small('sky')
    if whole:
        for coat in coats:
            coat['tree'].links.new(coat['lean'].outputs['Vector'],coat['bsdf'].inputs['Normal'])
        for i in range(3):
            for coat in coats:
                coat['lean'].attribute_name = f'lean{i}'
            bake(f'lean{i}',W//4,H//4,32 if draft else 128)
        for coat in coats:
            coat['tree'].links.remove(coat['bsdf'].inputs['Normal'].links[0])
    sky.inputs[1].default_value = 0
    for glow in doors:
        glow.inputs[1].default_value = 0
    sun.energy = math.pi
    if whole:
        bake('sun',W//k,H//k,48 if draft else 128,passes={'INDIRECT'})
    small('sun',passes={'INDIRECT'})
    if not whole:
        return
    for coat in coats:
        coat['tree'].links.new(coat['lean'].outputs['Color'],coat['glow'].inputs[0])
        coat['tree'].links.new(coat['glow'].outputs[0],coat['out'].inputs[0])
    for name in ('side','high'):
        for coat in coats:
            coat['lean'].attribute_name = name
        bake(name,W//4,H//4,8,'EMIT')

def fill(image, known):
    """Extend each chart past its border, coarse to fine, so that no filter meets a void."""
    levels, value, weight = [], image*known[...,None], known.astype(np.float32)
    while min(value.shape[:2])>1:
        levels.append((value,weight))
        h, w = (value.shape[0]+1)//2*2, (value.shape[1]+1)//2*2
        pads = ((0,h-value.shape[0]),(0,w-value.shape[1]))
        v, k = np.pad(value,(*pads,(0,0))), np.pad(weight,pads)
        v = v[::2,::2]+v[1::2,::2]+v[::2,1::2]+v[1::2,1::2]
        k = k[::2,::2]+k[1::2,::2]+k[::2,1::2]+k[1::2,1::2]
        value, weight = v/np.maximum(k,1e-6)[...,None]*np.minimum(k,1)[...,None], np.minimum(k,1)
    coarse = value/np.maximum(weight,1e-6)[...,None]
    for value, weight in reversed(levels):
        h, w = value.shape[:2]
        up = coarse.repeat(2,axis=0).repeat(2,axis=1)[:h,:w]
        coarse = value+up*(1-weight[...,None])
    return coarse

def denoise(image, name):
    """Open Image Denoise, through the compositor."""
    h, w = image.shape[:2]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.resolution_x, scene.render.resolution_y = w, h
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'OPEN_EXR'
    scene.render.image_settings.color_depth = '32'
    scene.view_settings.view_transform = 'Raw'
    scene.camera = bpy.data.objects.new('Camera',bpy.data.cameras.new('Camera'))
    scene.collection.objects.link(scene.camera)
    source = bpy.data.images.new('Noisy',w,h,alpha=False,float_buffer=True)
    source.colorspace_settings.name = 'Non-Color'
    source.pixels.foreach_set(np.dstack((image,np.ones((h,w)))).astype('f').ravel())
    source.update()
    scene.use_nodes = True
    tree = scene.node_tree
    tree.nodes.clear()
    picture, clean, out = (tree.nodes.new('CompositorNode'+k) for k in ('Image','Denoise','Composite'))
    picture.image = source
    clean.use_hdr = True
    tree.links.new(picture.outputs[0],clean.inputs[0])
    tree.links.new(clean.outputs[0],out.inputs[0])
    scene.render.filepath = str(work/f'{name}-clean.exr')
    bpy.ops.render.render(write_still=True)
    result = bpy.data.images.load(scene.render.filepath)
    result.colorspace_settings.name = 'Non-Color'
    data = np.empty(w*h*4,dtype=np.float32)
    result.pixels.foreach_get(data)
    return data.reshape(h,w,4)[:,:,:3]

def soften(image, along, across=0):
    """A short blur inside each chart, along the ramp. The pads keep charts apart."""
    for axis, sigma in ((1,along),(0,across)):
        if not sigma: continue
        reach = int(3*sigma+.5)
        kernel = np.exp(-.5*(np.arange(-reach,reach+1)/sigma)**2)
        kernel /= kernel.sum()
        padded = np.pad(image,[(reach,reach) if i==axis else (0,0) for i in range(3)],mode='edge')
        image = sum(k*np.take(padded,np.arange(image.shape[axis])+i,axis=axis) for i,k in enumerate(kernel))
    return image

def upscale(image, h, w):
    y = np.clip((np.arange(h)+.5)*image.shape[0]/h-.5,0,image.shape[0]-1)
    x = np.clip((np.arange(w)+.5)*image.shape[1]/w-.5,0,image.shape[1]-1)
    y0, x0 = np.minimum(y.astype(int),image.shape[0]-2), np.minimum(x.astype(int),image.shape[1]-2)
    fy, fx = (y-y0)[:,None,None], (x-x0)[None,:,None]
    a = image[y0][:,x0]*(1-fx)+image[y0][:,x0+1]*fx
    b = image[y0+1][:,x0]*(1-fx)+image[y0+1][:,x0+1]*fx
    return a*(1-fy)+b*fy

step = plan['step']
knots = np.array([0,.2,.8,1])*plan['rows']['wall'][1], [0,.1,.9,1]

def abreast(wall, k, side, count):
    """Columns from across the step of the wall, read at the same height above the floor."""
    at, rows = round(step['column']*k), np.arange(wall.shape[0])
    mine, other = step['tall'] if side == 0 else step['tall'][::-1]
    first = round(plan['rows']['wall'][0]*k)-wall_top(k)
    level = np.interp((rows+.5-first)/k,*knots)*mine/other
    where = np.interp(np.minimum(level,1),knots[1],knots[0])*k+first-.5
    low = np.clip(np.floor(where).astype(int),0,wall.shape[0]-2)
    part = np.clip(where-low,0,1)[:,None,None]
    after = at+round(8*k)
    source, own = (wall[:,after:after+count],wall[:,at-1:at]) if side == 0 else (wall[:,at-count:at],wall[:,after:after+1])
    # Above the lower side there is nothing across.
    return np.where(level[:,None,None]<1,source[low]*(1-part)+source[low+1]*part,own)

def wall_top(k):
    return round((plan['rows']['wall'][0]-4)*k)

def across_step(wall, k, work=lambda part: part):
    """Run 'work' on both sides of the step, each one extended by the other, and fill the pad."""
    at, pad, more = round(step['column']*k), round(8*k), round(8*k)
    left = work(np.concatenate((wall[:,:at],abreast(wall,k,0,more)),axis=1))
    right = work(np.concatenate((abreast(wall,k,1,more),wall[:,at+pad:]),axis=1))
    whole = np.concatenate((left[:,:at+pad//2],right[:,more-pad+pad//2:]),axis=1)
    # Right under the slab the two sides still differ: the taller one follows the other.
    edge = lambda c: whole[:,c-1:c+1].mean(axis=1,keepdims=True)
    lower = abreast(np.concatenate((whole[:,:at-1],edge(at),whole[:,at:]),axis=1),k,1,1)
    ratio = lower/np.maximum(edge(at+pad),1e-5)
    # Hold the last ratio just above the slab, or a light line shows under it.
    last = int(np.interp(step['tall'][0]/step['tall'][1],knots[1],knots[0])*k+4*k-.5)
    ratio[last:last+4] = ratio[last-1]
    reach = round(4*k)
    fade = ease(np.maximum(np.arange(-(pad//2),reach)+.5,0)/reach)[None]
    whole[:,at+pad-pad//2:at+pad+reach] *= 1+(ratio-1)*fade
    return whole

def ease(d):
    return np.where(d<1,.5+.5*np.cos(np.pi*np.clip(d,0,1)),0)[...,None]

def join(light):
    """One light along the line where the stone of the ramp enters an opening."""
    first, count, _ = plan['rows']['floor']
    # Distance of each row of the floor to the wall, from floorRow.
    edge = (1-np.interp((np.arange(count)+.5)/count,[0,.3,.7,1],[0,.18,.85,1]))
    for sill in plan['sills']:
        x,y,w,h = sill['chart']
        s = ((np.arange(w)+.5)/w-.5)*sill['width']
        near = math.sqrt(sill['outer']**2-sill['width']**2/4)
        deep = (np.arange(h)+.5)[:,None]/h*(sill['depth']-near)+near-np.sqrt(sill['outer']**2-s**2)[None]
        columns = np.array(sill['columns'])-.5
        i = np.floor(columns).astype(int)
        part = (columns-i)[:,None]
        ramp = light[first+count-1,i]*(1-part)+light[first+count-1,i+1]*part
        chart = light[y:y+h,x:x+w]
        stone = np.stack([np.stack([np.interp(0,deep[:,c],chart[:,c,j]) for j in range(3)]) for c in range(w)])
        shared = (ramp+stone)/2
        print('sill',np.round((ramp/np.maximum(stone,1e-5))[::8,1],2),flush=True)
        chart *= 1+(shared/np.maximum(stone,1e-5)-1)[None]*ease(np.maximum(deep,0)/.3)
        # On the ramp, the change also fades out just past the jambs.
        middle, order = columns.mean(), np.argsort(columns)
        c = np.arange(int(columns.min())-3,int(columns.max())+5)
        ratio = np.stack([np.interp(c,columns[order],(shared/np.maximum(ramp,1e-5))[order,j]) for j in range(3)],axis=1)
        aside = np.maximum(np.maximum(columns.min()-c,c-columns.max()),0)/3
        weight = ease(edge*sill['reach']/.4)[:,None]*ease(aside)[None]
        light[first:first+count,c] *= 1+(ratio[None]-1)*weight
        light[first+count:first+count+4,c] = light[first+count-1,c]
        light[y-2:y+h+2,x-2:x+w+2] = np.pad(chart.copy(),((2,2),(2,2),(0,0)),mode='edge')

    # So does the plaster of the last soffit, under the end of the ramp.
    x,y,w,h = plan['lintel']['chart']
    rows = np.array(plan['lintel']['rows'])+plan['rows']['band'][0]-.5
    column = math.floor(plan['lintel']['column'])-1
    soffit = np.stack([np.interp(rows,np.arange(H),light[:,column,j]) for j in range(3)],axis=1)
    chart = light[y:y+h,x:x+w]
    chart *= 1+(soffit/np.maximum(chart[0],1e-5)-1)[None]*ease(np.arange(h)/h)[:,None]
    light[y-2:y+h+2,x-2:x+w+2] = np.pad(chart.copy(),((2,2),(2,2),(0,0)),mode='edge')

def around(image, k):
    """One light where a chart that goes all the way round meets its own beginning."""
    for x,y,w,h,axis in plan['wraps']:
        x, y, w, h = x//k, y//k, w//k, h//k
        size, pad = (h,w)[axis], 8//k
        wide = image[y-pad:y+h+pad] if axis == 0 else image[:,x-pad:x+w+pad]
        strip = wide[:,x:x+w].swapaxes(0,1) if axis == 0 else wide[y:y+h]
        ring = strip[:,pad:pad+size]
        first, last = ring[:,:1].copy(), ring[:,-1:].copy()
        shared, reach = (first+last)/2, max(2,size//6)
        fade = ease((np.arange(size)+.5)/reach)[None]
        ring *= 1+(shared/np.maximum(first,1e-5)-1)*fade
        ring *= 1+(shared/np.maximum(last,1e-5)-1)*fade[:,::-1]
        strip[:,:pad], strip[:,pad+size:] = ring[:,-pad:].copy(), ring[:,:pad].copy()

def encode():
    maps = {}
    for name in ('sky','sun'):
        raw = np.load(work/f'{name}.npy')
        k = raw.shape[0]/H
        # The end of the last turn stands against the wall: the wall inside it never shows.
        at = round((step['column']+8)*k)
        hidden, clear = round(step['hidden']*k), wall_top(k)
        part = raw[clear:round((sum(plan['rows']['wall'][:2])+4)*k)]
        inside = part[:,at:at+hidden,1]<.6*part[:,at+hidden:at+2*hidden,1].mean(axis=1,keepdims=True)
        part[:,at:at+hidden][inside,3] = 0
        known = raw[...,3]>.5
        light = fill(raw[...,:3],known)
        print(name,'covers',f'{known.mean():.2f}','median',np.median(light[known],axis=0),'max',light[known].max(axis=0),flush=True)
        wall = slice(wall_top(k),round((sum(plan['rows']['wall'][:2])+4)*k))
        light[wall] = across_step(light[wall],k)
        light = np.maximum(denoise(light,name),0)
        # What the denoiser spread over the pads must come from inside each chart.
        light = fill(light,known)
        # Lengths along the ramp are coarse, across it fine. Each chart keeps its own edges.
        for chart_name, (first,count,_) in plan['rows'].items():
            a, z = round((first-4)*k), round((first+count+4)*k)
            chart, inside = light[a:z], known[a:z]
            if chart_name == 'band':
                light[a:z] = fill(soften(chart,2.2),inside)
                # Across, only the broad faces: soffit, front and back. The rounded edges stay crisp.
                for low,high in ((0,48),(76,92),(114,count+8)):
                    face = slice(a+round(low*k),a+round(high*k))
                    light[face] = fill(soften(light[face],0,1.3),known[face])
            elif chart_name == 'wall':
                light[a:z] = across_step(chart,k,lambda part: soften(part,2.2,1.5))
            else:
                light[a:z] = fill(soften(chart,2.2,1.5),inside)
        strips = round((plan['rows']['wall'][0]+plan['rows']['wall'][1]+4)*k)
        # The plaza is a square chart: soften it both ways.
        light[strips:] = fill(soften(light,1.4,1.4),known)[strips:]
        light = light if light.shape[0]==H else upscale(light,H,W)
        # So are the small faces, each on its own, with a reach that suits its size.
        fine = np.load(work/f'{name}-small.npy')
        fine = fine.reshape(fine.shape[0]//2,2,fine.shape[1]//2,2,4).transpose(0,2,1,3,4).reshape(fine.shape[0]//2,-1,4,4)
        share = (fine[...,3:]>.5).astype(np.float32)
        source, sure = (fine[...,:3]*share).sum(axis=2)/np.maximum(share.sum(axis=2),1), share.sum(axis=2)[...,0]>0
        for x,y,w,h in plan['charts']:
            box = slice(y-corner[1],y+h-corner[1]),slice(x-corner[0],x+w-corner[0])
            sigma = min(3.2,max(.8,min(w,h)/13))
            clean = soften(fill(source[box],sure[box]),sigma,sigma)
            light[y-2:y+h+2,x-2:x+w+2] = np.pad(clean,((2,2),(2,2),(0,0)),mode='edge')
        join(light)
        around(light,1)
        maps[name] = light
        preview(maps[name],name)
    lean = [np.load(work/f'lean{k}.npy') for k in range(3)]
    known = lean[0][...,3]>.5
    side, high = (fill(np.load(work/f'{k}.npy')[...,:3]*2-1,known) for k in ('side','high'))
    level = [soften(fill(l[...,:1],known),1.2,.6) for l in lean]
    for l in level:
        around(l,4)
    mean = np.maximum(sum(level)/3,1e-4)
    gain = 2/3/math.sin(math.radians(35))
    across = sum(l*math.cos(k*math.tau/3) for k,l in enumerate(level))*gain/mean
    upward = sum(l*math.sin(k*math.tau/3) for k,l in enumerate(level))*gain/mean
    vector = side*across+high*upward
    # Back to the axes of the page: x, height, z.
    vector = np.stack((vector[...,0],vector[...,2],-vector[...,1]),axis=-1)
    print('lean',np.abs(vector[known]).mean(axis=0),flush=True)
    sky, bounce = maps['sky'], maps['sun']
    tint = lambda k: fill_small(sky[...,k:k+1]/np.maximum(sky[...,1:2],1e-4))
    def fill_small(ratio):
        return np.rint(np.clip((ratio.reshape(H//4,4,W//4,4,1).mean(axis=(1,3))-.75)*510,0,255)).astype(np.uint8)
    planes = [np.array([sky[...,1].max(),bounce[...,1].max(),0,0],dtype='<f4').tobytes()]
    planes += [tint(k).tobytes() for k in (0,2)]
    for light in (sky[...,1],bounce[...,1]):
        v = np.rint(4095*np.sqrt(np.clip(light/light.max(),0,1))).astype(np.int64)
        p = np.pad(v,((1,0),(1,0)))
        # The browser rebuilds each texel from its left, upper and corner neighbours.
        rest = ((p[1:,1:]-p[1:,:-1]-p[:-1,1:]+p[:-1,:-1])&65535).astype(np.uint16)
        planes += [(rest&255).astype(np.uint8).tobytes(),(rest>>8).astype(np.uint8).tobytes()]
    planes.append(np.dstack((np.rint(np.clip(vector/4+.5,0,1)*255),np.full((H//4,W//4),255))).astype(np.uint8).tobytes())
    (work/'light.raw').write_bytes(b''.join(planes))

def preview(light, name):
    image = bpy.data.images.new(name,W,H,float_buffer=False)
    shown = np.clip(light/np.percentile(light,99),0,1)**(1/2.2)
    image.pixels.foreach_set(np.dstack((shown,np.ones((H,W)))).astype('f').ravel())
    image.file_format, image.filepath_raw = 'PNG', str(work/f'{name}.png')
    image.save()

if mode != 'encode':
    bake_all()
encode()
print(f'{time.time()-began:.0f} s',flush=True)
