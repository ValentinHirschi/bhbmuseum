import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {bays,inner,pitch} from './spiralPlan'

export const jamb=1.25, deck=.95
export function elevator(scene:T.Scene){
  const cabin=new T.Group()
  scene.add(cabin)
  const metal=new T.MeshStandardMaterial({color:0x9c9c93,roughness:.26,metalness:.22})
  const enamel=new T.MeshStandardMaterial({color:0xfafaf6,roughness:.53})
  const luminous=new T.MeshBasicMaterial({color:0xfff7dd})
  const glass=new T.ShaderMaterial({
    transparent:true,side:T.DoubleSide,depthWrite:false,
    vertexShader:`
      varying vec3 p,n;
      void main(){
        p=(modelMatrix*vec4(position,1.)).xyz;
        n=mat3(modelMatrix)*normal;
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
      }`,
    fragmentShader:`
      varying vec3 p,n;
      void main(){
        vec3 v=normalize(cameraPosition-p);
        float rim=pow(1.-abs(dot(v,n)),3.);
        vec3 ray=reflect(-v,n);
        float shine=smoothstep(.6,.97,ray.y);
        float band=smoothstep(.14,.95,cos(13.*ray.y+ray.x*1.5));
        gl_FragColor=vec4(mix(vec3(.40,.63,.68),vec3(.97,1.,1.),band*.83+shine*.17),
                         .11+.32*rim+.13*band+.28*shine);
      }`,
  })
  glass.forceSinglePass=true
  const batches=new Map<T.Object3D,Map<T.Material,T.BufferGeometry[]>>()
  function box(parent:T.Object3D,m:T.Material,x:number,y:number,z:number,w:number,h:number,d:number){
    if(!batches.has(parent))batches.set(parent,new Map())
    const map=batches.get(parent)!
    if(!map.has(m))map.set(m,[])
    map.get(m)!.push(new T.BoxGeometry(w,h,d).translate(x,y,z))
  }
  const top=bays.length*pitch+2.79
  for(const s of [-1,1]){
    for(const t of [-1,1])box(scene,metal,s*jamb,top/2,t*1.12,.075,top,.075)
    box(scene,glass,0,top/2,s*1.13,2*jamb,top,.012)
    box(scene,metal,0,top/2,s*1.16,.09,top,.07)
    box(cabin,glass,0,1.22,s*.99,2.24,2.44,.012)
    box(cabin,metal,0,.91,s*.96,2.28,.047,.047)
    box(cabin,metal,0,.15,s*.97,2.28,.23,.05)
    box(cabin,metal,s*1.12,2.3,0,.045,.13,2)
    for(const t of [-1,1])box(cabin,enamel,s*1.11,1.18,t*.99,.073,2.36,.073)
    box(cabin,metal,s*1.1,.02,0,.06,.04,2)
  }
  box(cabin,enamel,0,-.107,0,2.32,.214,2.12)
  box(cabin,enamel,0,2.44,0,2.32,.16,2.12)
  box(cabin,luminous,0,2.35,0,1.94,.022,1.73)
  box(scene,enamel,0,top,0,2.61,.14,2.33)
  const platforms:T.Mesh[]=[]
  const gates:T.Group[][]=[]
  for(let i=0;i<=bays.length;i++){
    const y=i*pitch, side=i%2?-1:1
    const gate:T.Group[]=[]
    for(const sign of [-1,1]){
      const leaf=new T.Group()
      gate.push(leaf)
      scene.add(leaf)
      box(leaf,glass,side*jamb,y+1.14,sign*.465,.018,2.28,.93)
      box(leaf,metal,side*jamb,y+1.14,sign*.017,.04,2.28,.034)
      box(leaf,metal,side*jamb,y+.92,sign*.47,.03,.035,.9)
      box(scene,metal,side*jamb,y+1.15,sign*.955,.072,2.3,.054)
    }
    gates.push(gate)
    box(scene,metal,side*jamb,y+2.36,0,.084,.16,2.25)
    box(scene,glass,-side*jamb,y+1.42,0,.012,2.84,2.22)
    box(scene,glass,side*jamb,y+2.72,0,.012,.56,2.22)
    if(!i)continue
    const length=inner-jamb, x=side*(jamb+length/2)
    const bridge=new T.Mesh(new T.BoxGeometry(length,.145,deck*2),enamel)
    bridge.position.set(x,y-.073,0)
    bridge.userData.level=i
    platforms.push(bridge)
    scene.add(bridge)
    box(scene,metal,side*1.2,y-.047,0,.2,.092,deck*2)
    for(const sign of [-1,1]){
      box(scene,glass,x,y+.52,sign*deck,length,1.04,.022)
      box(scene,metal,x,y+1.04,sign*deck,length,.048,.05)
      box(scene,metal,x,y-.03,sign*deck,length,.15,.056)
      for(let j=1;j<4;j++)box(scene,metal,side*(j*length/4+jamb),y+.5,sign*deck,.029,1,.03)
    }
  }
  for(const [parent,group] of batches)for(const [m,pieces] of group)parent.add(new T.Mesh(mergeGeometries(pieces),m))
  function set(y:number,open:number){
    cabin.position.y=y+.009
    gates.forEach((g,i)=>g.forEach((leaf,j)=>{
      leaf.position.z=(j?1:-1)*.91*(Math.abs(y-i*pitch)<.001?open:0)
      // Retract telescoping leaves into the jamb, without panes jutting out.
      leaf.scale.z=1-Math.abs(leaf.position.z)*.97
    }))
  }
  set(0,1)
  return {set,platforms}
}
