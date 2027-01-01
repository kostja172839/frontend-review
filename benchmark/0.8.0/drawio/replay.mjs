import {createRequire} from 'node:module'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
const here=path.dirname(fileURLToPath(import.meta.url))
const require=createRequire(import.meta.url)
const {chromium}=require('playwright')
const route=JSON.parse(fs.readFileSync(path.join(here,'route.json'),'utf8'))
const repo=fs.realpathSync(process.argv[2]||'drawio'),root=fs.realpathSync(path.join(repo,'src/main/webapp'))
const sha=execFileSync('git',['-C',repo,'rev-parse','HEAD'],{encoding:'utf8'}).trim()
assert.equal(sha,route.commit)
assert.equal(createHash('sha256').update(fs.readFileSync(path.join(root,'index.html'))).digest('hex'),route.index)
const output=fs.mkdtempSync('trial-')
const meta={commit:sha,playwright:require('playwright/package.json').version,source:'Local draw.io snapshot, unmodified application. Separate outcome check, not an automatic CLI verdict.',runs:[]}
const origin='http://127.0.0.1:12906'
const browser=await chromium.launch({executablePath:process.env.FR_CHROMIUM||undefined,headless:true,chromiumSandbox:true})
meta.browser=browser.version()
const write=()=>fs.writeFileSync(output+'/results.json',JSON.stringify(meta,null,2))
console.log(output)
const controls=[{name:'desktop',width:1366,height:900,touch:false},{name:'narrow',width:390,height:844,touch:false},{name:'touch',width:390,height:844,touch:true}]
async function run({name,width,height,touch},pass){
 const row={name,width,height,touch,pass,route:[],blocked:[],missing:[],errors:[]}
 meta.runs.push(row)
 const ctx=await browser.newContext({viewport:{width,height},locale:'en-US',serviceWorkers:'block',acceptDownloads:false,hasTouch:touch,isMobile:touch,deviceScaleFactor:1})
 await ctx.routeWebSocket('**/*',ws=>ws.close())
 await ctx.route('**/*',async r=>{
  const u=new URL(r.request().url())
  if(u.origin!==origin||!['GET','HEAD'].includes(r.request().method())){row.blocked.push(u.origin+u.pathname);return r.abort()}
  try {
   const rel=decodeURIComponent(u.pathname.slice(1))
   if(rel.split('/').some(s=>s.startsWith('.')||s.includes('\\')||s.includes(':')))return r.abort()
   let file=path.resolve(root,rel)
   if(fs.statSync(file).isDirectory())file=path.join(file,'index.html')
   file=fs.realpathSync(file)
   if(!file.startsWith(root+path.sep)||!fs.statSync(file).isFile())return r.abort()
   return await r.fulfill({path:file})
  }catch{row.missing.push(u.pathname);await r.fulfill({status:404,body:'Not found'}).catch(()=>{})}
 })
 const page=await ctx.newPage()
 page.on('pageerror',err=>row.errors.push(err.message))
 page.setDefaultTimeout(4500)
 const go=loc=>touch?loc.tap():loc.click()
 const capture=async step=>{if(pass===1)await page.screenshot({path:output+'/'+name+'-'+step+'.png',animations:'disabled'})}
 const canvas=page.locator('.geDiagramContainer svg path')
 const hit=el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}
 try{
  assert.deepEqual(await ctx.storageState(),{cookies:[],origins:[]})
  await page.goto(origin+'/',{waitUntil:'domcontentloaded',timeout:22000})
  const field=page.locator('#geOmniSearch')
  await page.locator('.geDiagramContainer').waitFor()
  await field.waitFor({state:'attached'})
  await page.evaluate(()=>document.fonts.ready)
  await page.waitForFunction(()=>document.querySelector('.geDiagramContainer svg') && !document.querySelector('.geDialog'))
  await page.waitForTimeout(500)
  row.initialSearchHit=await field.evaluate(hit)
  assert.equal(row.initialSearchHit,width>390)
  assert.equal(await canvas.count(),0)
  await capture('initial')
  if(width===390){
   const view=page.locator(route.path.via[0].selector)
   const byView=await view.count()===1&&(await view.innerText()).trim()==='View'
   row.route.push({step:'View',savedSelector:byView})
   await go(byView?view:page.locator('a[title^="View ("]:visible').first())
   const shapes=page.getByText('Shapes',{exact:true}).filter({visible:true}).first()
   await shapes.waitFor()
   const candidate=page.locator(route.path.via[1].selector)
   const byShapes=await candidate.count()===1&&(await candidate.innerText()).includes('Shapes')
   row.route.push({step:'Shapes',savedSelector:byShapes})
   await capture('menu')
   assert(byShapes);await go(candidate)
  }
  await page.waitForFunction(()=>{const e=document.querySelector('#geOmniSearch'),r=e.getBoundingClientRect();return e===document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)})
  row.restoredSearchHit=await field.evaluate(hit)
  const exact=await page.locator(route.path.target).count()===1&&await page.locator(route.path.target).getAttribute('id')==='geOmniSearch'
  row.route.push({step:'Search',savedSelector:exact})
  assert(exact);await go(page.locator(route.path.target))
  await field.fill('triangle')
  await field.press('Enter')
  const result=page.locator('.geSearchSidebar .geItem[aria-label="Triangle"]').first()
  await result.waitFor()
  assert.equal(await field.inputValue(),'triangle')
  assert.equal(await canvas.count(),0)
  await go(result)
  await page.waitForFunction(()=>[...document.querySelectorAll('.geDiagramContainer svg path')].some(n=>n.getBoundingClientRect().width>10))
  await page.waitForTimeout(700)
  await page.mouse.move(1,1)
  row.inserted=await canvas.evaluateAll(nodes=>nodes.map(n=>{const r=n.getBoundingClientRect();return {d:n.getAttribute('d'),x:r.x,y:r.y,w:r.width,h:r.height,inView:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight}}))
  assert.equal(row.inserted.length,1)
  const shape=row.inserted[0]
  assert.match(shape.d,/^M [\d. -]+ L [\d. -]+ L [\d. -]+ Z$/)
  assert(shape.inView&&shape.w>10&&shape.h>10)
  await capture('inserted')
  const undo=page.locator('a[title^="Undo"]:visible').first()
  await go(undo)
  await page.waitForFunction(()=>!document.querySelector('.geDiagramContainer svg path'))
  row.shapesAfterUndo=await canvas.count()
  assert.equal(row.shapesAfterUndo,0)
  assert.deepEqual(row.errors,[]);assert.deepEqual(row.missing,[])
  row.passed=true
 }catch(e){row.failure=e.message.split('\n')[0].slice(0,170);await capture('failure');console.log(name,e.message.slice(0,420))}
 finally{await ctx.close();write();console.log(name,pass,row.route,row.passed, row.inserted?.[0]?.d)}
}
try{for(const pass of [1,2]){for(const ctrl of controls)await run(ctrl,pass);if(meta.runs.some(s=>!s.passed))break}}
finally{await browser.close()}
assert.equal(meta.runs.filter(r=>r.passed).length,6)
