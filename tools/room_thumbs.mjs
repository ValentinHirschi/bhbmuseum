import { chromium } from 'playwright'
import { writeFile } from 'node:fs/promises'
const browser=await chromium.launch({channel:process.env.PW_BROWSER || 'chrome',args:['--enable-gpu']})
const thumbs=new Map()
try{
  const page=await browser.newPage({ viewport:{width:1440,height:900},reducedMotion:'reduce' })
  page.on('pageerror',console.error)
  for (const room of process.argv.length>2?process.argv.slice(2):['garden','sculpture','music','jewel']) {
    await page.goto((process.env.MUSEUM_URL||'http://127.0.0.1:5173/')+'?room='+room)
    await page.locator('body[data-ready=true]').waitFor({state:'attached'})
    await page.addStyleTag({content:'#museum>*:not(canvas){display:none}'})
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
    const frame=await page.locator('#gallery').screenshot()
    const data=await page.evaluate(async png=>{
      const image=new Image()
      image.src='data:image/png;base64,'+png
      await image.decode()
      const target=document.createElement('canvas')
      target.width=880
      target.height=550
      const cx=target.getContext('2d')
      cx.imageSmoothingQuality='high'
      cx.drawImage(image,0,0,880,550)
      return target.toDataURL('image/webp',.92).split(',')[1]
    },frame.toString('base64'))
    thumbs.set(room,Buffer.from(data,'base64'))
  }
}finally{await browser.close()}
for(const [room,data] of thumbs)await writeFile('public/collection/'+room+'-room.webp',data)
