"""python tools/prepare_totem.py <totem_2026_detoure.png>   (numpy, scipy, Pillow)

Prepares the totem of the rotunda from the cut-out photograph of the print, a drawing forty times
taller than wide. Four lengths of it, side by side, are the unrolled surface of the pole: each one
covers its own share of the turn. The outline of the drawing gives the pole its shape, so that no
margin of paper is left. The foot is a block of concrete: some of the drawings are carved in it.
Writes public/totem (drawing, relief and carving) and its two catalogue pictures.
"""
import json, sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import distance_transform_edt, gaussian_filter, gaussian_filter1d, label, map_coordinates, median_filter
Image.MAX_IMAGE_PIXELS = None

root = Path(__file__).resolve().parents[1]
# Metres, as in src/spiralPlan.ts: height of the pole, radius and height of its foot.
HEIGHT, FOOT, FOOT_HEIGHT = 18., 2.1, 1.8
# The drawing drifts sideways as it goes down, and the axis of the pole with it, a little more.
SWAY = 1.6
# Where the drawing changes width or is cut, on its left and right edges, in rows of the photograph.
# Each cut follows a black line of the drawing.
lengths = [
    [(305,228),(1158,1127),(7095,7058),(9103,9098),(12787,12829)],
    [(12800,12842),(27243,27287)],
    [(27243,27287),(40166,40161)],
    [(40166,40161),(52480,52480)]]
# The outline is ragged past this row: hold its last width.
LAST = 52290
# Parts of the drawing carved around the foot: first and last row. Bold shapes, which a chisel can follow.
frieze = [(7748,8925),(22620,23930),(12850,13880),(1165,2850),(3480,5735),(27275,28310),(34105,35035),(28760,29890)]
# The turn where the first one starts, so that the hand and the moon look at the entrance.
START = .97
# Pixels around the foot. Millimetres: the plain borders, the depth of the black, of the grey, and the length of a bevel.
ROUND, TOP, BOTTOM, DEEP, SHALLOW, BEVEL = 8192, 150, 170, 34., 7., 15.
INK = 26/255
# Pixels: width of a length of the drawing, rows for the whole height, rows of the sharp lower part.
WIDE, TALL, NEAR, PAD = 1408, 13600, 3648, 8

def linear(v): return np.where(v<=.04045,v/12.92,((v+.055)/1.055)**2.4)
def encoded(v): return np.where(v<=.0031308,v*12.92,1.055*np.maximum(v,1e-9)**(1/2.4)-.055)

def load(path):
    art = np.asarray(Image.open(path).convert('RGBA'))
    shape = art[...,3]>127
    left = shape.argmax(axis=1).astype(float)
    right = shape.shape[1]-1.-shape[:,::-1].argmax(axis=1)
    alpha = art[...,3]/np.float32(255)
    grey = (art[...,:3]@np.array([.2126,.7152,.0722],np.float32))/255*alpha+INK*(1-alpha)
    return grey, left, right

def borders(edge, first, last, sigma):
    """An edge of the drawing between two rows, known a little beyond them."""
    first, last = int(np.ceil(first))+12, min(int(last)-12,LAST)
    rows = np.arange(first,last)
    return rows, gaussian_filter1d(median_filter(edge[first:last],31,mode='nearest'),sigma,mode='nearest')

def blocks(knots, left, right, sigma):
    for a, b in zip(knots,knots[1:]):
        yield a, b, *(borders(e,max(a),min(b),sigma) for e in (left,right))

def spread(knots, rows):
    """Rows of the picture for each block, in proportion to its length in the drawing."""
    middle = np.array([sum(k)/2 for k in knots])
    return np.rint((middle-middle[0])/(middle[-1]-middle[0])*rows).astype(int)

def unroll(task):
    """One length of the drawing as a rectangle: its two edges become the sides of the picture."""
    knots, rows, wide, inset = task
    out = np.empty((rows,wide),np.float32)
    s = (np.arange(wide)+.5)/wide
    at = spread(knots,rows)
    for k,(a,b,(y0,l),(y1,r)) in enumerate(blocks(knots,art[1],art[2],8)):
        t = (np.arange(at[k+1]-at[k])+.5)/(at[k+1]-at[k])
        y = (a[0]+(b[0]-a[0])*t)[:,None]*(1-s)+(a[1]+(b[1]-a[1])*t)[:,None]*s
        x0, x1 = np.interp(y,y0,l)+inset, np.interp(y,y1,r)-inset
        x = x0+(x1-x0)*s
        for i in range(0,len(t),1500):
            Y, X = y[i:i+1500], x[i:i+1500]
            top, side = max(0,int(Y.min())-8), int(X.min())-8
            piece = art[0][top:int(Y.max())+9,side:int(X.max())+9]
            out[at[k]+i:at[k]+i+len(Y)] = map_coordinates(piece,(Y-top,X-side),order=3,mode='nearest')
    return np.clip(out,0,1)

def relief():
    """The section of the pole every five centimetres: radius of each length, seams, and sway of the axis."""
    middle = [np.mean(k,axis=1) for k in lengths]
    scale = [(m[-1]-m[0])/HEIGHT for m in middle]
    steps = [m for k,m in enumerate((middle[0]-middle[0][0])/scale[0]) if 0<k<len(middle[0])-1]
    # A step of the outline is one height seen twice, just above and just below.
    down = np.unique(np.concatenate((np.linspace(0,HEIGHT,361),steps)))
    down = np.sort(np.concatenate((down,steps)))
    under = np.r_[False,np.diff(down)<1e-9]
    widths, centres = [], []
    for i,knots in enumerate(lengths):
        row = middle[i][0]+down*scale[i]
        w, c = np.empty(len(down)), np.empty(len(down))
        for a, b, (y0,l), (y1,r) in blocks(knots,left,right,40):
            low, high = np.mean(a), np.mean(b)
            inside = (row>low+1e-6)&(row<high-1e-6)
            inside |= (np.abs(row-low)<1e-6)&(under|(row<=middle[i][0]+1e-6))|(np.abs(row-high)<1e-6)&~under
            w[inside] = (np.interp(row,y1,r)-np.interp(row,y0,l))[inside]/scale[i]
            c[inside] = (np.interp(row,y1,r)+np.interp(row,y0,l))[inside]/2/scale[i]
        smooth = gaussian_filter1d(c,8,mode='nearest')
        widths.append(w)
        centres.append(smooth-smooth.mean())
    share = np.array([np.median(w) for w in widths])
    angles = 2*np.pi*share/share.sum()
    mean = share.sum()/2/np.pi
    # The seams wander with the edges they join, and the axis with the drawing.
    drift = np.array([(centres[i]+centres[(i+1)%4])/2/mean for i in range(4)])
    seams = np.cumsum(angles)[:,None]+drift
    turn = np.array([seams[i]-(seams[i-1] if i else seams[3]-2*np.pi) for i in range(4)])
    radii = np.array(widths)/turn
    axis = np.array([(centres[0]-centres[2])/2,(centres[1]-centres[3])/2])*SWAY
    axis -= axis[:,-1:]
    # Neighbours of different radius meet halfway, except right at a step.
    joins = gaussian_filter1d(np.roll(radii,-1,axis=0)-radii,9,axis=1,mode='nearest')/2
    print('radius',mean.round(3),'from',radii.min(axis=1).round(3),'to',radii.max(axis=1).round(3))
    print('shares',np.degrees(angles).round(1),'sway',np.abs(axis).max(axis=1).round(3),'px/m',np.round(scale))
    return dict(centres=np.degrees(np.cumsum(angles)-angles/2).round(2).tolist(),
        down=down.round(4).tolist(),seams=seams.round(4).tolist(),radii=radii.round(4).tolist(),joins=joins.round(4).tolist(),axis=axis.round(4).tolist())

def clean(mask, area):
    """Without its specks and its pinholes."""
    for flip in (False,True):
        part, _ = label(mask^flip)
        small = np.bincount(part.ravel())<area
        small[0] = False
        mask = mask^small[part]
    return mask

def carve(v):
    """How deep the chisel goes for a part of the drawing, in millimetres: black is cut to the full depth,
    down a bevel as steep in a line as on the edge of a large shape, and grey is only roughened."""
    scale = 2000*np.pi*FOOT/ROUND
    ink = np.clip((.80-v)/(.80-.17),0,1)
    black = clean(gaussian_filter(ink,1.6)>.65,45)
    black = gaussian_filter(black.astype(np.float32),1.7)>.5
    inside = np.minimum(1,(distance_transform_edt(black)-.5).clip(0)*scale/BEVEL)
    grey = clean((gaussian_filter(np.where(black,.5,ink),5)>.40)&~black,900)
    grey = gaussian_filter(grey.astype(np.float32),2.6)
    return np.maximum(DEEP*(1-(1-inside)**1.5),SHALLOW*np.clip(grey*1.6-.3,0,1))

def shade(depth):
    """The share of the skylight that still reaches each point, mostly from above."""
    scale, share, total = 2000*np.pi*FOOT/ROUND, 0, 0
    for k in range(20):
        a = 2*np.pi*(k+.5)/20
        weight, high = 1+.85*np.sin(a), 0
        for d in (1.5,3,5,8,12,18,26,36):
            x, y = round(d*np.cos(a)), round(d*np.sin(a))
            other = np.roll(depth,(y,-x),(0,1))
            high = np.maximum(high,(depth-other)/(scale*np.hypot(x,y)))
        share = share+weight/(1+high**2)
        total += weight
    share = share/total
    # What the walls of the cut send to one another.
    return share/(1-.42*(1-share))

def half(v):
    v = linear(v)
    return encoded((v[::2,::2]+v[1::2,::2]+v[::2,1::2]+v[1::2,1::2])/4)

def framed(v):
    return np.pad(v,PAD,mode='edge')

def save(v, path, quality):
    Image.fromarray(np.rint(np.clip(v,0,1)*255).astype(np.uint8)).save(path,quality=quality,method=6)
    print(path.relative_to(root),v.shape[1],'×',v.shape[0],f'{path.stat().st_size/1e6:.2f} MB')

def tinted(v):
    """Warm paper, slightly blue ink, as in the photograph."""
    v = v[...,None]
    return v*((1-v)*np.array([1.01,.995,1.04])+v*np.array([1.004,1.,.967]))

if __name__ == '__main__':
    art = load(sys.argv[1])
    grey, left, right = art
    folder = root/'public/totem'
    folder.mkdir(parents=True,exist_ok=True)
    shape = relief()
    scale = ROUND/(2*np.pi*FOOT)
    tall, top = round(FOOT_HEIGHT*scale), round(TOP/1000*scale)
    band = tall-top-round(BOTTOM/1000*scale)
    parts = [((a,a),(b,b)) for a,b in frieze]
    widths = [round(np.median((right-left)[a:b])/(b-a)*band) for a,b in frieze]
    gap = (ROUND-sum(widths))/len(widths)
    print('carved motifs of',widths,'pixels,',round(gap/scale,3),'m apart')
    tasks = [(k,TALL,WIDE,7) for k in lengths]+[(p,band,w,4) for p,w in zip(parts,widths)]
    # Forked workers share the photograph.
    import multiprocessing
    with ProcessPoolExecutor(4,mp_context=multiprocessing.get_context('fork')) as pool:
        results = list(pool.map(unroll,tasks))
    poles, depth, x = results[:4], np.zeros((tall,ROUND),np.float32), START*ROUND+gap/2
    for part, w in zip(results[4:],widths):
        # A plain margin around each one, so that its cut ends on an edge of its own.
        block = np.zeros((tall,w+8),np.float32)
        block[top:top+band,4:-4] = carve(np.pad(part,8,constant_values=1))[8:-8,8:-8]
        at = np.arange(round(x)-4,round(x)+w+4)%ROUND
        depth[:,at] = np.maximum(depth[:,at],block)
        x += w+gap
    whole = np.concatenate([framed(half(p)) for p in poles],axis=1)
    low = np.concatenate([framed(p[-NEAR:]) for p in poles],axis=1)
    # The last rows are plain ink, for the faces that nobody drew.
    sheet = np.pad(low,((0,32),(0,0)),constant_values=INK)
    shape['pictures'] = dict(whole=[whole.shape[1],whole.shape[0]],near=[sheet.shape[1],sheet.shape[0]],wide=WIDE//2,tall=TALL//2,pad=PAD,
        sharp=NEAR/TALL,low=[WIDE,NEAR])
    even = lambda v: v[:v.shape[0]//2*2,:v.shape[1]//2*2]
    save(whole,folder/'whole.webp',84)
    save(sheet,folder/'near.webp',80)
    save(half(even(whole)),folder/'whole-small.webp',84)
    save(half(even(sheet)),folder/'near-small.webp',80)
    for name, k in (('',1),('-small',2)):
        # The first one without loss: the light reads its slopes.
        for picture, kind in ((1-depth/DEEP,'carving'),(shade(depth),'shade')):
            picture = picture[:tall//2*2].reshape(tall//2*2//k,k,ROUND//k,k).mean(axis=(1,3))
            path = folder/f'{kind}{name}.webp'
            Image.fromarray(np.rint(np.clip(picture,0,1)*255).astype(np.uint8)).save(path,method=6,**(dict(lossless=True) if kind=='carving' else dict(quality=88)))
            print(path.relative_to(root),picture.shape[1],'×',picture.shape[0],f'{path.stat().st_size/1e6:.2f} MB')
    (folder/'relief.json').write_text(json.dumps(shape,separators=(',',':')))
    # The catalogue shows the unrolled surface.
    flat = np.concatenate([half(p) for p in poles],axis=1)
    picture = Image.fromarray(np.rint(np.clip(tinted(flat),0,1)*255).astype(np.uint8))
    picture.resize((2400,round(2400*flat.shape[0]/flat.shape[1])),Image.LANCZOS).save(root/'public/collection/2026-442.webp',quality=86,method=6)
    top = picture.crop((0,0,picture.width//2,picture.width//2))
    top.resize((640,640),Image.LANCZOS).save(root/'public/collection/thumb-2026-442.webp',quality=84,method=6)
