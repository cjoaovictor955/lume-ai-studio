import assert from 'node:assert/strict'
import {test} from 'node:test'
import {resolve,sep} from 'node:path'
import {chromium} from 'playwright-core'
import {version} from '../../src/platform/updates.ts'

const next=(Number(version.split('.')[0])+1)+'.0.0'
for(const win of [true,false])test('Atualização · '+(win?'Windows revisa e reinicia':'Android baixa e autoriza'),async t=>{
  const root=resolve(process.env.LUME_TEST_DIST||'dist')
  const browser=await chromium.launch({channel:process.env.LUME_CHROMIUM||'chrome'})
  t.after(()=>browser.close())
  const page=await browser.newPage({locale:'pt-BR',serviceWorkers:'block',
    viewport:win?{width:1180,height:740}:{width:320,height:720},hasTouch:!win,isMobile:!win})
  page.setDefaultTimeout(6000)
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  const name=win?'Lume.exe':'Lume.apk'
  const tag='v'+next
  const repo='cjoaovictor955/lume-ai-studio'
  const asset={name,size:4724,digest:'sha256:'+'a'.repeat(64),
    browser_download_url:'https://github.com/'+repo+'/releases/download/'+tag+'/'+name}
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.href==='https://api.github.com/repos/'+repo+'/releases/latest')
      return route.fulfill({json:{draft:false,prerelease:false,tag_name:tag,assets:[asset]}})
    if(url.origin!=='https://lume.invalid')return route.abort()
    const path=resolve(root,url.pathname.slice(1)||'index.html')
    if(!path.startsWith(root+sep)||url.pathname.startsWith('/api/'))return route.abort()
    return route.fulfill({path})
  })
  await page.addInitScript(win=>{
    window.calls=[]
    if(win){
      const listeners=new Set()
      let id=''
      window.chrome.webview={
        addEventListener:(_,fn)=>listeners.add(fn),removeEventListener:(_,fn)=>listeners.delete(fn),
        postMessage:msg=>{
          if(!msg.startsWith('upgrade:'))return
          id=msg.slice(0,45)
          window.calls.push(msg.slice(45))
        }
      }
      window.reply=(state,stale)=>listeners.forEach(fn=>fn({data:(stale?'upgrade:old:':id)+state}))
    }else{
      window.prompt=(name,data)=>{
        if(name==='lume-update-exit'){window.gate=data;return 'ok'}
        if(name!=='lume-update')return null
        window.calls.push(data)
        return 'ok'
      }
      window.reply=detail=>window.dispatchEvent(new CustomEvent('lume-update',{detail}))
    }
  },win)
  await page.goto('https://lume.invalid/index.html')
  const bar=page.locator('.release-bar'),action=bar.locator('.release-action')
  const calls=()=>page.evaluate(()=>window.calls)
  const reply=state=>page.evaluate(state=>window.reply(state),state)
  const expected=next+':'+'a'.repeat(64)
  await page.waitForFunction(()=>window.calls.length===1)
  if(win){
    assert.equal(await bar.count(),0)
    await page.evaluate(()=>window.dispatchEvent(new Event('lume-check')))
    await page.evaluate(()=>window.reply('ready',true))
  }
  await bar.waitFor()
  assert.deepEqual(await calls(),['prepare:'+expected])
  await reply('progress:41')
  await bar.getByText(/41%/).waitFor()
  assert(await action.isDisabled())
  if(!win){
    await reply('automatic')
    await page.waitForFunction(()=>window.gate==='allow')
    assert.equal(await bar.count(),0)
  }
  await reply('ready')
  if(!win)await page.waitForFunction(()=>window.gate==='defer')
  await bar.getByText(win?'Reiniciar e atualizar':'Instalar',{exact:true}).waitFor()
  assert(await bar.evaluate(e=>e.scrollWidth===e.clientWidth))
  await action.click()
  assert.deepEqual(await calls(),['prepare:'+expected,'install:'+expected])
  await reply(win?'failed':'denied')
  await bar.getByText(win?'Tentar de novo':'Autorizar').waitFor()
  assert.equal(await bar.locator('a').count(),0)
  await bar.locator('.release-dismiss').click()
  await page.reload()
  await page.locator('.composer').waitFor()
  assert.equal(await bar.count(),0)
  await page.evaluate(()=>window.dispatchEvent(new Event('lume-check')))
  await bar.waitFor()
  assert.deepEqual(errors,[])
})
