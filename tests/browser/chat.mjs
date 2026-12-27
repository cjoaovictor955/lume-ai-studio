// npm run build && npm run test:browser. No live account, model or network.
import assert from 'node:assert/strict'
import {after,before,test} from 'node:test'
import {existsSync,readdirSync,readFileSync} from 'node:fs'
import {resolve,sep} from 'node:path'
import {chromium} from 'playwright-core'
import {conversation,newAnswer} from '../../src/chat/chat.ts'
import {getModel,withModel} from '../../shared/models.ts'

const root=resolve(process.env.LUME_TEST_DIST||'dist')
const base='https://localhost/'
const code="~~~ts\n"+Array.from({length:270},(_,i)=>
  'const n'+i+' = '+i+';'+(i===0||i===269?' // TestMarker':'')).join('\n')+'\n~~~\n\n'
let browser
before(async()=>{browser=await chromium.launch({channel:process.env.LUME_CHROMIUM||'chrome'})})
after(async()=>{await browser?.close()})

async function setup(t,mobile=false,unavailable=false){
  const context=await browser.newContext({
    viewport:mobile?{width:390,height:810}:{width:1360,height:860},
    hasTouch:mobile,isMobile:mobile,reducedMotion:'reduce',locale:'pt-BR',serviceWorkers:'block'
  })
  t.after(()=>context.close())
  const errors=[]
  let loads=0
  await context.route('**/*',async route=>{
    const url=route.request().url()
    if(!url.startsWith(base))return route.abort()
    const path=new URL(url).pathname
    if(path==='/seed')return route.fulfill({contentType:'text/html',body:'<title>Teste</title>'})
    if(path==='/api/keys')return route.fulfill({json:{openai:true}})
    if(path.startsWith('/api/'))return route.abort()
    if(path.startsWith('/assets/logic-') && path.endsWith('.wasm')){
      loads++
      if(unavailable)return route.fulfill({status:503,body:'offline'})
    }
    const file=resolve(root,path.slice(1)||'index.html')
    if(!file.startsWith(root+sep))return route.abort()
    await route.fulfill({path:file})
  })
  const p=await context.newPage()
  p.setDefaultTimeout(9000)
  p.on('pageerror',e=>errors.push(e.message))
  t.after(()=>assert.deepEqual(errors,[]))
  const settings=withModel(getModel('gpt-5.6-sol'))
  const chat=conversation(settings)
  chat.name='Açúcar e café'
  chat.turns=Array.from({length:12},(_,i)=>({prompt:{role:'user',text:'Pergunta '+i},
    answer:{...newAnswer(settings.model),text:i===0?code:'Resposta '+i}}))
  await p.goto(base+'seed')
  await p.evaluate(async chat=>{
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
    tx.objectStore('chats').put(chat)
    tx.objectStore('recent').put({id:chat.id,label:chat.name,updated:chat.updated,version:crypto.randomUUID()})
    sessionStorage.setItem('lume.active.1',chat.id)
    await done
    db.close()
  },chat)
  await p.goto(base)
  if(unavailable){
    await p.getByRole('alert').filter({hasText:'WebAssembly'}).waitFor()
    assert.equal(await p.locator('.composer').count(),0)
    unavailable=false
    await p.getByRole('button',{name:'Tentar de novo'}).click()
  }
  const turn=i=>p.locator('[data-turn-index="'+i+'"]')
  await turn(11).waitFor()
  const input=p.locator('.composer textarea')
  const button=(scope,name)=>scope.getByRole('button',{name,exact:true})
  await p.evaluate(()=>{
    const original=window.fetch
    window.fetch=(url,init)=>{
      if(url!=='/api/chat')return original(url,init)
      return Promise.resolve(new Response(new ReadableStream({start(controller){
        const emit=e=>controller.enqueue(new TextEncoder().encode(JSON.stringify(e)+'\n'))
        init.signal.addEventListener('abort',()=>controller.error(init.signal.reason))
        window.finish=tail=>{
          if(tail)emit({type:'text',delta:tail})
          emit({type:'done'})
          controller.close()
          window.finish=undefined
        }
        emit({type:'text',delta:window.reply})
        if(!window.hold)window.finish()
      }})))
    }
  })
  const frames=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
  async function send(i,hold=false,reply='Resposta '+i+'. '+'Detalhes de teste. '.repeat(20)){
    await p.evaluate(v=>{window.reply=v.reply;window.hold=v.hold},{reply,hold})
    await input.fill('Teste '+i)
    await p.locator('.send:not(.stop)').last().click()
    await turn(11+i).locator('.markdown').getByText(reply.slice(0,10),{exact:false}).first().waitFor()
    if(!hold)await p.locator('.send.stop').waitFor({state:'detached'})
    await frames()
  }
  async function finish(tail){
    await p.waitForFunction(()=>!!window.finish)
    await p.evaluate(tail=>window.finish(tail),tail)
    await p.locator('.send.stop').waitFor({state:'detached'})
    await frames()
  }
  const reader=p.locator('dialog.code-reader')
  async function open(i){
    await button(turn(i),'Ampliar código').click()
    await reader.waitFor()
    await p.keyboard.press('Control+f')
    await reader.getByRole('searchbox').fill('TestMarker')
    await reader.locator('[data-line="1"] mark').waitFor()
    await p.keyboard.press('Enter')
    await reader.locator('[data-line="270"] mark').waitFor()
  }
  async function stillReading(){
    assert.equal(await reader.getByRole('searchbox').inputValue(),'TestMarker')
    assert.equal(await reader.locator('[data-line="270"] mark').textContent(),'TestMarker')
    assert(await reader.getByRole('searchbox').evaluate(el=>document.activeElement===el))
  }
  return {p,turn,input,button,send,finish,open,stillReading,loads:()=>loads}
}

test('Falha de inicialização preserva o chat. No celular, Enter insere uma linha e o rascunho volta.',async t=>{
  const {p,input,loads}=await setup(t,true,true)
  assert.equal(loads(),2)
  await input.fill('Linha 1')
  await input.press('Enter')
  await input.pressSequentially('Linha 2')
  assert.equal(await input.inputValue(),'Linha 1\nLinha 2')
  await p.reload()
  assert.equal(await input.inputValue(),'Linha 1\nLinha 2')
  assert.deepEqual(await p.evaluate(()=>[1,2].map(n=>sessionStorage.getItem('lume.draft.reload.'+n))),[null,null])
  await p.reload()
  assert.equal(await input.inputValue(),'Linha 1\nLinha 2')
})

test('A recarga após o aviso de falha local recupera o texto sem reenviar',async t=>{
  const {p,input}=await setup(t,true)
  await p.evaluate(()=>{
    const original=IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction=function(...args){
      const tx=Reflect.apply(original,this,args)
      if(tx.mode==='readwrite' && tx.objectStoreNames.contains('drafts')){
        IDBDatabase.prototype.transaction=original
        queueMicrotask(()=>tx.abort())
      }
      return tx
    }
  })
  await input.fill('Continuar depois da falha')
  await p.getByRole('alert').filter({hasText:'Salvamento local indisponível'}).waitFor()
  for(let i=0;i<2;i++){
    await p.reload()
    assert.equal(await input.inputValue(),'Continuar depois da falha')
    assert.equal(await p.locator('[data-turn-index="12"]').count(),0)
  }
})

test('A recarga após remover um arquivo conserva apenas o outro de mesmo nome',async t=>{
  const {p,input}=await setup(t,true)
  const access=async insert=>p.evaluate(async insert=>{
    const id=sessionStorage.getItem('lume.active.1')
    const db=await new Promise((resolve,reject)=>{
      const request=indexedDB.open('lume-local',2)
      request.onsuccess=()=>resolve(request.result)
      request.onerror=()=>reject(request.error)
    })
    const tx=db.transaction(['recent','drafts'],insert?'readwrite':'readonly')
    const done=new Promise((resolve,reject)=>{ tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error) })
    const drafts=tx.objectStore('drafts')
    const key=[id,'files']
    if(insert){
      const recent=tx.objectStore('recent')
      const row=recent.get(id)
      row.onsuccess=()=>recent.put({...row.result,version:crypto.randomUUID(),draft:true})
      drafts.put({text:'Meu texto',citation:'Minha referência'},id)
      drafts.put(['arquivo removido','arquivo mantido'].map(data=>({name:'nota.txt',mime:'text/plain',data})),key)
    }
    const list=drafts.get(key)
    await done
    db.close()
    return list.result.map(x=>x.data)
  },insert)
  assert.deepEqual(await access(true),['arquivo removido','arquivo mantido'])
  await p.reload()
  assert.equal(await input.inputValue(),'Meu texto')
  const remove=p.getByRole('button',{name:'Remover nota.txt',exact:true})
  assert.equal(await remove.count(),2)
  await p.evaluate(()=>{
    const original=IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction=function(...args){
      const tx=Reflect.apply(original,this,args)
      if(tx.mode==='readwrite' && tx.objectStoreNames.contains('drafts')){
        IDBDatabase.prototype.transaction=original
        queueMicrotask(()=>{
          window.dispatchEvent(new PageTransitionEvent('pagehide'))
          tx.abort()
          window.testInterrupted=true
        })
      }
      return tx
    }
  })
  await remove.first().click()
  await p.waitForFunction(()=>window.testInterrupted)
  assert.deepEqual(await access(false),['arquivo removido','arquivo mantido'])
  await p.reload()
  await remove.first().waitFor()
  assert.equal(await remove.count(),1)
  assert.equal(await input.inputValue(),'Meu texto')
  assert.equal(await p.locator('.draft-citation summary').textContent(),'Minha referência')
  assert.deepEqual(await access(false),['arquivo mantido'])
  await p.reload()
  await remove.first().waitFor()
  assert.equal(await remove.count(),1)
})

test('Os workers distinguem motor indisponível, erro de entrega e dados inválidos',async t=>{
  const {p}=await setup(t)
  const manifest=resolve(root,'assets.json')
  const assets=existsSync(manifest)?JSON.parse(readFileSync(manifest,'utf8')).current:
    readdirSync(resolve(root,'assets')).map(name=>'assets/'+name)
  const url=name=>assets.find(asset=>asset.startsWith('assets/'+name+'-'))
  const workers=['document','history','search'].map(name=>url(name+'.worker'))
  const kernel=assets.find(asset=>asset.startsWith('assets/logic-') && asset.endsWith('.wasm'))
  assert(workers.every(Boolean) && kernel)
  await p.evaluate(async path=>{
    window.kernel=await WebAssembly.compile(await (await fetch(path)).arrayBuffer())
  },kernel)
  await p.context().route('**/'+kernel,route=>route.fulfill({status:503,body:'offline'}))
  await p.context().route('**/receiver-*.js',route=>{
    const index=Number(/receiver-(\d+)\.js/.exec(route.request().url())[1])
    return route.fulfill({contentType:'text/javascript',
      body:"import '/"+workers[index]+"'; self.dispatchEvent(new MessageEvent('messageerror'))"})
  })
  const results=await p.evaluate(async workers=>{
    function job(url,data){
      return new Promise((resolve,reject)=>{
        const task=new Worker(url,{type:'module'})
        const timer=setTimeout(()=>{task.terminate();reject(Error('Sem resposta de '+url))},6000)
        task.onerror=e=>{clearTimeout(timer);task.terminate();reject(Error(e.message))}
        task.onmessage=({data})=>{clearTimeout(timer);task.terminate();resolve(data)}
        if(data)task.postMessage(data)
      })
    }
    const doc={file:new Blob(['a\0b']),query:'texto',wholeOnly:false}
    const history={suffix:'.invalid',data:new ArrayBuffer(3),file:{id:'file',version:'1'}}
    return Promise.all([
      job(workers[0],doc),job(workers[1],history),job(workers[2],{documents:['Café']}),
      ...workers.map((_,i)=>job('receiver-'+i+'.js')),
      job(workers[0],{...doc,logicModule:window.kernel}),
      job(workers[1],{...history,logicModule:window.kernel})
    ])
  },workers)
  const fallback=[{unavailable:true},{unavailable:true},{error:true}]
  assert.deepEqual(results.slice(0,6),[...fallback,...fallback])
  assert.match(results[6].error,/UTF-8/)
  assert.equal(typeof results[7].error,'string')
  assert(!results[7].unavailable && !results[7].result)
})

test('O histórico adia o índice até buscar palavras e o reutiliza ao limpar e digitar',async t=>{
  const {p}=await setup(t)
  let workers=0,downloads=0
  p.on('worker',w=>{if(w.url().includes('/search.worker-'))workers++})
  p.context().on('request',r=>{if(/\/search-[^/]+\.wasm$/.test(r.url()))downloads++})
  await p.keyboard.press('Control+k')
  const query=p.locator('.searchbox input')
  await query.waitFor()
  await query.fill('~~~')
  await p.getByText('Busca local · literal',{exact:true}).waitFor()
  await p.locator('dialog.library .hit').first().waitFor()
  assert.deepEqual([workers,downloads],[0,0])
  await query.fill('acucar')
  await p.getByText('Busca local · Tantivy',{exact:true}).waitFor()
  await query.clear()
  await p.locator('dialog.library .engine').waitFor({state:'hidden'})
  await query.fill('Pergunta 11')
  await p.getByText('Busca local · Tantivy',{exact:true}).waitFor()
  await p.locator('dialog.library .hit').filter({hasText:'Pergunta 11'}).first().waitFor()
  assert.deepEqual([workers,downloads],[1,1])
  await p.locator('dialog.library').getByRole('button',{name:'Fechar',exact:true}).click()
  await p.locator('dialog.library').waitFor({state:'hidden'})
  // Reopen after the conversation changes. Only the program can be reused.
  await p.evaluate(()=>{window.reply='Trecho exclusivo da resposta';window.hold=false})
  await p.locator('.composer textarea').fill('Aquarela inédita')
  await p.locator('.send:not(.stop)').last().click()
  await p.locator('[data-turn-index="12"] .markdown').getByText('Trecho exclusivo da resposta').waitFor()
  await p.keyboard.press('Control+k')
  await query.fill('aquarela')
  await p.getByText('Busca local · Tantivy',{exact:true}).waitFor()
  await p.locator('dialog.library .hit').filter({hasText:'Aquarela inédita'}).waitFor()
  assert.deepEqual([workers,downloads],[2,1])
})

test('A busca literal continua disponível se o download do índice falhar',async t=>{
  const {p}=await setup(t)
  await p.context().route('**/search-*.wasm',route=>route.fulfill({status:503,body:'offline'}))
  await p.keyboard.press('Control+k')
  await p.locator('.searchbox input').fill('acucar')
  await p.getByText('Busca local básica · índice indisponível',{exact:true}).waitFor()
  const hit=p.locator('dialog.library .hit').first()
  await hit.waitFor()
  assert.equal(await hit.evaluate(el=>el.lastChild.textContent),'Açúcar e café')
  await hit.click()
  await p.locator('dialog.library').waitFor({state:'hidden'})
  await p.locator('[data-turn-index="0"]').waitFor({state:'visible'})
})

async function holdSearchResults(p){
  await p.evaluate(()=>{
    window.held=[]
    window.Worker=class extends Worker {
      constructor(url,options){
        super(url,options)
        if(String(url).includes('search.worker-'))this.addEventListener('message',event=>{
          if(!event.isTrusted || !event.data?.ids)return
          event.stopImmediatePropagation()
          window.held.push(()=>this.dispatchEvent(new MessageEvent('message',{data:event.data})))
        })
      }
    }
  })
  await p.keyboard.press('Control+k')
}

test('Não anuncia busca vazia antes de concluir uma consulta por palavras',async t=>{
  const {p}=await setup(t)
  await holdSearchResults(p)
  const query=p.locator('.searchbox input')
  await query.fill('acucar-cafe')
  await p.waitForFunction(()=>window.held.length===1)
  const empty=p.getByText('Nenhuma conversa encontrada.',{exact:true})
  assert.equal(await empty.count(),0)
  await p.evaluate(()=>window.held[0]())
  await p.locator('dialog.library .hit').filter({hasText:'Açúcar e café'}).waitFor()
  await query.fill('zzyyinexistente')
  await p.waitForFunction(()=>window.held.length===2)
  assert.equal(await empty.count(),0)
  await p.evaluate(()=>window.held[1]())
  await empty.waitFor()
})

test('Se o índice parar de responder, volta à busca literal e ignora entregas atrasadas',async t=>{
  const {p}=await setup(t)
  await p.clock.install()
  await holdSearchResults(p)
  const query=p.locator('.searchbox input')
  await query.fill('acucar')
  await p.waitForFunction(()=>window.held.length===1)
  await p.evaluate(()=>window.held[0]())
  await p.getByText('Busca local · Tantivy',{exact:true}).waitFor()
  await query.fill('Pergunta 11')
  await p.waitForFunction(()=>window.held.length===2)
  await p.clock.fastForward(31000)
  const fallback=p.getByText('Busca local básica · índice indisponível',{exact:true})
  await fallback.waitFor({timeout:2000})
  await p.evaluate(()=>window.held[1]())
  await query.fill('Pergunta 10')
  await p.locator('dialog.library .hit').filter({hasText:'Pergunta 10'}).waitFor()
  assert.ok(await fallback.isVisible())
})

test('A prévia continua visível até a ordenação e uma resposta antiga não substitui a busca atual',async t=>{
  const {p}=await setup(t)
  await holdSearchResults(p)
  const query=p.locator('.searchbox input')
  const hit=p.locator('dialog.library .hit')
  await query.fill('acucar')
  await p.waitForFunction(()=>window.held.length===1)
  const frame=()=>p.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))))
  await frame()
  assert.deepEqual(await hit.evaluateAll(rows=>rows.map(row=>row.lastChild.textContent)),['Açúcar e café'])
  await query.fill('Pergunta 11')
  await p.waitForFunction(()=>window.held.length===2)
  await p.evaluate(()=>window.held[1]())
  await p.getByText('Busca local · Tantivy',{exact:true}).waitFor()
  await p.evaluate(()=>window.held[0]())
  await frame()
  assert.deepEqual(await hit.evaluateAll(rows=>rows.map(row=>row.lastChild.textContent)),['Pergunta 11'])
})

test('Tantivy encontra o título com acentos sem baixar o núcleo novamente',async t=>{
  const {p,loads}=await setup(t)
  await p.keyboard.press('Control+k')
  await p.locator('.searchbox input').fill('acucar')
  await p.getByText('Busca local · Tantivy',{exact:true}).waitFor()
  const hit=p.locator('dialog.library .hit')
  await hit.waitFor()
  assert.equal(await hit.locator('small').textContent(),'Você · Açúcar e café · 1')
  assert.equal(await hit.evaluate(el=>el.lastChild.textContent),'Açúcar e café')
  assert.equal(loads(),1)
})

test('O leitor não fecha se uma definição GFM tardia reunir os fragmentos',async t=>{
  const {send,open,finish,stillReading}=await setup(t)
  await send(1,true,'Parágrafo longo. '.repeat(135)+'\n\n'+code)
  await open(12)
  await finish('[legenda]: https://localhost/\n')
  await stillReading()
})

test('Regenerar mantém o prefixo visível e a busca aberta no código',async t=>{
  const {send,open,turn,button,p,finish,stillReading}=await setup(t)
  await send(1)
  await p.evaluate(()=>{window.hold=true})
  await button(turn(12),'Gerar novamente em nova versão').click()
  await p.waitForFunction(()=>!!window.finish)
  await open(0)
  await finish()
  await stillReading()
})

for(const target of ['leitor','seleção','teclado'])test('No 25º turno o chat preserva '+target,async t=>{
  const {send,open,turn,finish,stillReading,button,p}=await setup(t)
  for(let i=1;i<=12;i++)await send(i)
  await send(13,true)
  if(target==='leitor'){
    await open(0)
    await finish()
    return stillReading()
  }
  const row=turn(12)
  const copy=button(row,'Copiar pergunta')
  if(target==='teclado')await copy.focus()
  const selected=await row.evaluate((el,select)=>{
    el.scrollIntoView({block:'center'})
    if(select)getSelection().selectAllChildren(el.querySelector('.markdown p'))
    return getSelection().toString()
  },target==='seleção')
  await finish()
  if(target==='teclado')assert(await copy.evaluate(el=>document.activeElement===el))
  else {
    assert(selected.length>60)
    assert.equal(await p.evaluate(()=>getSelection().toString()),selected)
  }
})
