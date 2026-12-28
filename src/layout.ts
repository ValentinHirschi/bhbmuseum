import {Vector3 as V} from 'three'
import type { Plan } from './room'
import gardenPlan from './garden-arrangement.json'

export function layout({room, roomName}: Plan) {
  const { x:X, z:Z } = room
  // Parois dans le sens de la visite : ouest, nord, est, sud.
  type Group = { wall:number; columns:number[]; rows:number[]; lowerColumns?:number[] }
  const groups:Group[] = roomName==='garden' ? gardenPlan.groups :
    room.hang.map((columns,wall)=>({wall,columns,rows:[1.55]}))

  function position(wall:number,p:number,y:number) {
    const base = [new V(-X,y,p),new V(p,y,-Z),new V(X,y,p),new V(p,y,Z)][wall]
    const normal = [new V(1,0,0),new V(0,0,1),new V(-1,0,0),new V(0,0,-1)][wall]
    return { base, normal, angle: (1-wall)*Math.PI/2 }
  }

  // La visite parcourt chaque groupe ligne par ligne, de gauche à droite.
  const places = groups.flatMap(({wall,columns,rows,lowerColumns}) =>
    rows.flatMap((y,i)=>(i===1 && lowerColumns ? lowerColumns : columns).map(p=>position(wall,p,y))))
  const count = places.length
  function mount(index:number) { return places[index] }

  // Un projecteur par colonne, orienté entre les deux rangées.
  const spotTargets = groups.flatMap(({wall,columns,rows}) => {
    const y = (rows[0]+rows[rows.length-1])/2
    return columns.map(p=>position(wall,p,y))
  })
  return {count,mount,spotTargets}
}
