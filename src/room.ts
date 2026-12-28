import garden from './room.json'
import music from './music.json'
import jewel from './jewel.json'

export const names = ['garden', 'sculpture', 'music', 'jewel'] as const
export type RoomName = typeof names[number]
const asked = new URLSearchParams(location.search).get('room')
/** La salle affichée. On en change en rechargeant la page. */
export const roomName: RoomName = names.find(name => name === asked) ?? 'garden'

/** Un rectangle (o, u, v) ou un maillage. `atlas` situe la face dans la texture de lumière. */
export type Face = {
  kind: string; u: number[]; v: number[]; atlas: number[]
  o?: number[]; points?: number[][]; uvs?: number[][]; quads?: number[][]
}
export type Room = {
  x: number; z: number; height: number; top: number
  openings: number[][]
  /** Centre x, z et rayon d'une verrière ronde. */
  oculus?: number[]
  garden?: number[]
  /** Nombre d'ouvertures, en tête de liste, dont la vitre est claire. Une seule par défaut. */
  clear?: number
  /** Distance de la rampe aux murs. 1,65 m par défaut. */
  rail?: number
  hang: number[][]; faces: Face[]
}
/** Le Jardin et la Sculpture partagent les murs, mais pas l'accrochage. */
export function roomPlan(roomName:RoomName) {
  const room: Room = { garden, sculpture: garden, music, jewel }[roomName]
  const rail = room.rail ?? 1.65
  const clear = room.clear ?? 1
  /** Salles 3 et 4 : le contour du soleil est calculé (voir oculus.ts), le plafond ne porte pas d'ombre. */
  const softSun = !!room.oculus || clear > 1

  /** Direction du soleil. En salles 3 et 4, plus haut : la lumière tombe sous la verrière, au centre. */
  const toSun = { garden: [5.5, 12, -3.65], sculpture: [5.5, 12, -3.65], music: [3.43, 12, -1.86], jewel: [1.5, 12, -1] }[roomName]
  return {roomName,room,rail,clear,softSun,toSun}
}
export type Plan = ReturnType<typeof roomPlan>
