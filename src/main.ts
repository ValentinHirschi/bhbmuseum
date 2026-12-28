import {
  ArrowLeft, ArrowRight, ChevronLeft, ChevronRight, CircleQuestionMark, Grid2X2,
  Keyboard, Maximize, Minimize, Minus, MousePointerClick, Move, Plus, Search, X,
  ArrowUpRight, Layers, Rotate3D, Check, Sun, CloudSun, CloudLightning, Snowflake,
  Volume1, Volume2, VolumeX, Music, createElement,
} from 'lucide'
import { createAmbience, type Touch } from './ambience'
import { kinds, type Kind, type Weather } from './weather'
import { createMagnifier } from './magnifier'
import { copy } from './strings'
import { startTour, couple, type Work } from './tour'
import { names, roomName as initialRoom, type RoomName } from './room'
import type { LocationState, startSpiral } from './spiral'

const spiral=document.body.hasAttribute('data-spiral')
const withLift=new URLSearchParams(location.search).get('ascenseur')==='1'
let museum:Awaited<ReturnType<typeof startSpiral>>|undefined
let roomName:RoomName|undefined=spiral?undefined:initialRoom

const $ = <E extends HTMLElement = HTMLElement>(id:string)=>document.getElementById(id) as E
const button = (id:string)=>$<HTMLButtonElement>(id)
const canvas = $<HTMLCanvasElement>('gallery')
const grid = $<HTMLDialogElement>('works')
const layouts = $<HTMLDialogElement>('layouts')
const turntable = $<HTMLCanvasElement>('turntable')
const guide = $<HTMLDialogElement>('guide')
const viewer = $<HTMLDialogElement>('viewer')
const photo = $<HTMLImageElement>('original')
const icons={layers:Layers,rotate:Rotate3D,check:Check,grid:Grid2X2,help:CircleQuestionMark,full:Maximize,drag:Move,click:MousePointerClick,
  arrow:ArrowRight,prev:ChevronLeft,next:ChevronRight,back:ArrowLeft,zoom:Search,close:X,keys:Keyboard,
  minus:Minus,plus:Plus,external:ArrowUpRight,exitFull:Minimize,
  clear:Sun,clouds:CloudSun,storm:CloudLightning,snow:Snowflake,quiet:Volume1,loud:Volume2,mute:VolumeX,music:Music}
function icon(key:keyof typeof icons){
  return createElement(icons[key],{'aria-hidden':'true','stroke-width':1.65})
}
for(const slot of document.querySelectorAll<HTMLElement>('[data-icon]')) slot.replaceWith(icon(slot.dataset.icon as keyof typeof icons))
type Key=keyof typeof copy.fr
let language:'fr'|'en'=new URLSearchParams(location.search).get('lang')==='en'?'en':'fr'
const t=(key:Key)=>copy[language][key]
const number=(n:number)=>String(n).padStart(2,'0')
let works:Work[]=[]
let tour:Awaited<ReturnType<typeof startTour>>|undefined
let current=-1
let active:HTMLDialogElement | null=null
let modelView:ReturnType<NonNullable<NonNullable<typeof tour>['studio']>>|undefined
function showScale(scale:number){
  $('scale').textContent=Math.round(scale*100)+'%'
  button('smaller').disabled=scale<=1.0001
  button('larger').disabled=scale>=5.9999
}
const magnifier=createMagnifier($('image-area'),photo,n=>{if(turntable.hidden)showScale(n)})
const zoom=()=>turntable.hidden?magnifier:modelView!
const angles=Array.from(document.querySelectorAll<HTMLButtonElement>('[data-angle]'))
angles.forEach((b,i)=>{
  if(i) {
    const img=document.createElement('img')
    img.src='/collection/couple/'+i+'.webp'
    img.alt=''
    img.loading='lazy'
    b.append(img)
  }
  b.onclick=()=>angle(i)
})
function angle(i:number){
  angles.forEach((b,k)=>b.setAttribute('aria-pressed',String(k===i)))
  const model=i===0 && !!tour?.studio
  $('image-area').hidden=model
  turntable.hidden=$('orbit-tip').hidden=!model
  $('viewer').classList.toggle('studio',model)
  if(model){
    modelView??=tour!.studio!(turntable,n=>{if(!turntable.hidden)showScale(n)})
    modelView.reset()
  } else {
    const work=works[current]
    photo.alt=work.title+' — Coralie Hirschi'+(work.year?', '+work.year:'')
    photo.src='/collection/'+(work===couple?'couple/'+i:work.code)+'.webp'
    magnifier.reset()
  }
}
function rooms(){
  for(const image of layouts.querySelectorAll('img')){
    if(!image.hasAttribute('src'))image.src='/collection/'+image.dataset.room+'-room.webp'
  }
  for(const name of museum?.order??names){
    const link=$<HTMLAnchorElement>(name+'-link')
    const here=name===roomName
    link.href=museum?'#'+name:'/?room='+name+(language==='en'?'&lang=en':'')
    link.setAttribute('aria-current',here?'page':'false')
    link.querySelector('i')!.replaceChildren(icon(here?'check':'arrow'))
    link.onclick=museum?e=>{e.preventDefault();closeModal();manual();museum!.shortcut(name)}:here?e=>{e.preventDefault();closeModal()}:null
  }
  openModal(layouts)
}
$('rooms').onclick=rooms

// The chosen weather and volume carry over to the other room.
const ambience=createAmbience()
const saved=(()=>{
  try { return JSON.parse(localStorage.getItem('bhb-ambience')||'{}') }
  catch { return {} }
})()
const fraction=(n:unknown,fallback:number)=>typeof n==='number' && n>=0 && n<=1?n:fallback
const weather:Weather={kind:kinds.includes(saved.kind)?saved.kind:'clear',cover:fraction(saved.cover,0)}
// Pas d'orage dans la salle de musique : il y fait beau, et l'orage choisi
// ailleurs attend le visiteur dans les autres salles.
let elsewhere:Weather|undefined
if(roomName==='music' && weather.kind==='storm'){
  elsewhere={...weather}
  Object.assign(weather,{kind:'clear',cover:0})
}
let cloudy=weather.cover||.55
ambience.setVolume(fraction(saved.volume,ambience.volume))
const cover=$<HTMLInputElement>('cover'),volume=$<HTMLInputElement>('volume')
const skies=Array.from(document.querySelectorAll<HTMLButtonElement>('[data-weather]'))
const percent=(n:number)=>Math.round(n*100)+(language==='fr'?' %':'%')
function showAmbience(){
  const overcast=weather.kind==='storm'||weather.kind==='snow'
  const clouds=overcast?1:weather.cover
  for(const b of skies)b.setAttribute('aria-pressed',String(b.dataset.weather===weather.kind))
  $('weather').replaceChildren(icon(weather.kind))
  $('weather').title=t('weather')+' · '+t(weather.kind)
  $('weather').setAttribute('aria-label',$('weather').title)
  cover.disabled=overcast
  cover.value=String(Math.round(clouds*100))
  cover.style.setProperty('--fill',clouds*100+'%')
  $('cover-value').textContent=percent(clouds)
  if(roomName!=='music')return
  const level=ambience.muted?0:ambience.volume
  const state=!level?'mute':level<.5?'quiet':'loud'
  $('sound').replaceChildren(icon(state))
  $('mute').replaceChildren(icon(state))
  $('mute').title=t(ambience.muted?'unmute':'mute')
  $('mute').setAttribute('aria-label',$('mute').title)
  volume.value=String(Math.round(level*100))
  volume.style.setProperty('--fill',level*100+'%')
  $('volume-value').textContent=percent(level)
}
// Le visiteur a coupé le son lui-même : aucune note ne le rétablit à sa place.
let refused=false
function saveAmbience(){
  showAmbience()
  try {
    localStorage.setItem('bhb-ambience',JSON.stringify({...(elsewhere??weather),volume:ambience.volume}))
    if(roomName==='music')sessionStorage.setItem('bhb-sound',ambience.muted?(refused?'off':''):'on')
  } catch { /* Private windows may refuse storage. */ }
}
function setWeather(kind:Kind,clouds:number){
  elsewhere=undefined
  weather.kind=kind
  weather.cover=clouds
  if(clouds)cloudy=clouds
  tour?.setWeather({...weather})
  pale()
  saveAmbience()
}
for(const b of skies)b.onclick=()=>{
  const kind=b.dataset.weather as Kind
  setWeather(kind,kind==='clear'?0:kind==='clouds'?cloudy:weather.cover)
}
cover.oninput=()=>{
  const clouds=cover.valueAsNumber/100
  setWeather(clouds?'clouds':'clear',clouds)
}
function setMuted(muted:boolean){
  if(!muted && !ambience.volume)ambience.setVolume(.6)
  ambience.setMuted(muted)
  refused=muted
  saveAmbience()
}
/** Une note demandée d'un geste rétablit le son, sauf s'il a été coupé exprès. */
function wantSound(){
  if(ambience.muted && !refused)setMuted(false)
}
let arrival:ReturnType<typeof setTimeout>|undefined
/** Joue la note de la gravure au moment où le visiteur arrive devant elle. */
function soundWork(seconds:number){
  clearTimeout(arrival)
  hush()
  const midi=works[current]?.midi
  if(!midi)return
  wantSound()
  arrival=setTimeout(()=>sing(midi),seconds*700)
}
/** Une noire, en secondes : environ 88 à la minute. */
const beat=.68
/**
 * L'air de la salle 3, deux mesures à quatre temps : do blanche, ré noire, mi bémol
 * noire, ré noire pointée, mi bémol croche, ré blanche. Joué en balade swing : la croche
 * tombe au dernier tiers du temps, les notes se posent un rien en arrière, les deux
 * mi bémol sont appuyés et glissés, le ré final est bercé.
 */
const phrase:{midi:number;at:number;velocity:number;touch?:Touch}[]=[
  {midi:48,at:0,velocity:.58},
  {midi:50,at:2.07,velocity:.46},
  {midi:51,at:3.1,velocity:.68,touch:{slide:70}},
  {midi:50,at:4.03,velocity:.5},
  {midi:51,at:5.7,velocity:.62,touch:{slide:55}},
  {midi:50,at:6.1,velocity:.52,touch:{vibrato:13}},
]
let singing:ReturnType<typeof setTimeout>[]=[]
function hush(){
  singing.forEach(clearTimeout)
  singing=[]
}
/** Le violoncelle chante sa phrase une fois, sans jamais la répéter de lui-même. */
function chant(delay=0){
  hush()
  if(roomName!=='music')return
  singing=phrase.map(({midi,at,velocity,touch})=>setTimeout(()=>sing(midi,velocity,touch),(delay+at*beat)*1000))
}
function sing(midi:number,velocity=.62,touch?:Touch){
  tour?.press(midi)
  ambience.play(midi,velocity,0,touch)
}
$('mute').onclick=()=>{
  setMuted(!ambience.muted)
  if(ambience.muted)hush()
  else chant(.4)
}
volume.oninput=()=>{
  const level=volume.valueAsNumber/100
  // Keep the last audible level, so unmuting after dragging to zero restores it.
  if(level)ambience.setVolume(level)
  if(ambience.muted!==!level)ambience.setMuted(!level)
  refused=!level
  saveAmbience()
}
let panel=''
function openPanel(name:string){
  panel=name
  for(const id of ['weather','sound']){
    $(id+'-panel').hidden=id!==name
    $(id).setAttribute('aria-expanded',String(id===name))
  }
}
$('weather').onclick=()=>openPanel(panel==='weather'?'':'weather')
$('sound').onclick=()=>{
  const opening=panel!=='sound'
  openPanel(opening?'sound':'')
  // A crossed-out speaker is a request for sound.
  if(opening && ambience.muted){
    setMuted(false)
    chant(.4)
  }
}
window.addEventListener('pointerdown',e=>{
  if(panel && !(e.target as Element).closest('.menu'))openPanel('')
},{capture:true})

function setLanguage() {
  document.documentElement.lang=language
  for(const b of angles.slice(1)) b.setAttribute('aria-label',t('photo')+' '+b.dataset.angle)
  $('lang').textContent=language==='fr'?'EN':'FR'
  $('lang').title=language==='fr'?'English':'Français'
  $('lang').setAttribute('aria-label',$('lang').title)
  canvas.setAttribute('aria-label',t('canvas'))
  for (const e of document.querySelectorAll<HTMLElement>('[data-t]')) e.textContent=t(e.dataset.t as Key)
  for (const e of document.querySelectorAll<HTMLElement>('[data-label]')) {
    const label=t(e.dataset.label as Key)
    e.title=label
    e.setAttribute('aria-label',label)
  }
  if(museum&&!roomName)$('count').textContent=ground?museum.order.length+' '+t('rooms'):works.length+' '+t('works')
  document.title=document.querySelector('h1')!.textContent+' — Coralie Hirschi'
  showAmbience()
  updateCaption()
}
function updateCaption(){
  $('entrance').hidden=current>=0
  $('focus').hidden=current<0
  if(current<0) return
  const work=works[current]
  $('number').textContent=t('work')+' '+number(current+1)+' / '+number(works.length)
  $('caption-title').textContent=work.title
  $('caption-meta').textContent=[work.note,work.year,work.medium].filter(Boolean).join('  ·  ')||work.code
}
function openModal(d:HTMLDialogElement){
  if(active) closeModal()
  openPanel('')
  active=d
  tour?.enable(false)
  d.showModal()
}
function closeModal(){
  if(!active) return
  active.close()
  active=null
  tour?.enable(true)
  canvas.focus({preventScroll:true})
}
function manual(){
  if(!spiral||museum)$('hints').classList.add('hidden')
  clearTimeout(arrival)
  if(current!==-1){
    current=-1
    updateCaption()
  }
}
function select(i:number){
  if(active) closeModal()
  current=i
  updateCaption()
  canvas.focus({preventScroll:true})
  if(tour) soundWork(tour.go(i))
  else if(i>=0) inspect()
}
function home(){
  select(-1)
  $('hints').classList.remove('hidden')
}
function step(delta:number){
  const i=(current+delta+works.length)%works.length
  if(active===viewer){
    current=i
    tour?.go(i,true)
    soundWork(0)
    updateCaption()
    showDetails()
  } else select(i)
}
function showDetails(){
  const work=works[current]
  $('sheet-num').textContent=t('work')+' '+number(current+1)
  $('sheet-title').textContent=work.title
  $('sheet-name').textContent='Coralie Hirschi'+(work.year?', '+work.year:'')
  $('angles').hidden=$('model-note').hidden=work!==couple
  angles[0].hidden=!tour?.studio
  $('sequence').textContent=number(current+1)+' / '+number(works.length)
  const data=$('sheet-data')
  data.replaceChildren()
  for(const [label,value] of [[t('technique'),work.medium],[t('support'),work.support],[t('size'),work.dimensions],[t('number'),work===couple?'':work.code]]){
    if(!value) continue
    const dt=document.createElement('dt'),dd=document.createElement('dd')
    dt.textContent=label
    dd.textContent=value
    if(label===t('technique') && work.detail) {
      const detail=document.createElement('small')
      detail.textContent=work.detail
      dd.append(detail)
    }
    data.append(dt,dd)
  }
  $<HTMLAnchorElement>('source').href=work===couple?'https://www.coralie-hirschi.com/blast-from-the-past/sculptures/':'https://www.coralie-hirschi.com/catalogue/oeuvre.php?id='+work.id
  $('image-area').removeAttribute('data-error')
  $('viewer').querySelector('aside')!.scrollTop=0
  angle(work===couple && tour?.studio?0:1)
}
photo.onerror=()=>{ $('image-area').dataset.error=t('error') }
function inspect() {
  if(current<0)return
  openModal(viewer)
  showDetails()
}
function createIndex(){
  works.forEach((work,i)=>{
    const card=document.createElement('button')
    const image=document.createElement('img')
    image.alt=''
    image.src=work===couple?'/collection/couple/1.webp':'/collection/thumb-'+work.code+'.webp'
    image.loading='lazy'
    const label=document.createElement('span')
    const count=document.createElement('small')
    const title=document.createElement('strong')
    const date=document.createElement('time')
    count.textContent=number(i+1)
    title.textContent=work.title
    date.textContent=[work.note,work.year||work.kind].filter(Boolean).join('  ·  ')||work.code
    label.append(count,title,date)
    card.append(image,label)
    card.onclick=()=>select(i)
    $('grid').append(card)
  })
}
function index(){
  openModal(grid)
  const cards=$('grid').querySelectorAll('button')
  cards.forEach((card,i)=>card.setAttribute('aria-current',String(i===current)))
  if(current<0) grid.scrollTop=0
  else cards[current].scrollIntoView({block:'nearest'})
}
$('catalogue').onclick=index
$('help').onclick=()=>openModal(guide)
$('home').onclick=$('leave').onclick=$('reset').onclick=home
$('start').onclick=()=>{if(museum&&!roomName){manual();museum.climb();canvas.focus()}else select(0)}
$('back').onclick=$('prev').onclick=()=>step(-1)
$('forward').onclick=$('next').onclick=()=>step(1)
$('inspect').onclick=inspect
$('lang').onclick=()=>{language=language==='fr'?'en':'fr';setLanguage()}
$('larger').onclick=()=>zoom().zoomBy(1.5)
$('smaller').onclick=()=>zoom().zoomBy(1/1.5)
$('scale').onclick=()=>zoom().reset()
for (const close of document.querySelectorAll<HTMLButtonElement>('[data-close]'))close.onclick=closeModal
for (const dialog of [grid,guide,viewer,layouts]){
  dialog.oncancel=e=>{e.preventDefault();closeModal()}
  dialog.addEventListener('click',e=>{
    if(e.target!==dialog)return
    const bounds=dialog.getBoundingClientRect()
    if(e.clientX<bounds.left || e.clientX>bounds.right || e.clientY<bounds.top || e.clientY>bounds.bottom) closeModal()
  })
}
$('full').hidden=!document.fullscreenEnabled
$('full').onclick=async()=>{
  if(document.fullscreenElement) await document.exitFullscreen()
  else await document.documentElement.requestFullscreen()
}
document.addEventListener('fullscreenchange',()=>{
  const state=document.fullscreenElement?'exitFull':'full'
  $('full').replaceChildren(icon(state))
  $('full').dataset.label=state
  setLanguage()
})
window.addEventListener('keydown',e=>{
  if((!works.length&&!museum) || e.metaKey || e.ctrlKey || e.altKey)return
  if (active && active!==viewer)return
  if(panel && e.key==='Escape'){
    const opener=$(panel)
    openPanel('')
    opener.focus()
    return
  }
  // Leave the arrow keys to the sliders.
  if(e.target instanceof HTMLInputElement)return
  if(active===viewer && !turntable.hidden && e.target===turntable && ['ArrowLeft','ArrowRight'].includes(e.key)){
    e.preventDefault()
    modelView?.rotate(e.key==='ArrowLeft'?-.18:.18)
  }else if(current>=0 && (e.key==='ArrowLeft'||e.key==='ArrowRight')){
    e.preventDefault()
    step(e.key==='ArrowLeft'?-1:1)
  }else if(active===viewer){
    if (e.key==='+' || e.key==='=') zoom().zoomBy(1.5)
    if (e.key==='-') zoom().zoomBy(1/1.5)
    if (e.key==='0') zoom().reset()
  }else if(e.key==='Escape'){
    // In the spiral the visitor stays there: only the caption closes.
    if(!museum)home()
    else if(current>=0)museum.unselect()
  }
  else if(e.key==='Enter' && e.target===canvas && current>=0) inspect()
  else if(e.key==='?') openModal(guide)
})

const slots=document.querySelectorAll<HTMLElement>('[data-t=room]')
let ground=true
function signage(state?:LocationState){
  ground=!!state?.ground
  for(const slot of slots)slot.dataset.t=roomName?roomName+'Room':state?.ground?'ground':'ramp'
  $('count').dataset.t=roomName?roomName+'Count':'rooms'
  for(const heading of document.querySelectorAll<HTMLElement>('.exhibition')){
    if(spiral)heading.dataset.t=roomName??'spiral'
    else if(roomName==='music'||roomName==='jewel')heading.dataset.t=roomName
  }
  for(const only of document.querySelectorAll<HTMLElement>('[data-only]'))only.hidden=only.dataset.only!==roomName
  document.querySelector<HTMLElement>('[data-weather=storm]')!.hidden=!spiral&&roomName==='music'
  if(!state)return
  $('catalogue').hidden=!roomName&&(state.ride||state.busy)
  $('return-ramp').hidden=!roomName||state.busy
  $('board').hidden=!withLift||state.level<0||state.ride||state.busy
  $('stops').hidden=!state.ride||state.busy
  $('start').hidden=state.busy||state.ride
  $('start').querySelector('span')!.dataset.t=roomName?'start':state.ground?'climb':state.descend?'descend':state.top?'summit':'continue'
  if(state.ride||state.busy)document.querySelector<HTMLElement>('h1')!.dataset.t=state.busy?'travel':'lift'
}
signage()
if(spiral){
  $('variant').setAttribute('aria-checked',String(withLift))
  $('variant').onclick=()=>{
    const url=new URL(location.href)
    url.searchParams.set('ascenseur',withLift?'0':'1')
    url.searchParams.set('lang',language)
    location.assign(url)
  }
  $('return-ramp').onclick=()=>{museum?.leave();canvas.focus()}
  $('board').onclick=()=>{museum?.board();canvas.focus()}
}
function prepareStops(order:RoomName[]){
  const destinations=$('destinations')
  for(const [k,name] of (['ground',...order] as const).entries()){
    if(k){
      const chooser=document.querySelector('.layouts')!
      let link=$<HTMLAnchorElement>(name+'-link')
      if(!link){
        link=chooser.firstElementChild!.cloneNode(true) as HTMLAnchorElement
        link.id=name+'-link'
        link.querySelector('img')!.dataset.room=name
        link.querySelector('span')!.dataset.t=name+'Room'
        link.querySelector('strong')!.dataset.t=name
      }
      chooser.append(link)
    }
    const stop=document.createElement('button')
    const n=document.createElement('small')
    n.textContent=number(k)
    const label=document.createElement('span')
    label.dataset.t=name
    stop.append(n,label)
    stop.onclick=()=>{museum?.ride(k);canvas.focus()}
    destinations.append(stop)
  }
}
function locationChanged(state:LocationState,collection:Work[]){
  // The ramp has its own works, between those of the rooms.
  if(works!==collection){
    current=-1
    hush()
    clearTimeout(arrival)
    roomName=state.room
    works=collection
    $('grid').replaceChildren()
    createIndex()
  }
  pale(state)
  signage(state)
  setLanguage()
}
/** Dark letters on a light veil in the white rotunda, except under a storm. */
let hall=false
function pale(state?:LocationState){
  if(state)hall=!state.inside
  document.body.toggleAttribute('data-pale',hall && weather.kind!=='storm')
}
setLanguage()
$('museum').inert=true
function offer(label:Key,action:()=>void,main=false){
  const choice=document.createElement('button')
  choice.className=main?'action dark':'action'
  choice.dataset.t=label
  choice.textContent=t(label)
  choice.onclick=action
  $('splash').append(choice)
}
function notice(message:Key){
  for(const choice of $('splash').querySelectorAll('button'))choice.remove()
  $('message').dataset.t=message
  $('message').textContent=t(message)
}
// Without any progress for a while, say so. The download goes on.
let stall=0
function progress(n:number){
  $('progress').style.transform='scaleX('+n+')'
  clearTimeout(stall)
  if($('message').dataset.t==='slow')notice(spiral?'preparing':'loading')
  if(n<1)stall=window.setTimeout(()=>{
    notice('slow')
    offer('retry',()=>location.reload(),true)
  },20000)
}
async function start(){
  const hooks={select,manual,inspect,progress,
    pass:(midi:number)=>{hush();sing(midi)},
    meet:(seconds:number)=>{wantSound();chant(Math.max(.3,seconds*.7))},
    key:(midi:number,pan:number)=>{hush();wantSound();ambience.play(midi,.7,pan)}}
  if(spiral){
    const {startSpiral}=await import('./spiral')
    tour=museum=await startSpiral(canvas,{...hooks,location:locationChanged},weather,withLift)
    prepareStops(museum.order)
    setLanguage()
  }else{
    const response=await fetch('/collection/'+(roomName==='sculpture'?'works':roomName)+'.json')
    if(!response.ok) throw Error('Missing local collection')
    works=await response.json()
    if(roomName==='sculpture')works.unshift(couple)
    createIndex()
    tour=await startTour(canvas,works,hooks,weather)
  }
  clearTimeout(stall)
  document.body.dataset.ready='true'
  $('museum').inert=false
  $('splash').setAttribute('aria-hidden','true')
  if(roomName!=='music')return
  // Resume after changing rooms. The browser may wait for the next click.
  try {
    const sound=sessionStorage.getItem('bhb-sound')
    refused=sound==='off'
    if(sound==='on'){
      setMuted(false)
      chant(.8)
    }
  } catch { /* Storage is optional. */ }
}
start().catch(async error=>{
  console.error(error)
  clearTimeout(stall)
  if(!works.length&&spiral){
    // Without the 3D view, the works of the ramp can still be browsed.
    works=await fetch('/collection/ramp.json').then(r=>r.ok?r.json():[]).catch(()=>[])
    createIndex()
  }
  $('splash').classList.add('failed')
  notice(works.length?'fallback':'missing')
  if(works.length)offer('list',index,true)
  else offer('retry',()=>location.reload(),true)
  offer('rooms',rooms)
})
