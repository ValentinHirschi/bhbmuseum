import * as T from 'three'
import {createWalk, expand, floorPoint, gap, makePath} from './walk'
import type {gallery} from './tour'
import type {rotunda} from './rotunda'
import {angle, bays, end, eye, height, inner, outer, pitch, polar, radius, sill, tangent, wrap, type Bay} from './spiralPlan'
import {jamb,deck} from './elevator'

const V=T.Vector3, pi=Math.PI, {clamp,degToRad,lerp,smoothstep}=T.MathUtils
const reduced=matchMedia('(prefers-reduced-motion:reduce)')
const lane=(inner+outer)/2, minimum=inner+.61, maximum=outer-.29
const shaft={minX:-1.37,maxX:1.37,minZ:-1.27,maxZ:1.27}
type Gallery=Awaited<ReturnType<typeof gallery>>
type Building=ReturnType<typeof rotunda>
type Phase={duration:number; advance:(t:number)=>void}

export function circulation(camera:T.PerspectiveCamera,canvas:HTMLCanvasElement,building:Building,rooms:Gallery[],
  tap:(x:number,y:number)=>void,manual:()=>void) {
  // 'a' is unwrapped, so a floor immediately overhead cannot capture a step.
  // Below zero is the entrance plaza. A landing also leads to a bridge or room.
  let a=-1, car=0, riding=false, onBridge=false, locked=false
  let elapsed=0, animation:Phase|undefined, next:(()=>void)[]=[]
  const p=camera.position, lift=building.lift
  const nearest=()=>bays[Math.round(a/pi)-1]
  const atDoor=()=>{
    const b=nearest()
    return b && b.depth(p)>-3.15 && Math.abs(b.span(p))<b.door.width/2-.18 ? b : undefined
  }
  const inside=()=>{
    const b=nearest()
    return b && b.depth(p)>0?b:undefined
  }
  const landing=()=> inside()?.level ?? (a<0 ? 0 : Math.abs(a/pi-Math.round(a/pi))<.087 && nearest() ? nearest().level : -1)
  const bounds=(b:Bay)=>({minX:-b.room.x,maxX:b.room.x,minZ:-b.room.z,maxZ:b.room.z})
  const obstacles=(b:Bay)=>rooms[b.level-1].obstacles
  const side=(k:number)=>k%2?-1:1
  const stop=()=>{
    if(locked)return
    animation=undefined
    next=[]
    manual()
  }
  /** The eye returns to its usual height within a few steps of a work hung higher or lower. */
  function slide(dx:number,dz:number){
    const b=nearest(), distance=Math.hypot(dx,dz)
    if(locked || riding || !distance)return 0
    const level=b && (onBridge || b.depth(p)>-1.22 && Math.abs(b.span(p))<b.door.width/2)
    const rise=p.y-eye-(a<0?0:level?b.y:height(a))
    const correction=steps(dx,dz)
    p.y+=rise*Math.exp(-2.4*distance)
    return correction
  }
  function steps(dx:number,dz:number){
    const count=Math.ceil(Math.hypot(dx,dz)/.04)
    let correction=0
    for(let i=0;i<count;i++){
      const delta=new V(dx/count,0,dz/count), q=p.clone().add(delta)
      const b=nearest()
      if(a<0){
        if(lift && gap(q,shaft)<.27){
          if(Math.abs(q.x)>1.37)q.x=Math.sign(q.x)*1.64
          else q.z=Math.sign(q.z)*1.54
        }
        if(q.x>minimum && p.z>=0 && q.z<0){
          a=angle(q)
          // Straighten the approach as the visitor steps onto the first turn.
          if(Math.abs(wrap(camera.rotation.y))<.42)correction-=wrap(camera.rotation.y)
          p.copy(polar(a,Math.min(radius(q),maximum),eye))
          continue
        }
        if(q.z<.25 && q.x<=minimum && radius(q)>inner-.31){
          if(p.z>=.25 || radius(p)>inner-.309)q.z=Math.max(q.z,Math.min(.25,p.z))
          else q.copy(polar(angle(q),inner-.31,eye))
        }
        p.copy(polar(angle(q),Math.min(radius(q),maximum),eye))
        continue
      }
      if(b && (b.depth(p)>-1.22 || b.depth(q)>-1.22)){
        const half=b.door.width/2-.23
        if(b.depth(q)>-.96 && b.depth(p)>-.96 && b.depth(p)<.26 && Math.abs(b.span(p))<=half+.001){
          const z=clamp(b.span(q),-half,half)
          q.addScaledVector(tangent(b.a),z-b.span(q))
        }
        if(b.depth(p)>=0 || b.depth(q)>=0){
          const local=b.local(p), target=b.local(q)
          const area=expand(bounds(b),-.27)
          for(const axis of ['x','z'] as const){
            const old=local[axis]
            local[axis]=target[axis]
            if(axis==='x')local.x=clamp(local.x,area.minX,area.maxX)
            else local.z=clamp(local.z,area.minZ,area.maxZ)
            if(Math.abs(b.inward[axis])>.9 && b.depth(q)<.27 && Math.abs(b.span(q))<=half+.001)local[axis]=target[axis]
            if(obstacles(b).some(box=>gap(local,box)<Math.min(.3,gap(b.local(p),box))-.00001))local[axis]=old
          }
          p.copy(b.world(local)).setY(b.y+eye)
          a=b.a+wrap(angle(p)-b.a)
          continue
        }
        if(Math.abs(b.span(q))<=half+.001 && b.depth(q)>-1.22){
          p.copy(q).setY(b.y+eye)
          a=b.a+wrap(angle(p)-b.a)
          continue
        }
      }
      if(b && lift && (onBridge || (Math.abs(q.z)<deck-.22 && radius(q)<minimum && Math.abs(a-b.a)<.14))){
        q.z=clamp(q.z,-deck+.22,deck-.22)
        q.x=side(b.level)*Math.max(jamb+.3,Math.abs(q.x))
        onBridge=radius(q)<minimum
        a=onBridge?b.a:b.a+wrap(angle(q)-b.a)
        p.copy(q).setY(b.y+eye)
        continue
      }
      const last=a
      a=clamp(a+wrap(angle(q)-angle(p)),0,end-.035)
      if(a===0 && q.z>0){a=-1;p.copy(q).setY(eye);continue}
      const r=clamp(radius(q),minimum,maximum)
      p.copy(polar(a,r,height(a)+eye))
      // Carry the heading with the curve only while walking along the ramp.
      if(r<maximum-.02 || Math.abs(delta.dot(tangent(a)))>.6*delta.length())correction+=a-last
    }
    return correction
  }
  const controls=createWalk(camera,canvas,{minX:-40,maxX:40,minZ:-40,maxZ:40},[],tap,stop,slide)

  function advance(){
    animation=undefined
    next.shift()?.()
  }
  function phase(duration:number,apply:(t:number)=>void){
    if(reduced.matches || duration<=.001){apply(1);advance();return}
    elapsed=0
    animation={duration,advance:apply}
  }
  function sequence(...steps:(()=>void)[]){
    controls.reset()
    next=steps
    advance()
  }
  function animate(seconds:number,position:(t:number)=>T.Vector3,yaw:number,tilt:number,arc=0){
    const from=new T.Euler().setFromQuaternion(camera.quaternion,'YXZ')
    const spin=wrap(yaw-arc-from.y)
    phase(seconds,t=>{
      p.copy(position(t))
      const lead=Math.min(1,t*Math.max(1,seconds*.7))
      camera.rotation.set(lerp(from.x,tilt,lead),from.y+spin*lead+arc*t,0,'YXZ')
      controls.sync()
    })
  }
  function line(to:T.Vector3,yaw:number,tilt=0,speed=3){
    const from=p.clone()
    animate(.3+from.distanceTo(to)/speed,t=>from.clone().lerp(to,t),yaw,tilt)
  }
  function plaza(to:T.Vector3,yaw:number){
    const path=makePath(p,to,{minX:-outer,maxX:outer,minZ:-outer,maxZ:outer},lift?[shaft]:[])
    if(!path){advance();return}
    animate(.3+path.getLength()/3,t=>path.getPoint(t)!.setY(eye),yaw,0)
  }
  function roomMove(b:Bay,destination:T.Vector3,target?:T.Vector3,seconds?:number){
    const start=b.local(p)
    const area=bounds(b)
    start.x=clamp(start.x,area.minX,area.maxX)
    start.z=clamp(start.z,area.minZ,area.maxZ)
    const path=makePath(start,destination,area,obstacles(b))
    if(!path){advance();return}
    const v=target?.clone().sub(destination)
    const yaw=v?b.rot+angle(v)-pi/2:camera.rotation.y
    const tilt=v?Math.atan2(v.y,radius(v)):camera.rotation.x
    const y=p.y
    animate(seconds??(.36+path.getLength()/3),t=>{
      const q=b.world(path.getPoint(t)!).setY(lerp(y,b.y+destination.y,t))
      a=b.a+wrap(angle(q)-b.a)
      return q
    },yaw,tilt)
  }
  function along(to:number,r:number,yaw?:number,tilt=.045){
    // From the very top to the plaza would take a minute: leave only the last stretch.
    if(Math.abs(to-a)>3.5*pi){
      const start=to+Math.sign(a-to)*2.6
      camera.rotation.y+=start-Math.max(a,0)
      a=start
      p.copy(polar(a,radius(p),height(a)+eye))
    }
    const start=Math.max(a,0),from=radius(p),change=to-start
    const distance=Math.hypot(change*lane,r-from)
    const heading=to+(change<0?pi-.17:.17)
    onBridge=false
    animate(.35+distance/4.2,t=>{
      a=lerp(start,to,t)
      const offset=lerp(from,r,t)
      return polar(a,offset,height(a)+eye)
    },yaw??heading,tilt,change)
  }
  /** Along the ramp to a work, glancing ahead on the way and square to the wall on arrival. */
  function stroll(to:number,r:number,y:number,seconds?:number){
    const start=Math.max(a,0),from=radius(p),rise=p.y-height(start),tilt=camera.rotation.x
    const way=Math.hypot((to-start)*lane,r-from)
    const facing=wrap(camera.rotation.y-start),spin=wrap(-pi/2-facing)
    const glance=.8*Math.sign(to-start)*smoothstep(way,3,9),aside=smoothstep(way,3,8)
    onBridge=false
    phase(seconds??.78+way*.18,t=>{
      const middle=4*t*(1-t), offset=lerp(from,r,t)
      a=lerp(start,to,t)
      p.copy(polar(a,lerp(offset,Math.min(offset,lane),middle*aside),height(a)+lerp(rise,y-height(to),t)))
      camera.rotation.set(lerp(tilt,0,t),a+facing+spin*Math.min(1,t*1.4)+glance*middle,0,'YXZ')
      controls.sync()
    })
  }
  /** Stand in front of a work. Far away, take the visitor straight to the last few steps. */
  function visit(to:number,r:number,y:number,snap=false){
    if(locked||riding)return 0
    if(snap){
      sequence(()=>stroll(to,r,y,0))
      return 0
    }
    const far=a<0 ? to*lane>16 : Math.abs(to-a)*lane>27
    if(!far){
      sequence(...toRamp(),()=>stroll(to,r,y))
      return .78+Math.abs(to-Math.max(a,0))*lane*.18
    }
    a=Math.max(0,to-.6)
    p.copy(polar(a,lane,height(a)+eye))
    camera.rotation.set(0,a-.35,0,'YXZ')
    controls.sync()
    sequence(()=>stroll(to,r,y))
    return 2
  }
  function exitSteps(){
    const steps:(()=>void)[]=[]
    const b=nearest()
    if(b && inside()){
      steps.push(()=>roomMove(b,b.edge.clone().setY(eye),b.edge.clone().sub(b.inward).setY(eye)))
    }
    if(b && (inside() || radius(p)>maximum+.01 || onBridge)){
      steps.push(()=>{
        const from=p.clone()
        animate(.25+Math.abs(radius(p)-lane)/3,t=>{
          const q=from.clone().lerp(polar(b.a,lane,b.y+eye),t)
          a=b.a+wrap(angle(q)-b.a)
          onBridge=radius(q)<minimum
          return q
        },b.a+(onBridge?-pi/2:pi/2),0)
      })
    }
    return steps
  }
  function toRamp(){
    const steps=exitSteps()
    if(a<0){
      if(p.z<.4 && p.x<inner)steps.push(()=>plaza(new V(5,eye,1.2),-pi/2))
      steps.push(()=>plaza(polar(0,lane,eye),0))
    }
    return steps
  }
  function rampTo(to:number,r=lane){
    if(riding||locked)return
    stop()
    sequence(...toRamp(),()=>along(clamp(to,0,end-.045),clamp(r,minimum,maximum)))
  }
  function groundTo(q:T.Vector3){
    if(riding||locked)return
    stop()
    const dest=polar(angle(q),Math.min(radius(q),q.z<.32?inner-.35:maximum),eye)
    if(lift && gap(dest,shaft)<.4)return
    const steps=exitSteps()
    if(a>=0)steps.push(()=>along(0,lane,pi,0))
    // From the back of the plaza to the front, go round the foot of the ramp.
    else if(p.z<.35 && radius(p)<=inner && radius(dest)>inner)
      steps.push(()=>plaza(new V(Math.sign(dest.x)*5,eye,1.2),camera.rotation.y))
    if(dest.z<.35 && dest.x<inner && (a>=0 || radius(p)>inner))
      steps.push(()=>{a=-1;plaza(new V(Math.sign(dest.x)*5,eye,1.2),pi/2)})
    sequence(...steps,()=>{a=-1;plaza(dest,camera.rotation.y)})
  }
  function threshold(b:Bay){
    const dest=polar(b.a,sill,b.y+eye)
    return ()=>{
      a=b.a
      const from=p.clone()
      animate(.25+from.distanceTo(dest)/3,t=>from.clone().lerp(dest,t),b.a-pi/2,0)
    }
  }
  function enter(b:Bay,destination:T.Vector3,target?:T.Vector3,seconds?:number){
    if(locked||riding)return
    const steps:(()=>void)[]=[]
    if(inside()!==b){
      if(atDoor()!==b)steps.push(...toRamp(),()=>along(b.a,lane,b.a-pi/2))
      steps.push(threshold(b))
    }
    sequence(...steps,()=>roomMove(b,destination,target,seconds))
  }
  function floor(b:Bay,q:T.Vector3){
    const dest=floorPoint(b.local(q),expand(bounds(b),-.31),obstacles(b).map(o=>expand(o,.32)),eye)
    if(dest){stop();enter(b,dest)}
  }
  function climb(){
    const b=bays.find(item=>item.a>a+.18)
    if(!b && a>=end-.2){rampTo(bays[bays.length-1].a);return}
    stop()
    if(!b){
      if(locked||riding)return
      sequence(...toRamp(),()=>a<end-.9?along(end-.75,lane):advance(),summit)
      return
    }
    sequence(...toRamp(),()=>along(b.a,lane),()=>line(polar(b.a,sill-.17,b.y+eye),b.a-pi/2,-.04))
  }
  /** The end of the climb: at the parapet, looking down on the whole spiral. */
  function summit(){
    const start=a,from=radius(p),to=end-.16
    animate(2.6,t=>{
      a=lerp(start,to,t)
      return polar(a,lerp(from,inner+.66,t),height(a)+eye)
    },to+1.72,-.73)
  }

  function leave(){
    const b=nearest()
    if(!b||locked||riding)return
    stop()
    sequence(...exitSteps(),()=>along(b.a+.22,lane,b.a+.44,-.075))
  }
  function moveCar(k:number,passenger:boolean){
    const start=car, from=p.clone()
    const spin=wrap(k*pi-pi/2-camera.rotation.y), dip=-.07-camera.rotation.x
    let last=0
    phase(.45+Math.abs(k-start)*1.08,t=>{
      car=lerp(start,k,t)
      lift!.set(car*pitch,0)
      if(passenger){
        p.copy(from).setY(eye+car*pitch)
        look(spin*(t-last),dip*(t-last))
        last=t
      }
    })
  }
  /** The visitor's own drags add to the slow turn of the ride. */
  function look(yaw=0,tilt=0){
    const drag=controls.pull()
    camera.rotation.set(clamp(camera.rotation.x+tilt+drag.tilt,-1.48,1.48),camera.rotation.y+yaw+drag.pan,0,'YXZ')
    controls.sync()
  }
  const gates=(open:boolean)=>()=>phase(.42,t=>{
    lift!.set(car*pitch,open?t:1-t)
    if(riding)look()
  })
  function board(k:number){
    if(!lift||k<0||locked||riding)return
    stop()
    locked=true
    const steps=onBridge?[]:exitSteps()
    const approach=polar(k*pi,jamb+.8,k*pitch+eye)
    const yaw=k*pi+pi/2
    if(k){
      if(!onBridge)steps.push(()=>along(k*pi,lane,yaw,0))
      steps.push(()=>line(approach,yaw))
    }else steps.push(()=>plaza(approach,yaw))
    if(car!==k)steps.push(gates(false),()=>moveCar(k,false),gates(true))
    sequence(...steps,()=>line(new V(0,k*pitch+eye,0),yaw),()=>{
      riding=true;locked=false;onBridge=false
      controls.pull()
    })
  }
  function ride(k:number){
    if(!lift||!riding||locked)return
    locked=true
    const steps:(()=>void)[]=[]
    if(car!==k)steps.push(gates(false),()=>moveCar(k,true),gates(true))
    sequence(...steps,()=>line(polar(k*pi,k?lane:3.6,k*pitch+eye),k*pi-pi/2,-.025),()=>{
      riding=false;locked=false;a=k?k*pi:-1
      controls.pull()
    })
  }
  function reset(){
    locked=riding=onBridge=false
    car=Math.round(car)
    lift?.set(car*pitch,1)
    controls.reset()
    stop()
  }
  // The first picture: across the plaza, the foot of the ramp and its works on the right, the
  // turns rising to the skylight. The lift stands to the left of it. Metres, then degrees.
  function arrival(){
    if(camera.aspect<.9)return lift?[-3,6.8,-42,21]:[2,7.1,-20,23]
    return lift?[2.4,7.1,-15,26]:[4.8,6,-6,25]
  }
  /** The view opens wider at the entrance and narrows with the first steps. */
  function opening(){
    const [x,z]=arrival()
    return a<0?1-smoothstep(Math.hypot(p.x-x,p.z-z),.3,5):0
  }
  function shortcut(b?:Bay){
    reset()
    if(b){
      a=b.a
      p.copy(polar(b.a,sill-.1,b.y+eye))
      camera.lookAt(b.world(new V(0,1.35,0)))
    }else{
      a=-1
      const [x,z,yaw,tilt]=arrival()
      p.set(x,eye,z)
      camera.rotation.set(degToRad(tilt),degToRad(yaw),0,'YXZ')
    }
    controls.sync()
  }
  function update(dt:number){
    if(animation){
      elapsed+=dt
      const t=Math.min(1,elapsed/animation.duration)
      animation.advance(t*t*(3-2*t))
      if(t>=1)advance()
    }else controls.update(dt)
  }
  function position(at:number,r:number,yaw:number,tilt:number){
    reset()
    a=at
    p.copy(polar(at,r,eye+height(at)))
    camera.rotation.set(tilt,yaw,0,'YXZ')
    controls.sync()
  }
  return {controls,update,stop,climb,leave,rampTo,visit,groundTo,enter,floor,shortcut,board,ride,atDoor,inside,landing,position,opening,
    get a(){return a},get riding(){return riding},get locked(){return locked},get car(){return car},
    get moving(){return !!animation||controls.moving()}}
}
