/**
 * node tools/bake_rotunda.mjs [draft|doors|encode|geometry] [totem]
 * Computes the daylight of the spiral in Cycles, from the masonry that src/rotunda.ts builds,
 * and writes public/rotunda/light.dat, or light-totem.dat with the totem. About five minutes on an M1. 'draft' is quick and
 * noisy, 'doors' only computes the small faces again, and 'encode' only repeats the last step,
 * from the maps kept in .local/rotunda.
 * 'geometry' stops before Blender, to check the masonry without waiting for the machine.
 * BLENDER gives the path of Blender 4.5 if it is not on the PATH.
 */
import {createServer} from 'vite'
import {spawnSync} from 'node:child_process'
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {homedir} from 'node:os'
import path from 'node:path'
import {deflateSync} from 'node:zlib'

const root=path.resolve(import.meta.dirname,'..'), withTotem=process.argv.includes('totem'), name=withTotem?'light-totem.dat':'light.dat'
const work=root+'/.local/rotunda'+(withTotem?'-totem':''), mode=process.argv.slice(2).find(a=>a!=='totem')??'final'
mkdirSync(work,{recursive:true})
mkdirSync(root+'/public/rotunda',{recursive:true})
// The plan reads the address of the page to choose a room.
globalThis.location??=new URL('http://localhost/spirale.html')
const vite=await createServer({root,logLevel:'error',appType:'custom',server:{middlewareMode:true,hmr:false,ws:false,watch:null}})
try{
  const {masonry}=await vite.ssrLoadModule('/src/rotunda.ts')
  const {atlas,rows,canopy,plaza,slant,oculus,column,pole,foot,stand}=await vite.ssrLoadModule('/src/spiralLight.ts')
  const {end,height,inner,outer,roof,turn}=await vite.ssrLoadModule('/src/spiralPlan.ts')
  const {openings,charts,sills,lintel,...parts}=masonry(withTotem)
  // Where the wall gets taller: its column in the atlas, its height on both sides, the texels
  // that the end of the last turn covers.
  const a=rows.wall[2], tall=[height(a+turn)-.43-height(a),roof-height(a)]
  const step={column:Math.round(column('wall',a)),tall,hidden:3}
  const manifest={atlas,rows,canopy,plaza,slant,oculus,openings,charts,step,
    // The charts of the totem that go all the way round: their two ends are neighbours.
    wraps:withTotem?[[pole,0],[foot,1],[stand,1]].map(([{x,y,width,height},axis])=>[x,y,width,height,axis]):[],
    lintel:{...lintel,column:column('band',end)},parts:{},
    // The columns of the ramp floor over each threshold, one for each texel across the opening.
    sills:sills.map(({chart,a,width,depth})=>({chart,width,depth,outer,reach:outer-inner,
      columns:Array.from({length:chart[2]},(_,i)=>column('floor',a+Math.asin(((i+.5)/chart[2]-.5)*width/outer)))}))}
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
writeFileSync(root+'/public/rotunda/'+name,packed)
console.log('public/rotunda/'+name,(packed.length/1e6).toFixed(2),'MB')
