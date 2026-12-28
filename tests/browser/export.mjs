import assert from 'node:assert/strict'
import test from 'node:test'
import {chromium} from 'playwright-core'

test('Exportação Android envia JSON UTF-8, áudio e código sem corromper bytes',async t=>{
  const browser=await chromium.launch({channel:process.env.LUME_CHROMIUM||'chrome'})
  t.after(()=>browser.close())
  const p=await browser.newPage({userAgent:'Android'})
  await p.evaluate(()=>{
    window.saved=[]
    window.prompt=(name,payload)=>{window.saved.push([name,payload]);return 'ok'}
    window.alert=()=>{window.failed=true}
  })
  await p.addScriptTag({path:'app/download.js'})
  const json=JSON.stringify(['ação 🎵',0.05,-1])
  await p.evaluate(async value=>{
    const send=(name,url)=>{
      const a=document.createElement('a')
      a.download=name
      a.href=url
      document.body.append(a)
      a.click()
      a.remove()
    }
    send('embedding.json','data:application/json;charset=utf-8,'+encodeURIComponent(value))
    send('voz.mp3','data:audio/mpeg;base64,SUQz')
    send('Lume.rs',URL.createObjectURL(new Blob(['fn main() {}'])))
    send('erro.json','data:application/json,%ZZ')
  },json)
  await p.waitForFunction(()=>window.saved.length>=3&&window.failed,null,{timeout:5000})
  const received=await p.evaluate(()=>window.saved)
  assert.deepEqual(received.sort(),[
    ['lume-save','json,'+Buffer.from(json).toString('base64')],
    ['lume-save','mp3,SUQz'],
    ['lume-save','rs,'+Buffer.from('fn main() {}').toString('base64')]
  ])
})
