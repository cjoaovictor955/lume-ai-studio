// Run against a trusted local production build. Uses isolated, synthetic history.
import assert from 'node:assert/strict'
import {resolve,sep} from 'node:path'
import {chromium} from 'playwright-core'
import {conversation,newAnswer} from '../../src/chat/chat.ts'
import {getModel,withModel} from '../../shared/models.ts'
const base='https://localhost/',root=resolve(process.argv[2]||'dist')
const counts=(process.argv[3]||'12,1200,5000').split(',').map(Number)
const repeats=Number(process.argv[4]||16),warm=4,pad=Number(process.argv[5]||14)
const mobile=process.env.LUME_MOBILE==='1'
if(![...counts,repeats,pad].every(n=>Number.isSafeInteger(n)&&n>0))throw Error("Expected positive counts, samples and paragraph lengths")
const browser=await chromium.launch({channel:'chrome'})
try{
console.log({root,browser:browser.version(),counts,repeats,warm,pad,mobile,report:'p50,p95 ms'})
for(const count of counts){
  const context=await browser.newContext({viewport:mobile?{width:390,height:810}:{width:1360,height:860},hasTouch:mobile,isMobile:mobile,locale:'pt-BR',serviceWorkers:'block',reducedMotion:'reduce'})
  const errors=[]
  await context.route('**/*',async route=>{
   const url=route.request().url()
   if(!url.startsWith(base))return route.abort()
   const path=new URL(url).pathname
   if(path==='/seed')return route.fulfill({contentType:'text/html',body:'<title>Teste</title>'})
   if(path.startsWith('/api/'))return route.abort()
   const file=resolve(root,path.slice(1)||'index.html')
   if(!file.startsWith(root+sep))return route.abort()
   return route.fulfill({path:file})
  })
  const p=await context.newPage()
  p.setDefaultTimeout(12000)
  p.on('pageerror',e=>errors.push(e.message))
  const settings=withModel(getModel('gpt-5.6-sol')),chat=conversation(settings)
  const a=newAnswer(settings.model)
  await p.goto(base+'seed')
  await p.evaluate(async ({chat,a,count,pad})=>{
   const db=await new Promise((resolve,reject)=>{
     const r=indexedDB.open('lume-local',2)
     r.onupgradeneeded=()=>{
       for(const s of ['chats','recent'])r.result.createObjectStore(s,{keyPath:'id'})
       r.result.createObjectStore('drafts')
     }
     r.onsuccess=()=>resolve(r.result)
     r.onerror=()=>reject(r.error)
   })
   const tx=db.transaction(['chats','recent'],'readwrite')
   const done=new Promise((resolve,reject)=>{tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error)})
   for(let idx=0;idx<40;idx++){
     const id='bench'+idx,name='Roteiro '+idx,updated=chat.updated-idx
     const turns=Array.from({length:idx<2?count:1},(_,i)=>({prompt:{role:'user',text:'Prompt '+id+' sobre sincronização. Pergunta '+i},
      answer:{...a,text:'Marcador '+id+'X'+i+' **Análise** de funções. '+'Mantemos históricos organizados no aplicativo. '.repeat(pad)+i}}))
     tx.objectStore('chats').put({...chat,id,name,updated,turns})
     tx.objectStore('recent').put({id,label:name,named:true,opening:turns[0].prompt.text,topicVersion:2,updated,version:crypto.randomUUID(),branch:false,pending:false,draft:false,draftVisible:false})
   }
   sessionStorage.setItem('lume.active.1','bench0')
   await done
   db.close()
  },{chat,a,count,pad})
  await p.goto(base)
  await p.locator('[data-turn-index="'+(count-1)+'"]').filter({hasText:'Marcador bench0X'}).waitFor()
  await p.evaluate(async count=>{
   const selector='[data-turn-index="'+(count-1)+'"]'
   let start=0,stats
   const get=IDBObjectStore.prototype.get
   IDBObjectStore.prototype.get=function(k){
     const req=get.call(this,k)
     if(this.name==='chats' && k===stats?.id){
       const current=stats
       current.getStart=performance.now()-start
       req.addEventListener('success',()=>{if(current===stats)current.getSuccess=performance.now()-start})
       this.transaction.addEventListener('complete',()=>{if(current===stats)current.txComplete=performance.now()-start},{capture:true})
     }
     return req
   }
   window.addEventListener('click',e=>{
     const id=e.target.closest('[data-chat]')?.dataset.chat
     if(!id)return
     start=performance.now()
     stats={id}
     window.done=new Promise(resolve=>{
      const check=()=>{
        if(!document.querySelector(selector)?.textContent.includes('Marcador '+id+'X'))return
        observer.disconnect()
        stats.dom=performance.now()-start
        requestAnimationFrame(()=>{
          stats.frame=performance.now()-start
          requestAnimationFrame(()=>{
            stats.second=performance.now()-start
            const final=document.querySelector(selector)
            const bounds=final?.getBoundingClientRect()
            stats.inView=bounds?.top<innerHeight && bounds.bottom>0 && final.textContent.includes('Marcador '+id+'X')
            resolve(stats)
          })
        })
      }
      const observer=new MutationObserver(check)
      observer.observe(document.body,{subtree:true,childList:true,characterData:true})
     })
   },true)
   await new Promise(r=>setTimeout(r,300))
  },count)
  const raw=[],cdp=await context.newCDPSession(p)
  await cdp.send('Performance.enable')
  const metric=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({name,value})=>[name,value]))
  for(let i=0;i<repeats+warm;i++){
   const id='bench'+(1-i%2)
   if(mobile)await p.locator('.menu-btn').tap()
   const prev=await metric()
   const button=p.locator('[data-chat="'+id+'"] button:first-child')
   if(mobile)await button.tap()
   else await button.click()
   const result=await p.evaluate(()=>Promise.race([window.done,new Promise(r=>setTimeout(()=>r({timeout:true}),5000))]))
   assert.equal(result.id,id,JSON.stringify({result,errors}))
   const next=await metric()
   assert.equal(await button.getAttribute("aria-current"),"true")
   assert(await p.locator(".composer textarea").isEditable())
   for(const k of ['ScriptDuration','LayoutDuration','RecalcStyleDuration','TaskDuration'])result[k]=1000*(next[k]-prev[k])
   if(process.env.LUME_SHOW_RAW)console.log(result)
   if(i>=warm)raw.push(result)
  }
  const summary={count,inView:raw.filter(r=>r.inView).length,reads:raw.filter(r=>r.getSuccess!==undefined).length}
  for(const k of new Set(raw.flatMap(Object.keys))){
   const list=raw.map(v=>v[k]).filter(Number.isFinite).sort((a,b)=>a-b)
   if(list.length)summary[k]=[.5,.95].map(q=>+list[Math.ceil(q*list.length)-1].toFixed(2))
  }
  console.log(JSON.stringify(summary))
  assert.equal(summary.inView,repeats)
  assert.deepEqual(errors,[])
  await context.close()
}
}finally{await browser.close()}
