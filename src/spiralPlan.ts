import { Vector3 as V } from 'three'
import { roomPlan, type RoomName } from './room'
import type { Opening } from './architecture'

// Each half turn is a stop. The next gallery over the same footprint is 6 m higher.
export const entries: {name:RoomName; door:Opening}[] = [
  {name:'garden', door:{wall:1, centre:-3.85, width:2.8, height:3.1}},
  {name:'sculpture', door:{wall:3, centre:4.16, width:2.42, height:3.1}},
  {name:'music', door:{wall:0, centre:3.8, width:1.82, height:2.8}},
  {name:'jewel', door:{wall:0, centre:2.1, width:1.62, height:2.56}},
]
export const inner=7.8, outer=12.3, sill=outer+.68, pitch=3, eye=1.59
export const end=(entries.length+3)*Math.PI, roof=pitch*(entries.length+4)+.5
export const turn=Math.PI*2
/** The totem in the middle of the void, on its round foot. 'from' is the angle where its first length starts. */
export const totem={height:18,radius:1.07,foot:2.1,rise:1.8,from:-2.29}
export const radial=(a:number)=>new V(Math.cos(a),0,-Math.sin(a))
export const tangent=(a:number)=>radial(a+Math.PI/2)
export const polar=(a:number,r:number,y=0)=>radial(a).multiplyScalar(r).setY(y)
export const angle=(p:V)=>Math.atan2(-p.z,p.x)
export const wrap=(a:number)=>Math.atan2(Math.sin(a),Math.cos(a))
export const radius=(p:V)=>Math.hypot(p.x,p.z)

/** One constant slope from the plaza to the top: a true helix, without landings. */
export const height=(a:number)=>pitch*Math.max(0,a)/Math.PI
/** What separates the ramp from a level floor on the axis of an opening, 'span' metres beside it. */
export const slip=(span:number)=>pitch/Math.PI*Math.asin(span/outer)

export const bays=entries.map(({name,door},i)=>{
  const {room}=roomPlan(name)
  const level=i+1, a=level*Math.PI, y=level*pitch
  const inward=[new V(1,0,0),new V(0,0,1),new V(-1,0,0),new V(0,0,-1)][door.wall]
  const edge=door.wall%2 ? new V(door.centre,0,-inward.z*room.z)
    : new V(-inward.x*room.x,0,door.centre)
  const rot=a-angle(inward)
  const up=new V(0,1,0)
  const origin=polar(a,sill,y)
  const world=(p:V)=>p.clone().sub(edge).applyAxisAngle(up,rot).add(origin)
  const local=(p:V)=>p.clone().sub(origin).applyAxisAngle(up,-rot).add(edge)
  const depth=(p:V)=>p.dot(radial(a))-sill
  const span=(p:V)=>p.dot(tangent(a))
  /** The floor on the way in. The stone of the threshold twists from the slope to the level of the room. */
  const ground=(p:V)=>y+slip(Math.max(-outer,Math.min(outer,span(p))))*Math.max(0,Math.min(1,-depth(p)/(sill-outer)))
  return {name,door,level,a,y,rot,edge,inward,world,local,depth,span,ground,origin,room}
})
export type Bay=typeof bays[number]
