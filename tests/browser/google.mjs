// npm run build && node --test tests/browser/google.mjs. All requests stay local.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {resolve,sep} from 'node:path'
import {chromium} from 'playwright-core'
import {site} from '../../src/account/googleWeb.ts'
import {conversation,newAnswer} from '../../src/chat/chat.ts'
import {getModel,withModel} from '../../shared/models.ts'

test('F5 e troca de conversa com sessão expirada só abrem o Google após Reconectar',async t=>{
  const root=resolve(process.env.LUME_TEST_DIST||'dist')
  const browser=await chromium.launch({channel:process.env.LUME_CHROMIUM||'chrome'})
  t.after(()=>browser.close())
  const context=await browser.newContext({locale:'pt-BR',serviceWorkers:'block',viewport:{width:1360,height:860}})
  let scripts=0,drive=0
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url())
    if(url.href==='https://accounts.google.com/gsi/client'){
      scripts++
      return route.fulfill({contentType:'text/javascript',body:`
        window.google={accounts:{oauth2:{initTokenClient:options=>({requestAccessToken(){
          sessionStorage.oauth=Number(sessionStorage.oauth||0)+1
          options.error_callback({type:'popup_closed'})
        }})}}}`})
    }
    if(url.hostname==='www.googleapis.com')drive++
    if(url.origin!==new URL(site).origin)return route.abort()
    if(url.href===site+'seed')return route.fulfill({contentType:'text/html',body:'<title>Teste</title>'})
    const path=url.pathname.replace(/^\/lume-ai-studio\//,'/')
    if(path==='/api/keys')return route.fulfill({json:{}})
    if(path.startsWith('/api/'))return route.abort()
    const file=resolve(root,path.slice(1)||'index.html')
    if(!file.startsWith(root+sep) || path.endsWith('/version.json'))return route.abort()
    await route.fulfill({path:file})
  })
  const p=await context.newPage()
  p.setDefaultTimeout(9000)
  const errors=[]
  p.on('pageerror',e=>errors.push(e.message))
  await p.goto(site+'seed')
  const chat=conversation(withModel(getModel()))
  chat.turns.push({prompt:{role:'user',text:'Pergunta'},answer:{...newAnswer(chat.settings.model),text:'Resposta local'}})
  await p.evaluate(async chat=>{
    async function seed(name,version,stores,write){
      const request=indexedDB.open(name,version)
      await new Promise((resolve,reject)=>{
        request.onupgradeneeded=()=>{
          for(const store of stores)request.result.createObjectStore(store,['chats','recent'].includes(store)?{keyPath:'id'}:{})
        }
        request.onerror=()=>reject(request.error)
        request.onsuccess=()=>{
          const tx=request.result.transaction(stores,'readwrite')
          tx.oncomplete=()=>{request.result.close();resolve()}
          tx.onabort=()=>reject(tx.error)
          write(tx)
        }
      })
    }
    const encoder=new TextEncoder()
    const account={id:'42',web:true,email:'fixture@example.org',token:'expired',expires:0,pass:''}
    const secret=await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt'])
    const iv=crypto.getRandomValues(new Uint8Array(12))
    const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode('lume:history-sync')},
      secret,encoder.encode(JSON.stringify(account)))
    await seed('lume-credentials',1,['providers'],tx=>tx.objectStore('providers').put({secret,iv,ciphertext},'history-sync'))
    await seed('lume-local.42',2,['chats','recent','drafts'],tx=>{
      for(const name of ['Primeira','Segunda']){
        const id=crypto.randomUUID()
        tx.objectStore('chats').put({...chat,id,name})
        tx.objectStore('recent').put({id,label:name,updated:chat.updated,version:crypto.randomUUID()})
        sessionStorage.setItem('lume.active.1.42',id)
      }
    })
  },chat)
  await p.goto(site)
  const profile=p.locator('.profile-btn[data-problem=true]')
  await profile.waitFor()
  await p.reload()
  await profile.waitFor()
  for(const name of ['Primeira','Segunda']){
    const button=p.locator('.chat-link button:first-child').filter({hasText:name})
    if(name==='Primeira')await button.click()
    else await button.press('Enter')
    await p.locator('.chat-link [aria-current=true]').filter({hasText:name}).waitFor()
  }
  assert.equal(scripts,0)
  await profile.click()
  await p.locator('dialog.account').getByRole('status').filter({hasText:'Sincronização pausada'}).waitFor()
  const attempts=()=>p.evaluate(()=>Number(sessionStorage.oauth||0))
  assert.equal(await attempts(),0)
  await p.getByRole('button',{name:'Reconectar com Google'}).click()
  await p.getByRole('alert').filter({hasText:'Login cancelado'}).waitFor()
  assert.equal(await attempts(),1)
  assert.equal(scripts,1)
  assert.equal(drive,0)
  assert.deepEqual(errors,[])
})
