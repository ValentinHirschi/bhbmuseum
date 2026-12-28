/**
 * node tools/bake_rotunda.mjs [draft|encode|geometry]
 * Computes the daylight of the spiral in Cycles, from the masonry that src/rotunda.ts builds,
 * and writes public/rotunda/light.dat. About three minutes on an M1. 'draft' is quick and
 * noisy, 'encode' only repeats the last step from the maps kept in .local/rotunda.
 * 'geometry' stops before Blender, to check the masonry without waiting for the machine.
 * BLENDER gives the path of Blender 4.5 if it is not on the PATH.
 */
import {createServer} from 'vite'
import {spawnSync} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import path from 'node:path'
import {deflateSync} from 'node:zlib'

const root=path.resolve(import.meta.dirname,'..'), work=root+'/.local/rotunda', mode=process.argv[2]??'final'
mkdirSync(work,{recursive:true})
mkdirSync(root+'/public/rotunda',{recursive:true})
// The plan reads the address of the page to choose a room.
globalThis.location??=new URL('http://localhost/spirale.html')
const vite=await createServer({root,logLevel:'error',appType:'custom',server:{middlewareMode:true,hmr:false,ws:false,watch:null}})
try{
  const {masonry}=await vite.ssrLoadModule('/src/rotunda.ts')
  const {atlas,rows,canopy,plaza,slant,oculus}=await vite.ssrLoadModule('/src/spiralLight.ts')
  const {openings,charts,...parts}=masonry(false)
  const manifest={atlas,rows,canopy,plaza,slant,oculus,openings,charts,parts:{}}
  for(const [name,p] of Object.entries(parts)){
    manifest.parts[name]={vertices:p.positions.length/3,indices:p.indices.length}
    writeFileSync(`${work}/${name}.bin`,Buffer.concat([new Float32Array([...p.positions,...p.normals,...p.texels]),
      new Uint32Array(p.indices)].map(a=>Buffer.from(a.buffer))))
  }
  writeFileSync(work+'/masonry.json',JSON.stringify(manifest))
}finally{await vite.close()}
if(mode==='geometry')process.exit()
const local=homedir()+'/.local/bin/blender'
const blender=process.env.BLENDER??(existsSync(local)?local:'blender')
const {status}=spawnSync(blender,['-b','--factory-startup','--python-exit-code','1','-P',root+'/tools/bake_rotunda.py','--',work,mode],
  {stdio:'inherit'})
if(status)process.exit(status)
const packed=deflateSync(readFileSync(work+'/light.raw'),{level:9})
writeFileSync(root+'/public/rotunda/light.dat',packed)
console.log('public/rotunda/light.dat',(packed.length/1e6).toFixed(2),'MB')
