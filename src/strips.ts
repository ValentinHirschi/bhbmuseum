import * as T from 'three'
import {atlas} from './spiralLight'
import {polar,radial,tangent} from './spiralPlan'

const V=T.Vector3
/** A corner of a section: radius, height, its row in the atlas, and the radius that rounds it. */
export type Corner=[r:number,y:number,row:number,round?:number]
/** A point of the finished section with its normal, in the plane of the section. */
export type Edge={r:number,y:number,row:number,nr:number,ny:number}

/** Rounds the corners. Each pair of edges is one face, flat or part of a fillet. */
export function profile(corners:Corner[]){
  const edges:Edge[]=[]
  const ways=corners.slice(1).map(([r,y],i)=>{
    const dr=r-corners[i][0], dy=y-corners[i][1], length=Math.hypot(dr,dy)||1
    return {r:dr/length,y:dy/length,length}
  })
  // The air is on the left of the section, all the way round.
  const at=(r:number,y:number,row:number,d:{r:number,y:number})=>({r,y,row,nr:-d.y,ny:d.r})
  let from=at(corners[0][0],corners[0][1],corners[0][2],ways[0])
  for(let i=1;i<corners.length;i++){
    const [r,y,row,round=0]=corners[i], before=ways[i-1], after=ways[i]
    const bend=after?Math.atan2(before.r*after.y-before.y*after.r,before.r*after.r+before.y*after.y):0
    if(!round||!after){
      edges.push(from,at(r,y,row,before))
      if(after)from=at(r,y,row,after)
      continue
    }
    const cut=Math.min(round*Math.tan(Math.abs(bend)/2),before.length*.49,after.length*.49)
    const radius=cut/Math.tan(Math.abs(bend)/2)
    const rowAt=(k:number,way:number)=>row+(corners[k][2]-row)*cut/way
    const start=[r-before.r*cut,y-before.y*cut,rowAt(i-1,before.length)]
    const stop=rowAt(i+1,after.length)
    edges.push(from,from=at(start[0],start[1],start[2],before))
    const steps=Math.max(2,Math.ceil(Math.abs(bend)/.2)), side=Math.sign(bend)
    const cr=start[0]-before.y*radius*side, cy=start[1]+before.r*radius*side
    for(let j=1;j<=steps;j++){
      const t=bend*j/steps, d={r:before.r*Math.cos(t)-before.y*Math.sin(t),y:before.r*Math.sin(t)+before.y*Math.cos(t)}
      const next=at(cr+d.y*radius*side,cy-d.r*radius*side,start[2]+(stop-start[2])*j/steps,d)
      edges.push(from,next)
      from=next
    }
  }
  return edges
}

export class Strips {
  positions:number[]=[]
  normals:number[]=[]
  uvs:number[]=[]
  /** Where each vertex reads the baked light, in texels of the atlas. */
  texels:number[]=[]
  indices:number[]=[]
  vertex(p:T.Vector3,n:T.Vector3,run:[number,number],texel:[number,number]){
    this.positions.push(p.x,p.y,p.z)
    this.normals.push(n.x,n.y,n.z)
    this.uvs.push(...run)
    this.texels.push(...texel)
  }
  /** Four corners in turn, seen from the side of the normal in any order. */
  face(corners:T.Vector3[],n:T.Vector3,texels:[number,number][],runs?:[number,number][]){
    const i=this.positions.length/3, [a,b,c,d]=corners
    const w=a.distanceTo(b), h=a.distanceTo(d)
    const run:[number,number][]=runs??[[0,0],[w,0],[w,h],[0,h]]
    corners.forEach((p,k)=>this.vertex(p,n,run[k],texels[k]))
    const facing=new V().crossVectors(b.clone().sub(a),c.clone().sub(a)).dot(n)>0
    this.indices.push(...(facing?[i,i+1,i+2,i,i+2,i+3]:[i,i+2,i+1,i,i+3,i+2]))
  }
  /** Sweep a section between two angles. 'slope' tilts the normals with the rise of the ramp. */
  sweep(a:number,b:number,section:(t:number)=>Edge[],texel:(t:number,row:number)=>[number,number],slope:(t:number)=>number=()=>0){
    const sides=[a,b].map(t=>({t,edges:section(t),tilt:slope(t)}))
    let v=0
    for(let j=0;j<sides[0].edges.length;j+=2){
      const i=this.positions.length/3
      const {edges}=sides[0], length=Math.hypot(edges[j+1].r-edges[j].r,edges[j+1].y-edges[j].y)
      for(const {t,edges,tilt} of sides)for(const k of [0,1]){
        const e=edges[j+k], n=radial(t).multiplyScalar(e.nr).setY(e.ny)
        n.addScaledVector(tangent(t),-e.ny*tilt/Math.max(e.r,1)).normalize()
        this.vertex(polar(t,e.r,e.y),n,[t*e.r,v+k*length],texel(t,e.row))
      }
      this.indices.push(i,i+3,i+2,i,i+1,i+3)
      v+=length
    }
  }
  mesh(material:T.Material){
    const g=new T.BufferGeometry()
    g.setAttribute('position',new T.Float32BufferAttribute(this.positions,3))
    g.setAttribute('normal',new T.Float32BufferAttribute(this.normals,3))
    g.setAttribute('uv',new T.Float32BufferAttribute(this.uvs,2))
    // Painted parts are negative, recesses keep the light of their neighbour above 1.
    g.setAttribute('where',new T.Float32BufferAttribute(this.texels.map((v,i)=>i%2?
      this.texels[i-1]<0?v:v/atlas.height : v<0?-1:v>=deep?2+(v-deep)/atlas.width:v/atlas.width),2))
    g.setIndex(this.indices)
    return new T.Mesh(g,material)
  }
}
/** Added to a texel's column: a fine recess, much darker than the surface next to it. */
export const deep=10000
