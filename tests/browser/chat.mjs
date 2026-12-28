// npm run build && npm run test:browser. No live account, model or network.
import assert from 'node:assert/strict'
import {after,before,test} from 'node:test'
import {existsSync,readdirSync,readFileSync} from 'node:fs'
import {resolve,sep} from 'node:path'
import {chromium} from 'playwright-core'
import {conversation,newAnswer} from '../../src/chat/chat.ts'
import {catalogModel,getModel,withModel} from '../../shared/models.ts'

const root=resolve(process.env.LUME_TEST_DIST||'dist')
const base='https://localhost/'
const code="~~~ts\n"+Array.from({length:270},(_,i)=>
  'const n'+i+' = '+i+';'+(i===0||i===269?' // TestMarker':'')).join('\n')+'\n~~~\n\n'
let browser
before(async()=>{browser=await chromium.launch({channel:process.env.LUME_CHROMIUM||'chrome'})})
after(async()=>{await browser?.close()})

async function setup(t,mobile=false,unavailable=false,extraChats=0,initialAnswer,alternative,userAgent){
  const context=await browser.newContext({
    viewport:mobile?{width:390,height:810}:{width:1360,height:860},
    hasTouch:mobile,isMobile:mobile,userAgent,reducedMotion:'reduce',locale:'pt-BR',serviceWorkers:'block'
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
  if(initialAnswer)chat.turns[11].answer.text=initialAnswer
  await p.goto(base+'seed')
  await p.evaluate(async ({chat,extraChats,alternative})=>{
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
    if(alternative){
      const parent=chat.id,id='other-answer',created=chat.updated+1
      const child=structuredClone(chat)
      child.turns[11].answer.text=alternative
      const branch={parent,thread:parent,root:parent,at:11,change:'answer',kind:'Nova resposta',created}
      tx.objectStore('chats').put({...child,id,branch,updated:created})
      tx.objectStore('recent').put({id,label:chat.name,parent,thread:parent,branch:true,automatic:true,
        link:{parent,at:11,index:11,side:'answer',created},updated:created,version:crypto.randomUUID()})
    }
    for(let i=1;i<=extraChats;i++){
      const id='sidebar-'+i,name='Conversa '+i,updated=chat.updated-i
      tx.objectStore('chats').put({...chat,id,name,updated,turns:[chat.turns[1]]})
      tx.objectStore('recent').put({id,label:name,opening:'Pergunta 1',topicVersion:2,updated,
        version:crypto.randomUUID(),branch:false,pending:false,draft:false})
    }
    sessionStorage.setItem('lume.active.1',chat.id)
    await done
    db.close()
  },{chat,extraChats,alternative})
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
        window.appendReply=delta=>emit({type:'text',delta})
        window.finish=tail=>{
          if(tail)emit({type:'text',delta:tail})
          emit({type:'done'})
          controller.close()
          window.finish=undefined
          window.appendReply=undefined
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
  return {p,turn,input,button,frames,send,finish,open,stillReading,loads:()=>loads}
}

test('Amostragem do chat acompanha o modelo e o raciocínio sem reaproveitar ajustes incompatíveis', async t=>{
  const {p,button}=await setup(t)
  const dialog=p.locator('dialog.settings')
  const input=name=>dialog.getByRole('spinbutton',{name,exact:true})
  const choose=async id=>{
    await dialog.locator('button.brand-option').click()
    await p.getByRole('searchbox',{name:'Buscar modelo'}).fill(id)
    await p.locator('.model-entry button[data-hint="'+id+'"]').click()
    await dialog.waitFor()
  }
  await button(p,'Configurações').click()
  await dialog.getByText(/Temperatura e Top-P indisponíveis/).waitFor()
  await choose('openrouter/free')
  for(const [label,value] of [['Temperatura','0'],['Top-P','0.5'],['Penalidade de repetição','1.12']]){
    const field=input(label)
    await field.fill(value)
    assert.equal(await field.inputValue(),value)
    assert.equal(await field.evaluate(el=>el.checkValidity()),true)
  }
  await choose('llama-3.1-8b-instant')
  assert.equal(await input('Penalidade de repetição').count(),0)
  assert.equal(await input('Top-P').inputValue(),'0.5')
  await choose('deepseek-flash')
  assert.equal(await input('Temperatura').count(),0)
  await dialog.getByRole('slider',{name:'Raciocínio'}).press('ArrowRight')
  await input('Temperatura').waitFor()
  assert.equal(await input('Top-P').count(),0)
  await dialog.getByText(/fixa Top-P em 1/).waitFor()
  await choose('deepseek-v4-pro')
  assert.equal(await input('Top-P').inputValue(),'')
})

test('Cache de prompt no laboratório segue cada modelo da comparação',async t=>{
  const {p,button}=await setup(t)
  await button(p,'Modo Teste').click()
  const dialog=p.locator('dialog.lab')
  await dialog.getByRole('combobox',{name:'Comparar com'}).selectOption('gpt-5.4')
  const modes=dialog.getByRole('combobox',{name:'Cache de prompt'})
  await modes.first().selectOption({label:'Explícito · 30 min'})
  await modes.last().selectOption({label:'Até 24 h'})
  await p.evaluate(()=>{
    window.policies=[]
    window.reply='Teste'
    const send=window.fetch
    window.fetch=(url,init)=>{
      if(url==='/api/chat'){
        const {model,promptCache}=JSON.parse(init.body)
        window.policies.push({model,promptCache})
      }
      return send(url,init)
    }
  })
  await button(dialog,'Executar teste').click()
  await p.waitForFunction(()=>window.policies.length===2)
  assert.deepEqual(await p.evaluate(()=>window.policies),[
    {model:'gpt-5.6-sol',promptCache:{provider:'openai',mode:'explicit',ttl:'30m'}},
    {model:'gpt-5.4',promptCache:{provider:'openai',retention:'24h'}},
  ])
})

test('Cache de prompt explícito chega ao envio, sobrevive ao F5 e permite voltar ao padrão', async t=>{
  const {p,button,send,finish,turn}=await setup(t)
  const dialog=p.locator('dialog.settings')
  const mode=dialog.getByRole('combobox',{name:'Cache de prompt'})
  const key=dialog.getByRole('textbox',{name:/Chave de cache opcional/})
  const apply=()=>button(dialog,'Aplicar').click()
  const open=()=>button(p,'Configurações').click()
  await open()
  await mode.selectOption({label:'Explícito · 12 h'})
  await key.fill('grupo_1')
  await apply()
  await p.evaluate(()=>{
    const send=window.fetch
    window.fetch=(url,init)=>{
      if(url==='/api/chat') window.lastPolicy=JSON.parse(init.body).promptCache
      return send(url,init)
    }
  })
  await send(1,true)
  assert.deepEqual(await p.evaluate(()=>window.lastPolicy),{provider:'openai',mode:'explicit',ttl:'12h',key:'grupo_1'})
  await finish(' fim')
  await p.reload()
  await turn(12).waitFor()
  await open()
  assert.equal(await key.inputValue(),'grupo_1')
  assert.equal(await mode.locator('option:checked').textContent(),'Explícito · 12 h')
  await key.fill('')
  await mode.selectOption({label:'Padrão do provedor'})
  await apply()
  await open()
  assert.equal(await key.inputValue(),'')
  assert.equal(await mode.locator('option:checked').textContent(),'Padrão do provedor')
})

for(const [platform,ext,mobile] of [['Android 15','apk',true],['Windows NT 10.0','exe',false],['iPhone',null,true]]){
  test('Baixar Lume na lateral · '+platform,async t=>{
    const {p,button}=await setup(t,mobile,false,0,undefined,undefined,'Mozilla/5.0 ('+platform+')')
    if(mobile)await p.locator('.menu-btn').tap()
    const entry=p.locator('.rail .get-lume')
    await entry.getByText('Baixar Lume',{exact:true}).waitFor()
    const url='https://github.com/cjoaovictor955/lume-ai-studio/releases/latest/download/Lume.'
    if(ext){
      assert.equal(await entry.getAttribute('href'),url+ext)
      assert.equal(await entry.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true)
      await p.route(url+ext,r=>r.fulfill({headers:{'Content-Disposition':'attachment; filename=Lume.'+ext},body:'test'}))
      const [file]=await Promise.all([p.waitForEvent('download'),entry.click()])
      assert.equal(file.suggestedFilename(),'Lume.'+ext)
      await button(p,'Outros instaladores').click()
    }else await entry.click()
    const links=p.locator('dialog.downloads a')
    await links.first().waitFor()
    assert.deepEqual(await links.evaluateAll(nodes=>nodes.map(n=>n.href)),[url+'apk',url+'exe'])
  })
}

test('JSON do Drive abre uma cópia isolada e mantém a conversa e o rascunho após F5',async t=>{
  const {p,input,turn,button,frames}=await setup(t)
  await input.fill('Rascunho original')
  await frames()
  await p.locator('.profile-btn').click()
  const account=p.locator('dialog.account')
  const file=account.locator('input[accept=".json,application/json"]')
  const select=text=>file.setInputFiles({name:'copia.json',mimeType:'application/json',buffer:Buffer.from(text)})
  await select('{')
  await account.getByRole('alert').filter({hasText:/JSON/}).waitFor()
  const originalId=await p.evaluate(()=>sessionStorage.getItem('lume.active.1'))
  const json=JSON.stringify({version:1,title:'Arquivo importado',id:originalId,settings:{system:'privado'},
    messages:[{role:'user',content:'Pergunta da cópia'},{role:'assistant',content:'Resposta preservada'}]})
  await select(json)
  await button(p,'Cancelar').click()
  await select(json)
  await button(p,'Abrir').click()
  await turn(0).getByText('Resposta preservada',{exact:true}).waitFor()
  await p.reload()
  await turn(0).getByText('Resposta preservada',{exact:true}).waitFor()
  await turn(0).getByText('Texto importado',{exact:true}).waitFor()
  assert.notEqual(await p.evaluate(()=>sessionStorage.getItem('lume.active.1')),originalId)
  await p.locator('.chat-link [aria-current=true]').filter({hasText:'Cópia · Arquivo importado'}).waitFor()
  await p.locator('.chat-link button:first-child').filter({hasText:'Açúcar e café'}).click()
  await turn(11).waitFor()
  assert.equal(await input.inputValue(),'Rascunho original')
})

test('Ações recolhidas só montam os botões ativos e devolvem o foco ao fechar',async t=>{
  const {p,turn,button}=await setup(t)
  const footer=turn(11).locator('.answer-foot')
  const toggle=footer.locator('.action-toggle')
  const quote=button(footer,'Citar resposta')
  assert.equal(await p.locator('.answer-foot [aria-label="Citar resposta"]').count(),0)
  await toggle.press('Enter')
  await p.keyboard.press('Tab')
  assert(await quote.evaluate(el=>el===document.activeElement))
  await button(footer,'Fixar no contexto').click()
  await button(footer,'Favoritar resposta').click()
  await p.keyboard.press('Escape')
  assert(await toggle.evaluate(el=>el===document.activeElement && el.getAttribute('aria-expanded')==='false'))
  assert.equal(await quote.count(),0)
  assert(await button(footer,'Desafixar do contexto').isVisible())
  assert(await button(footer,'Desfavoritar resposta').isVisible())
  await button(p,'Personalizar').click()
  await p.getByText('Elementos e movimento',{exact:true}).click()
  await p.getByRole('switch',{name:'Ações sempre visíveis'}).click()
  await button(p,'Salvar visual').click()
  await quote.waitFor()
  assert.equal(await toggle.count(),0)
  assert(await button(footer,'Ramificar daqui').isVisible())
})

test('Tabela em andamento mantém o foco e o conteúdo ao completar células e receber uma referência',async t=>{
  const {p,input,turn,finish,frames}=await setup(t)
  const header='| Etapa | Descrição | Valor |\n| --- | --- | ---: |'
  const rows=Array.from({length:55},(_,i)=>'\n| Item '+i+' | **Análise** 🐈 | '+i+' |').join('')
  await p.evaluate(reply=>{window.hold=true;window.reply=reply},header+rows)
  await input.fill('Gerar tabela')
  await p.locator('.send:not(.stop)').last().click()
  const text=turn(12).locator('.markdown')
  const table=text.locator('.table-scroll')
  await table.locator('tbody tr').nth(54).waitFor()
  await table.focus()
  const last=table.locator('tbody tr').last()
  const append=async (chunk,expected,scope=last)=>{
    await p.evaluate(s=>window.appendReply(s),chunk)
    await scope.getByText(expected,{exact:true}).waitFor()
    await frames()
    assert(await table.evaluate(node=>node===document.activeElement))
    assert.equal(await table.locator('tbody tr').count(),56)
    assert.equal(await table.locator('tbody tr:first-child strong').textContent(),'Análise')
  }
  await append('\n| Etapa final','Etapa final')
  await append(' | Preço | 1','1')
  await append('25 |','125')
  await append('\n\nNota com [fonte][manual].','Nota com [fonte][manual].',text)
  await finish('\n\n[manual]: https://example.org/buscar?q=lume&lang=pt')
  assert.equal(await text.locator('a').getAttribute('href'),'https://example.org/buscar?q=lume&lang=pt')
  assert.equal(await last.locator('td').last().textContent(),'125')
  const html=await text.innerHTML()
  await p.reload()
  await text.locator('a').waitFor()
  assert.equal(await text.innerHTML(),html)
})

for(const table of [false,true])test('O link mantém o foco durante a formatação '+(table?'na tabela':'no parágrafo'),async t=>{
  const {p,send,turn,finish}=await setup(t)
  const link='[Ajuda](https://example.org/doc?q=lume&lang=pt)'
  const first='Resposta 1 com orientações.\n\n'
  if(table){
    await p.evaluate(reply=>{window.reply=reply;window.hold=true},
      '| Item | Guia |\n| --- | --- |\n| Ajuda | '+link+' |')
    await p.locator('.composer textarea').fill('Criar tabela')
    await p.locator('.send:not(.stop)').last().click()
  }else await send(1,true,first+link)
  const text=turn(12).locator('.markdown')
  const anchor=text.getByRole('link',{name:'Ajuda'})
  await anchor.focus()
  for(const [piece,expected] of [[table?'\n| Nota | **Começo':' **Começo','**Começo'],[' novo**','Começo novo']]){
    await p.evaluate(s=>window.appendReply(s),piece)
    await text.getByText(expected,{exact:false}).last().waitFor()
    assert(await anchor.evaluate(el=>el===document.activeElement))
  }
  await finish(table?' |':'.')
  assert(await anchor.evaluate(el=>el===document.activeElement))
})

test('O editor preserva a largura e o cursor em texto longo e encolhe ao apagar',async t=>{
  const {input,frames}=await setup(t)
  const text='rascunho longo '.repeat(200)
  const compact=await input.evaluate(el=>el.clientHeight)
  await input.fill(text)
  await frames()
  assert(await input.evaluate(el=>el.hasAttribute('data-expanded') && el.scrollHeight>el.clientHeight))
  await input.evaluate(el=>{
    let count=0
    const observer=new MutationObserver(entries=>count+=entries.length)
    observer.observe(el,{attributes:true,attributeFilter:['data-expanded','style']})
    window.finishResizeProbe=()=>{observer.disconnect();return count}
  })
  await input.pressSequentially('teste')
  await frames()
  assert.equal(await input.inputValue(),text+'teste')
  const state=await input.evaluate(el=>({
    changes:window.finishResizeProbe(),
    atEnd:el.selectionEnd===el.value.length,
    visible:el.scrollHeight-el.scrollTop-el.clientHeight<parseFloat(getComputedStyle(el).lineHeight)/2
  }))
  assert.deepEqual(state,{changes:0,atEnd:true,visible:true})
  await input.fill('curto')
  await frames()
  assert.equal(await input.evaluate(el=>el.clientHeight),compact)
  assert.equal(await input.getAttribute('data-expanded'),null)
})

for(const mobile of [false,true])test('Trechos distantes da resposta longa preservam foco e seleção no '+(mobile?'celular':'PC'),async t=>{
  const text=Array.from({length:300},(_,i)=>
    '## Parte '+i+'\n\n> **Objetivo** do projeto.\n\n- Primeira etapa\n- Segunda etapa\n\nVeja [fonte '+i+'](https://example.org/docs).'
  ).join('\n\n')
  const {turn,frames}=await setup(t,mobile,false,0,text,text+'\n\n'+text)
  const answer=turn(11).locator('.markdown')
  await frames()
  const pages=answer.locator('.reply-page')
  assert(await pages.count()>4)
  assert.equal(await answer.locator('a').count(),300)
  assert.equal(await answer.locator('h2').last().textContent(),'Parte 299')
  const distance=()=>answer.evaluate(el=>{
    const log=el.closest('.log')
    return log.scrollHeight-log.scrollTop-log.clientHeight
  })
  assert(await distance()<=2,'histórico aberto no fim da resposta')
  const arrows=turn(11).locator('.answer-foot .version-arrows')
  for(const next of [true,false]){
    await arrows.locator('button').nth(next?1:0).click()
    await answer.locator('a').nth(300).waitFor({state:next?'attached':'detached'})
    await frames()
    assert.equal(await answer.locator('a').count(),next?600:300)
    assert(await arrows.evaluate(el=>el===document.activeElement))
    assert(await distance()<=2,'setas visíveis depois da troca de versão')
  }
  const page=pages.nth(2)
  assert.equal(await page.evaluate(el=>getComputedStyle(el).contentVisibility),'auto')
  const link=page.locator('a').last()
  assert(await link.evaluate(el=>!el.checkVisibility({contentVisibilityAuto:true})))
  await link.focus()
  await frames()
  assert(await link.evaluate(el=>el===document.activeElement && el.checkVisibility({contentVisibilityAuto:true})))
  const selection=await page.evaluate(el=>{
    const range=document.createRange()
    range.setStartBefore(el.querySelector('a'))
    range.setEndAfter(el.nextElementSibling.querySelector('a'))
    const selection=getSelection()
    selection.removeAllRanges()
    selection.addRange(range)
    return selection.toString()
  })
  assert(selection.includes('Primeira etapa') && selection.includes('Segunda etapa'))
})

test('O fim da resposta não segue a geração quando o leitor voltou ao texto anterior',async t=>{
  const {p,send,turn,finish,frames}=await setup(t)
  await send(1,true,'Texto inicial. '.repeat(700))
  const log=p.locator('.log')
  await log.evaluate(el=>{el.scrollTop=250})
  await frames()
  const top=()=>log.evaluate(el=>el.scrollTop)
  const before=await top()
  assert(before>0)
  await p.evaluate(()=>window.appendReply('\n\n'+('Mais texto. '.repeat(800))+'fim parcial'))
  await turn(12).locator('.markdown').getByText('fim parcial',{exact:false}).waitFor({state:'attached'})
  await frames()
  assert.equal(await top(),before)
  await finish('\n\nConclusão.')
  assert.equal(await top(),before)
})

test('Uma resposta gigante antes do último turno não desloca a conversa na recarga',async t=>{
  const text=('## Etapa\n\n> '+'Dados do teste. '.repeat(140).trim()+'\n\n').repeat(40).trim()
  const {p,turn,send,frames}=await setup(t,false,false,0,text)
  await send(1)
  await p.reload()
  await turn(12).locator('.markdown').waitFor()
  await frames()
  assert.equal(await turn(11).locator('blockquote').count(),40)
  const gap=await p.locator('.log').evaluate(el=>el.scrollHeight-el.scrollTop-el.clientHeight)
  assert(gap<=2,'distância ao fim após recarregar = '+gap)
})

test('A lateral sinaliza rascunho só fora da conversa, inclusive após F5, até apagar ou enviar',async t=>{
  const {p,input,turn}=await setup(t,false,false,1)
  const original=p.locator('.chat-link button:first-child').filter({hasText:'Açúcar e café'})
  const other=p.locator('[data-chat="sidebar-1"] button:first-child')
  const marker=original.locator('[aria-label="Rascunho"]')
  await input.fill('  \n\u200b ')
  await other.click()
  await turn(11).waitFor({state:'detached'})
  assert.equal(await marker.count(),0)
  await p.reload()
  await original.waitFor()
  assert.equal(await marker.count(),0)
  await original.click()
  await turn(11).waitFor()
  assert.equal(await input.inputValue(),'  \n\u200b ')
  await input.fill('Lembrete privado')
  assert.equal(await marker.count(),0)
  await other.click()
  await other.locator('..').locator('[aria-current=true]').waitFor()
  assert.equal(await marker.count(),1)
  assert.doesNotMatch(await original.getAttribute('data-hint'),/Lembrete privado/)
  await p.reload()
  await marker.waitFor()
  await original.click()
  await turn(11).waitFor()
  assert.equal(await marker.count(),0)
  assert.equal(await input.inputValue(),'Lembrete privado')
  await input.fill('')
  await other.click()
  await turn(11).waitFor({state:'detached'})
  assert.equal(await marker.count(),0)
  await original.click()
  await turn(11).waitFor()
  await input.fill('Segundo texto')
  await other.click()
  await marker.waitFor()
  await original.click()
  await turn(11).waitFor()
  // Reload discarded setup's in-page fake provider. Reply to this exact draft.
  await p.route(base+'api/chat',route=>route.fulfill({
    contentType:'application/x-ndjson',body:'{"type":"text","delta":"Recebido"}\n{"type":"done"}\n'
  }))
  await p.locator('.send:not(.stop)').last().click()
  await turn(12).getByText('Recebido',{exact:true}).waitFor()
  await p.locator('.send.stop').waitFor({state:'detached'})
  await other.click()
  await turn(12).waitFor({state:'detached'})
  assert.equal(await marker.count(),0)
})

test('A sugestão de título não renomeia até confirmar e persiste nas opções após F5',async t=>{
  const {p,turn,button}=await setup(t)
  const panel=p.locator('dialog.chat-options')
  const name=panel.locator('input[name=name]')
  await button(p,'Opções de Açúcar e café').click()
  await panel.locator('.title-suggestion').click()
  assert.equal(await name.inputValue(),'Pergunta 0')
  await p.keyboard.press('Escape')
  await panel.waitFor({state:'hidden'})
  await button(p,'Opções de Açúcar e café').click()
  await name.waitFor()
  assert.equal(await name.inputValue(),'Açúcar e café')
  await name.fill('Lembretes e receitas')
  await button(panel,'Renomear').click()
  await button(p,'Opções de Lembretes e receitas').waitFor()
  await p.reload()
  await turn(11).waitFor()
  await button(p,'Opções de Lembretes e receitas').click()
  await name.waitFor()
  assert.equal(await name.inputValue(),'Lembretes e receitas')
})

test('Abrir a lateral no celular e tocar no chat atual mantém o lugar da leitura',async t=>{
  const {p}=await setup(t,true)
  await p.setViewportSize({width:320,height:740})
  const log=p.locator('.log')
  await log.evaluate(el=>{el.scrollTop=120})
  await p.locator('.menu-btn').tap()
  await p.locator('.rail-toggle:focus').waitFor()
  await p.waitForTimeout(180)
  assert.equal(await p.locator('.lume-hint').count(),0)
  const current=p.locator('.chat-link [aria-current=true]')
  await current.tap()
  await p.locator('.app[data-drawer=false]').waitFor()
  assert.equal(await log.evaluate(el=>el.scrollTop),120)
})

test('Filtros da lateral e cancelamento de exclusão mantêm o chat e o rascunho',async t=>{
  const {p,input,button,turn}=await setup(t,false,false,2)
  const filter=p.getByLabel('Filtrar conversas',{exact:true})
  await input.fill('Uma anotação privada')
  await p.locator('.saved-draft').filter({hasText:'salvo'}).waitFor()
  await p.locator('[data-chat="sidebar-1"] button:first-child').click()
  await turn(11).waitFor({state:'hidden'})
  await filter.selectOption('drafts')
  const links=p.locator('.chat-link')
  assert.equal(await links.count(),1)
  await button(p,'Opções de Açúcar e café').click()
  await button(p,'Excluir conversa').click()
  await p.locator('.lume-question').waitFor()
  assert.equal(await p.locator('.lume-question :focus').textContent(),'Cancelar')
  await p.keyboard.press('Enter')
  await button(p,'Favoritar conversa').click()
  await filter.selectOption('starred')
  await links.first().waitFor()
  assert.equal(await links.count(),1)
  await links.first().locator('button').first().click()
  await turn(11).waitFor()
  assert.equal(await input.inputValue(),'Uma anotação privada')
  await filter.selectOption('branches')
  assert.equal(await links.count(),0)
  await button(p,'Mostrar todas as conversas').click()
  assert.equal(await links.count(),3)
  await p.reload()
  await turn(11).waitFor()
  assert.equal(await input.inputValue(),'Uma anotação privada')
})

test('Uma leitura lenta bloqueia cliques concorrentes e libera o editor na conversa certa',async t=>{
  const {p,input,turn}=await setup(t,false,false,2)
  await p.evaluate(async()=>{
    const db=await new Promise((ok,fail)=>{
      const r=indexedDB.open('lume-local')
      r.onsuccess=()=>ok(r.result)
      r.onerror=()=>fail(r.error)
    })
    const tx=db.transaction('recent','readwrite')
    tx.oncomplete=()=>db.close()
    const deadline=performance.now()+5000
    const wait=()=>{
      if(!window.releaseRead && performance.now()<deadline)tx.objectStore('recent').get('hold').onsuccess=wait
    }
    wait()
    const click=id=>document.querySelector('[data-chat="sidebar-'+id+'"] button:first-child').click()
    click(1)
    await new Promise(resolve=>setTimeout(resolve,0))
    if(!document.querySelector('.app[aria-busy=true]'))throw Error('Leitura não começou')
    click(2)
  })
  await p.locator('.app[inert]').waitFor()
  assert.equal(await input.isEditable(),false)
  await p.evaluate(()=>{window.releaseRead=true})
  await turn(11).waitFor({state:'hidden'})
  await p.locator('[data-chat="sidebar-1"] [aria-current=true]').waitFor()
  await input.fill('Rascunho 1')
  await p.locator('[data-chat="sidebar-2"] button:first-child').click()
  await p.locator('[data-chat="sidebar-2"] [aria-current=true]').waitFor()
  assert.equal(await input.inputValue(),'')
  await p.locator('[data-chat="sidebar-1"] button:first-child').click()
  await p.locator('[data-chat="sidebar-1"] [aria-current=true]').waitFor()
  assert.equal(await input.inputValue(),'Rascunho 1')
})

test('Reabrir a conversa inicial recupera o texto gigante e mantém cada rascunho no chat correto',async t=>{
  const paragraph='Dados 🐈 do projeto. '.repeat(100).trim()
  const text=Array.from({length:80},(_,i)=>'## Parte '+i+'\n\n> '+paragraph).join('\n\n')
  const {p,input,turn}=await setup(t,false,false,3,text)
  const answer=turn(11).locator('.markdown')
  const check=async()=>{
    await answer.locator('h2').last().waitFor()
    assert.equal(await answer.locator('h2').count(),80)
    assert.deepEqual(await answer.locator('blockquote p').allTextContents(),Array(80).fill(paragraph))
  }
  const select=async name=>{
    const target=p.locator('.chat-link button:first-child').filter({hasText:name}).first()
    await target.click()
    await p.locator('.chat-link [aria-current=true]').filter({hasText:name}).waitFor()
  }
  await check()
  await input.fill('Anotação principal')
  await p.locator('.saved-draft').filter({hasText:'salvo'}).waitFor()
  for(const name of ['Conversa 1','Conversa 2','Conversa 3']){
    await select(name)
    await turn(11).waitFor({state:'detached'})
    assert.equal(await input.inputValue(),'')
    await input.fill('Nota para '+name)
    await p.locator('.saved-draft').filter({hasText:'salvo'}).waitFor()
  }
  await select('Açúcar e café')
  await check()
  assert.equal(await input.inputValue(),'Anotação principal')
  await p.reload()
  await check()
  assert.equal(await input.inputValue(),'Anotação principal')
  await select('Conversa 2')
  assert.equal(await input.inputValue(),'Nota para Conversa 2')
})

test('A lateral preserva a altura, o teclado e o rascunho ao deslocar uma linha entre blocos',async t=>{
  const {p,input,frames}=await setup(t,false,false,84)
  const links=p.locator('.chat-link')
  const more=p.locator('.recents > button')
  await more.click()
  await more.click()
  assert.equal(await links.count(),85)
  const previews=p.locator('.recent-head [aria-pressed]')
  const height=()=>p.locator('.recents').evaluate(el=>el.scrollHeight)
  const compact=await height()
  await previews.click()
  const expanded=await height()
  assert(expanded>compact)
  await links.last().scrollIntoViewIfNeeded()
  assert.equal(await height(),expanded)
  await previews.click()
  assert.equal(await height(),compact)
  await p.locator('.rail .new').click()
  await input.waitFor()
  const options=p.getByRole('button',{name:'Opções de Conversa 19',exact:true})
  const focused=locator=>locator.evaluate(el=>document.activeElement===el)
  await options.focus()
  await p.keyboard.press('Tab')
  assert(await focused(links.nth(20).locator('button').first()))
  await p.keyboard.press('Shift+Tab')
  assert(await focused(options))
  // Insert a row without moving focus, as a background refresh would.
  await input.evaluate(el=>{
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'P')
    el.dispatchEvent(new Event('input',{bubbles:true}))
  })
  const active=p.locator('.chat-link [aria-current=true]')
  await active.filter({hasText:'P'}).waitFor()
  await frames()
  assert.equal(await links.nth(20).locator('button').last().getAttribute('aria-label'),'Opções de Conversa 19')
  assert(await focused(options))
  await input.focus()
  await input.press('End')
  await input.pressSequentially('rimeira nota')
  await active.filter({hasText:'Primeira nota'}).waitFor()
  await p.locator('.saved-draft').filter({hasText:'salvo'}).waitFor()
  await p.reload()
  await active.filter({hasText:'Primeira nota'}).waitFor()
  assert.equal(await input.inputValue(),'Primeira nota')
})

test('O seletor filtra o catálogo completo, compara faixas e atualiza os preços sem perder a busca',async t=>{
  const {p,button}=await setup(t)
  let connected=true
  await p.context().route('**/api/keys',route=>route.fulfill({json:{openrouter:connected}}))
  let rate=.25
  await p.context().route('**/api/models',route=>route.fulfill({json:Array.from({length:512},(_,i)=>({
    ...catalogModel('openrouter','demo/model-'+i,131072,8192),catalogPrice:{input:rate,output:2}
  }))}))
  await p.reload()
  await p.locator('button.model').click()
  const list=p.locator('.model-list')
  const search=list.getByRole('searchbox')
  const rows=list.locator('.model-entry')
  await search.fill('gpt-5.6-sol')
  await list.locator('.tier-toggle').click()
  assert.match(await rows.first().locator('.model-price').textContent(),/\$5\/\$30↗\$10\/\$45/)
  await search.fill('')
  await list.locator('.brand-option').filter({hasText:'OpenRouter'}).click()
  await list.getByRole('status').filter({hasText:'512 modelos'}).waitFor()
  assert.equal(await rows.count(),512)
  assert.equal(await list.locator('.tier-toggle').count(),0)
  await search.fill('DEMO model 511')
  assert.equal(await rows.count(),1)
  assert.equal(await rows.locator('.model-price').textContent(),'$0,25/$2')
  assert(await search.evaluate(el=>el===document.activeElement))
  rate=.5
  await button(list,'Atualizar catálogo').click()
  await rows.locator('.model-price').filter({hasText:'$0,5/$2'}).waitFor()
  assert.equal(await search.inputValue(),'DEMO model 511')
  connected=false
  await p.evaluate(()=>window.dispatchEvent(new Event('online')))
  await list.getByRole('status').filter({hasText:'Lista local'}).waitFor()
  assert.equal(await rows.count(),0)
  connected=true
  rate=.75
  await p.evaluate(()=>window.dispatchEvent(new Event('online')))
  await rows.locator('.model-price').filter({hasText:'$0,75/$2'}).waitFor()
  await rows.locator('.icon').click()
  await search.fill('')
  assert.equal(await rows.count(),512)
  assert.match(await rows.first().textContent(),/demo\/model-511/)
  await search.press('Tab')
  assert(await rows.first().locator('button').first().evaluate(el=>el===document.activeElement))
  await p.keyboard.press('Enter')
  await button(p.locator('.lume-question').filter({hasText:'OpenRouter'}),'Continuar').click()
  await p.locator('button.model').filter({hasText:'demo/model-511'}).waitFor()
})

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

test('Redimensionar mantém a conversa alinhada sem propagar medidas às mensagens',async t=>{
  const {p,turn,frames}=await setup(t)
  await p.evaluate(()=>localStorage.setItem('lume.appearance.1',JSON.stringify({handles:true})))
  const chat=p.locator('[data-resize=chat]')
  const editor=p.locator('[data-resize=editor]')
  const dimensions=()=>p.evaluate(()=>[
    document.querySelector('.log .limit').offsetWidth,
    document.querySelector('.compose-area').offsetWidth,
    document.querySelector('.composer textarea').offsetHeight
  ])
  const inherited=()=>turn(11).locator('.markdown').evaluate(el=>{
    const style=getComputedStyle(el)
    return ['--resize-chat','--resize-editor'].map(name=>style.getPropertyValue(name))
  })
  await p.reload()
  await turn(11).waitFor()
  const original=await dimensions()
  const before=await inherited()
  await chat.press('ArrowLeft')
  await editor.press('ArrowUp')
  const resized=[original[1]-10,original[1]-10,original[2]+10]
  assert.deepEqual(await dimensions(),resized)
  assert.deepEqual(await inherited(),before)
  await p.reload()
  await turn(11).waitFor()
  assert.deepEqual(await dimensions(),resized)
  await p.setViewportSize({width:390,height:840})
  await frames()
  const small=await dimensions()
  assert.equal(small[0],small[1])
  assert(small[0]<=390)
  await p.setViewportSize({width:1360,height:860})
  await frames()
  assert.deepEqual(await dimensions(),resized)
  await chat.press('Enter')
  await editor.press('Enter')
  assert.deepEqual(await dimensions(),original)
})

test('Buscar por campo conserva acentos e frases, escapa o texto e ordena por data no celular',async t=>{
  const answer='<img src=x> CAFE\u0301 sem ac\u0327u\u0301car e café forte, C++'
  const {p,button}=await setup(t,true,false,2,answer)
  await p.keyboard.press('Control+k')
  const dialog=p.locator('dialog.library')
  const query=dialog.getByRole('searchbox')
  const hits=dialog.getByRole('listbox').getByRole('option')
  const snippets=hits.locator('span')
  await query.fill('acucar')
  await dialog.getByText('Busca local · Tantivy',{exact:true}).waitFor()
  await button(dialog,'Títulos').click()
  assert.deepEqual(await snippets.allTextContents(),['Açúcar e café'])
  await button(dialog,'Favoritos').click()
  await dialog.getByText('Nenhuma conversa com estrela aqui.').waitFor()
  await button(dialog,'Favoritos').click()
  await button(dialog,'Você').click()
  await dialog.getByText('Nenhuma conversa encontrada.').waitFor()
  await button(dialog,'IA').click()
  assert.deepEqual(await snippets.allTextContents(),[answer])
  await query.fill('cafe "sem acucar"')
  await dialog.getByText('Busca local · literal',{exact:true}).waitFor()
  assert.deepEqual(await snippets.locator('mark').allTextContents(),['CAFE\u0301','sem ac\u0327u\u0301car','café'])
  assert.equal(await snippets.locator('img').count(),0)
  assert.deepEqual(await snippets.allTextContents(),[answer])
  await query.fill('"cafe acucar"')
  await dialog.getByText('Nenhuma conversa encontrada.').waitFor()
  await query.fill('C++')
  await snippets.locator('mark').waitFor()
  assert.deepEqual(await snippets.locator('mark').allTextContents(),['C++'])
  await button(dialog,'Todos').click()
  await query.fill('Pergunta 1')
  await dialog.getByText('Busca local · Tantivy',{exact:true}).waitFor()
  assert.equal(await snippets.first().textContent(),'Pergunta 1')
  await dialog.getByRole('combobox',{name:'Ordenar resultados'}).selectOption('recent')
  assert.equal(await snippets.first().textContent(),'Pergunta 11')
  assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth))
  await button(dialog,'Limpar busca').click()
  assert.equal(await query.inputValue(),'')
  assert(await query.evaluate(el=>el===document.activeElement))
  await dialog.locator('.history-item').first().waitFor()
})

test('Setas, paginação e Enter mantêm a seleção da busca e respeitam a composição de texto',async t=>{
  const {p,button,frames,turn}=await setup(t,false,false,45)
  await p.keyboard.press('Control+k')
  const dialog=p.locator('dialog.library')
  const query=dialog.getByRole('searchbox')
  const rows=dialog.getByRole('listbox').getByRole('option')
  async function selected(index){
    const row=rows.nth(index)
    assert.equal(await row.getAttribute('aria-selected'),'true')
    assert.equal(await row.getAttribute('id'),await query.getAttribute('aria-activedescendant'))
    assert(await query.evaluate(el=>document.activeElement===el))
  }
  await query.fill('Pergunta')
  await dialog.getByText('Busca local · Tantivy',{exact:true}).waitFor()
  await dialog.getByText('40+ resultados').waitFor()
  assert.equal(await rows.count(),40)
  await selected(0)
  await query.press('ArrowUp')
  await selected(39)
  assert(await dialog.locator('.library-list').evaluate(el=>el.scrollTop>0))
  await button(dialog,'Mostrar mais').click()
  await dialog.getByText('57 resultados').waitFor()
  assert.equal(await rows.count(),57)
  await selected(40)
  await query.press('Escape')
  assert.equal(await query.inputValue(),'')
  await query.fill('acucar-cafe')
  await dialog.getByText('Busca local · Tantivy',{exact:true}).waitFor()
  assert.deepEqual(await rows.locator('mark').allTextContents(),['Açúcar','café'])
  await query.dispatchEvent('keydown',{key:'Enter',isComposing:true})
  await frames()
  await selected(0)
  await query.fill('Pergunta')
  await dialog.getByText('40+ resultados').waitFor()
  await query.press('ArrowDown')
  await selected(1)
  await query.press('Enter')
  await dialog.waitFor({state:'hidden'})
  await turn(10).locator('.question:focus').waitFor()
})

test('Organizar preserva a lista e exige confirmação separada para apagar uma versão',async t=>{
  const {p,button,turn,frames}=await setup(t,false,false,35,undefined,'Resposta alternativa')
  await p.keyboard.press('Control+k')
  const history=p.locator('dialog.library')
  const rows=history.locator('.history-item')
  const organizer=p.locator('dialog.library-editor')
  const question=p.locator('dialog.lume-question')
  await rows.last().waitFor()
  assert.equal(await rows.locator('.go[aria-current=true]').count(),1)
  const trigger=button(history,'Organizar Conversa 35')
  await trigger.focus()
  const offset=await history.locator('.library-list').evaluate(el=>el.scrollTop)
  assert(offset>0)
  await trigger.press('Enter')
  const title=organizer.getByRole('textbox',{name:'Nome da conversa'})
  await title.fill('Nome ainda não salvo')
  await button(organizer,'Excluir conversa').click()
  assert.equal(await question.getByRole('heading').textContent(),'Conversa 35')
  assert(await button(question,'Cancelar').evaluate(el=>document.activeElement===el))
  await p.keyboard.press('Enter')
  await question.waitFor({state:'detached'})
  assert.equal(await title.inputValue(),'Nome ainda não salvo')
  await p.keyboard.press('Escape')
  await organizer.waitFor({state:'detached'})
  assert(await trigger.evaluate(el=>document.activeElement===el))
  assert.equal(await history.locator('.library-list').evaluate(el=>el.scrollTop),offset)
  await history.getByRole('button',{name:/Outras versões/}).click()
  await button(history,'Organizar Açúcar e café').click()
  await button(organizer,'Excluir esta versão').click()
  await question.getByText(/outras versões|demais versões/i).waitFor()
  await button(question,'Excluir').click()
  await rows.first().waitFor({state:'detached'})
  await frames()
  await button(history,'Conversas').click()
  assert.equal(await rows.count(),36)
  await button(history,'Fechar').click()
  await p.reload()
  await turn(11).waitFor()
  await p.keyboard.press('Control+k')
  await rows.first().waitFor()
  assert.equal(await rows.count(),36)
  assert.equal(await history.getByRole('button',{name:/Outras versões/}).count(),0)
})

test('Projetos e histórico incluem subpastas e preservam a navegação depois de Mostrar mais',async t=>{
  const {p,turn,button}=await setup(t,false,false,85)
  await p.evaluate(async()=>{
    localStorage.setItem('lume.folders.1',JSON.stringify([
      {id:'root',name:'Ciência',project:{notes:'Notas',vcs:''}},
      {id:'child',parent:'root',name:'Física'},
      {id:'leaf',parent:'child',name:'Luz'}
    ]))
    const db=await new Promise((ok,fail)=>{
      const req=indexedDB.open('lume-local')
      req.onsuccess=()=>ok(req.result)
      req.onerror=()=>fail(req.error)
    })
    const tx=db.transaction('chats','readwrite')
    const store=tx.objectStore('chats')
    const done=new Promise((ok,fail)=>{tx.oncomplete=ok;tx.onabort=()=>fail(tx.error)})
    for(let i=1;i<=81;i++){
      const request=store.get('sidebar-'+i)
      request.onsuccess=()=>store.put({...request.result,folder:i===1?'root':i===2?'child':'leaf'})
    }
    await done
    db.close()
  })
  await p.reload()
  await turn(11).waitFor()
  await button(p,'Projetos').click()
  await p.locator('.office-empty').filter({hasText:'Ciência'}).click()
  const list=p.locator('.project-list')
  await list.locator('h3').filter({hasText:'81'}).waitFor()
  assert.equal(await list.locator('button span').count(),40)
  await button(list,'Mostrar mais').click()
  await button(list,'Mostrar mais').click()
  assert.equal(await list.locator('button span').count(),81)
  await list.getByText('Conversa 81',{exact:true}).click()
  await turn(11).waitFor({state:'detached'})
  await p.keyboard.press('Control+k')
  const library=p.locator('dialog.library')
  await library.locator('.folder').filter({hasText:'Ciência'}).click()
  await library.locator('.history-item').first().waitFor()
  assert.equal(await library.locator('.history-item').count(),1)
  await library.getByRole('searchbox').fill('"Conversa 81"')
  await library.getByText('Conversa 81',{exact:true}).first().waitFor()
})

test('O histórico protege projetos sem conversas e permite organizar pastas comuns no celular',async t=>{
  const {p,turn,button}=await setup(t,true)
  await p.setViewportSize({width:320,height:670})
  const project={id:'projeto',name:'Teste',project:{notes:'Guardar estas notas',vcs:''}}
  await p.evaluate(data=>localStorage.setItem('lume.folders.1',JSON.stringify([data])),project)
  await p.reload()
  await turn(11).waitFor()
  await p.keyboard.press('Control+k')
  const history=p.locator('dialog.library')
  const editor=p.locator('dialog.library-editor')
  await history.locator('.folder').filter({hasText:'Teste'}).click()
  await history.getByText('Nenhuma conversa encontrada.').waitFor()
  assert.equal(await button(history,'Excluir pasta vazia').count(),0)
  await button(history,'Nova pasta').click()
  await editor.getByRole('textbox').fill('Pesquisa')
  await button(editor,'Salvar').click()
  await history.locator('.folder').filter({hasText:'Pesquisa'}).click()
  await button(history,'Excluir pasta vazia').click()
  await button(p.locator('dialog.lume-question'),'Cancelar').click()
  assert(await history.evaluate(el=>el.scrollWidth<=el.clientWidth))
  const folders=await p.evaluate(()=>JSON.parse(localStorage.getItem('lume.folders.1')))
  assert.deepEqual(folders[0],project)
  assert.equal(folders[1].parent,project.id)
})

async function openStudio(t,mode,mobile=false){
  const {p,input,button,turn}=await setup(t,mobile)
  const draft='Rascunho reservado ao chat'
  await input.fill(draft)
  await p.evaluate(()=>{
    // Keep setup's streaming transport so aborts reach the real reader.
    const send=window.fetch
    window.teamRequests=[]
    window.fetch=(url,init)=>{
      if(url==='/api/chat'){
        window.teamRequests.push(JSON.parse(init.body))
        window.reply=window.teamText??'Retorno da etapa '+window.teamRequests.length
        init.signal.addEventListener('abort',()=>{window.teamAborted=true},{once:true})
      }
      return send(url,init)
    }
  })
  const desk=p.locator('.desk-shell')
  const enter=async()=>{
    if(mobile)await p.locator('.menu-btn').tap()
    await button(p.locator('.rail .lume-modes'),mode).click()
    await desk.locator('.desk-request').waitFor()
  }
  const leave=async()=>{
    await button(desk.locator('.lume-modes'),'Chat').click()
    await desk.waitFor({state:'detached'})
    await turn(11).waitFor()
    assert.equal(await input.inputValue(),draft)
    assert.equal(await turn(12).count(),0)
  }
  await enter()
  const request=desk.locator('.desk-request')
  const question=p.locator('dialog.lume-question')
  const calls=()=>p.evaluate(()=>window.teamRequests)
  return {p,desk,button,enter,leave,request,question,calls}
}

test('Work · duas rodadas usam o cache e a Skill de cada agente, preservam histórico e permitem parar',async t=>{
  const {p,desk,button,enter,leave,request,question,calls}=await openStudio(t,'Work')
  const panels=desk.locator('.desk-side nav')
  const task='Propor um teste de integração'
  await desk.getByRole('textbox',{name:'Nova tarefa'}).fill(task)
  await button(desk,'Adicionar tarefa').click()
  await button(desk,task).click()
  assert.equal(await request.getByRole('textbox',{name:'Pedido'}).inputValue(),task)
  await button(panels,'Skills').click()
  const library=desk.locator('.skill-library')
  await library.getByRole('searchbox').fill('Teste de regressão')
  await button(library,'Instalar · Teste de regressão').click()
  await button(library,'Selecionar · Teste de regressão').click()
  await button(library,'Desmarcar Teste de regressão').waitFor()
  await button(panels,'Agentes').click()
  async function configure(model,cache){
    await desk.locator('.desk-fields label .desk-selection').click()
    const picker=p.getByRole('dialog',{name:'Modelo do agente'})
    await picker.getByRole('searchbox',{name:'Buscar modelo'}).fill(model)
    await picker.locator('.model-entry button[data-hint="'+model+'"]').click()
    await desk.getByRole('combobox',{name:'Cache de prompt'}).selectOption({label:cache})
  }
  await configure('gpt-5.6-sol','Explícito · 30 min')
  await button(desk,'Adicionar agente').click()
  await configure('gpt-5.4','Até 24 h')
  await request.locator('.desk-budget summary').click()
  await request.getByRole('combobox',{name:'Fluxo'}).selectOption({label:'Em sequência'})
  await request.getByRole('spinbutton',{name:'Rodadas'}).fill('2')
  await button(request,'Executar').click()
  await question.getByText('Confirmar envio').waitFor()
  assert.match(await question.innerText(),/Agente 2/)
  await button(question,'Cancelar').click()
  await button(request,'Executar').waitFor()
  assert.deepEqual(await calls(),[])
  await button(request,'Executar').click()
  await button(question,'Executar').click()
  const report=desk.locator('.desk-report')
  await report.getByText('4/4 · 4 chamadas').waitFor()
  assert.equal(await report.locator('[data-status="done"]').count(),4)
  const sent=await calls()
  assert.equal(sent.length,4)
  for(const [i,call] of sent.entries()){
    assert.equal(call.model,i%2?'gpt-5.4':'gpt-5.6-sol')
    assert.deepEqual(call.promptCache,i%2?{provider:'openai',retention:'24h'}:{provider:'openai',mode:'explicit',ttl:'30m'})
    const text=call.messages.at(-1).text
    assert.ok(text.includes(task))
    assert.equal(text.includes('Teste de regressão'),i%2===0)
    if(i)assert.ok(text.includes('Retorno da etapa '+i))
    assert.ok(!text.includes('Rascunho reservado ao chat'))
  }
  await p.evaluate(()=>{window.hold=true})
  await request.getByRole('textbox',{name:'Pedido'}).fill('Execução interrompida')
  await button(request,'Executar').click()
  await button(question,'Executar').click()
  await p.waitForFunction(()=>window.teamRequests.length===5)
  assert.ok(await button(desk.locator('.lume-modes'),'Chat').isDisabled())
  await button(request,'Parar').click()
  await report.locator('[data-status="cancelled"]').nth(3).waitFor()
  assert.equal(await p.evaluate(()=>window.teamAborted),true)
  assert.equal((await calls()).length,5)
  await leave()
  await enter()
  await button(panels,'Histórico').click()
  const runs=desk.locator('.desk-board button')
  assert.equal(await runs.count(),2)
  await runs.filter({hasText:task}).click()
  await report.getByText('Retorno da etapa 4').waitFor()
  assert.equal(await report.locator('[data-status="done"]').count(),4)
  assert.equal((await calls()).length,5)
})

test('Code · no celular só o trecho escolhido chega ao modelo e o rascunho do Chat permanece',async t=>{
  const {desk,button,enter,leave,request,question,calls}=await openStudio(t,'Code',true)
  const explorer=desk.locator('.xp')
  await button(request,'Arquivos').tap()
  const source=(name,text)=>({name,mimeType:'text/plain',buffer:Buffer.from(text)})
  await explorer.locator('input[type=file]:not([webkitdirectory])').setInputFiles([
    source('teste.ts','const inicioPrivado = 1\r\nconst escolhido = 2\r\nconst fimPrivado = 3'),
    source('outro.ts','const foraDoPedido = 4'),
    source('config.ts','const apiKey = "exemplo"')
  ])
  await explorer.locator('.xp-list button').nth(1).waitFor()
  assert.equal(await explorer.locator('.xp-list button').count(),2)
  await explorer.getByRole('searchbox').fill('escolhido')
  await explorer.locator('[data-hit=true]').filter({hasText:'escolhido'}).waitFor()
  await button(explorer,'Selecionar linha 2').tap()
  await button(explorer,'Incluir trecho no contexto').tap()
  assert.ok(await explorer.evaluate(el=>el.scrollWidth<=el.clientWidth))
  await desk.getByRole('button',{name:/Trechos na tarefa · 1/}).tap()
  const selection=request.locator('details:not(.desk-budget)')
  await selection.locator('summary').tap()
  assert.match(await selection.innerText(),/teste\.ts.*L2–2/)
  await request.getByRole('textbox',{name:'Pedido'}).fill('Explique esta linha')
  await button(request,'Executar').tap()
  await question.getByText('Confirmar envio').waitFor()
  assert.deepEqual(await calls(),[])
  await button(question,'Executar').tap()
  await desk.locator('.desk-report [data-status="done"]').waitFor()
  const sent=await calls()
  assert.equal(sent.length,1)
  assert.match(sent[0].messages.at(-1).text,/const escolhido = 2/)
  assert.doesNotMatch(JSON.stringify(sent),/inicioPrivado|fimPrivado|foraDoPedido|apiKey|Rascunho reservado/)
  await leave()
  await enter()
  assert.equal(await request.getByRole('textbox',{name:'Pedido'}).inputValue(),'Explique esta linha')
  assert.equal(await request.locator('details:not(.desk-budget)').count(),0)
  await button(request,'Arquivos').tap()
  assert.equal(await explorer.locator('.xp-preview').count(),0)
  assert.equal((await calls()).length,1)
})

test('Work · alterna projetos e abre o resultado como rascunho sem alterar o chat de origem',async t=>{
  const {p,desk,button,request,question,calls}=await openStudio(t,'Work')
  const project=desk.getByRole('combobox',{name:'Projeto ativo'})
  const draft=request.getByRole('textbox',{name:'Pedido'})
  await draft.fill('Pedido avulso')
  await button(desk,'Novo projeto').click()
  const dialog=p.getByRole('dialog',{name:'Novo projeto'})
  await dialog.getByRole('textbox').fill('Entrega local')
  await button(dialog,'Criar').click()
  await p.waitForFunction(()=>document.querySelector('.desk-intro')?.textContent.includes('Entrega local'))
  assert.equal(await draft.inputValue(),'')
  await draft.fill('Pedido do projeto')
  await project.selectOption({label:'Sem projeto'})
  await p.waitForFunction(()=>document.querySelector('.desk-request textarea')?.value==='Pedido avulso')
  await button(request,'Executar').click()
  await button(question,'Executar').click()
  await button(desk,'Novo chat').click()
  await desk.waitFor({state:'detached'})
  assert.equal(await p.locator('.composer textarea').inputValue(),'Retorno da etapa 1')
  assert.equal((await calls()).length,1)
  await button(p.locator('.rail .lume-modes'),'Work').click()
  await project.selectOption({label:'Entrega local'})
  await p.waitForFunction(()=>document.querySelector('.desk-request textarea')?.value==='Pedido do projeto')
  assert.equal((await calls()).length,1)
})

test('Code · só persiste o trecho confirmado e permite revisar o Drive pelo teclado',async t=>{
  const {p,desk,button,enter,leave,request,question,calls}=await openStudio(t,'Code')
  // The web now offers a copy-only preview. Folder access and execution
  // must remain absent and the opt-in must start off.
  assert.equal(await desk.locator('.pc-controls button').count(),0)
  assert.equal(await request.getByRole('checkbox',{name:'Propor alterações e comandos'}).isChecked(),false)
  const explorer=desk.locator('.xp')
  await explorer.locator('input[type=file]:not([webkitdirectory])').setInputFiles([
    {name:'teste.ts',mimeType:'text/plain',buffer:Buffer.from('const privado = 1\nconst exposto = 2')}
  ])
  await button(explorer,'Selecionar linha 2').click()
  await button(explorer,'Incluir trecho no contexto').click()
  const save=button(request,'Salvar trecho')
  await save.click()
  await button(question,'Cancelar').click()
  await save.click()
  await button(question,'Salvar trecho').click()
  await request.getByText('Salvo',{exact:true}).waitFor()
  await leave()
  await enter()
  const pick=request.locator('details:not(.desk-budget)')
  await pick.locator('summary').click()
  assert.match(await pick.innerText(),/exposto/)
  assert.doesNotMatch(await pick.innerText(),/privado/)
  const cloud=button(desk,'Drive e versões')
  await cloud.focus()
  await p.keyboard.press('Enter')
  await p.locator('dialog.desk-cloud').getByText('Apenas neste dispositivo').waitFor()
  await p.keyboard.press('Escape')
  await p.locator('dialog.desk-cloud').waitFor({state:'detached'})
  assert.ok(await cloud.evaluate(el=>el===document.activeElement))
  await button(request,'Remover trecho').click()
  await leave()
  await enter()
  assert.equal(await pick.count(),0)
  assert.deepEqual(await calls(),[])
})

test('Tela inicial · movimento reduzido, animação optativa e pausa sob Work',async t=>{
  const {p,button}=await setup(t)
  await button(p.locator('.rail'),'Nova conversa').click()
  const wave=p.locator('.wave')
  await wave.waitFor()
  assert.equal(await wave.evaluate(el=>el.getAnimations({subtree:true}).length),0)
  await button(p,'Ativar animações').click()
  const layer=wave.locator('canvas').first()
  await p.waitForFunction(()=>document.querySelector('.wave canvas')?.getAnimations()[0]?.playState==='running')
  const transform=await layer.evaluate(el=>getComputedStyle(el).transform)
  await p.waitForFunction(first=>getComputedStyle(document.querySelector('.wave canvas')).transform!==first,transform)
  await button(p.locator('.rail .lume-modes'),'Work').click()
  await p.locator('.desk-request').waitFor()
  assert.equal(await layer.evaluate(el=>getComputedStyle(el).animationPlayState),'paused')
  await button(p.locator('.desk-shell .lume-modes'),'Chat').click()
  await p.waitForFunction(()=>document.querySelector('.wave canvas')?.getAnimations()[0]?.playState==='running')
})

test('Alças · janelas, painel de equipe e pedido mantêm tamanho e permitem restaurar',async t=>{
  const {p,button,frames}=await setup(t)
  const width=loc=>loc.evaluate(el=>el.offsetWidth)
  async function drag(grip,dx,dy){
    await grip.scrollIntoViewIfNeeded()
    const box=await grip.boundingBox()
    const x=box.x+box.width/2,y=box.y+box.height/2
    await p.mouse.move(x,y)
    await p.mouse.down()
    await p.mouse.move(x+dx,y+dy,{steps:5})
    await p.mouse.up()
    await frames()
  }
  await button(p,'Configurações').click()
  const dialog=p.locator('dialog[open]').last()
  const windowGrip=dialog.locator('[data-axis=window]')
  const initial=await width(dialog)
  await drag(windowGrip,50,0)
  assert.equal(await width(dialog),initial+100)
  await p.keyboard.press('Escape')
  await button(p,'Configurações').click()
  assert.equal(await width(dialog),initial+100)
  await windowGrip.press('Enter')
  assert.equal(await width(dialog),initial)
  await p.keyboard.press('Escape')
  await button(p.locator('.rail .lume-modes'),'Work').click()
  const side=p.locator('.desk-side')
  const panel=side.locator('[data-axis=sidebar]')
  const start=await width(side)
  await drag(panel,77,0)
  assert.equal(await width(side),start+77)
  await panel.press('Enter')
  assert.equal(await width(side),start)
  const field=p.locator('.desk-request>textarea')
  const grip=p.locator('.desk-request>[data-axis=field]')
  const height=()=>field.evaluate(el=>el.offsetHeight)
  const first=await height()
  await field.fill('Manter o pedido')
  await drag(grip,0,50)
  assert.equal(await height(),first+50)
  assert.equal(await field.inputValue(),'Manter o pedido')
  await grip.press('Enter')
  assert.equal(await height(),first)
})

test('Alças · arraste por toque no Code não envia o pedido nem desloca a página',async t=>{
  const {p,button,frames}=await setup(t,true)
  await p.locator('.menu-btn').tap()
  await button(p.locator('.rail .lume-modes'),'Code').tap()
  const field=p.locator('.desk-request>textarea')
  const grip=p.locator('.desk-request>[data-axis=field]')
  const height=()=>field.evaluate(el=>el.offsetHeight)
  const first=await height()
  await grip.scrollIntoViewIfNeeded()
  const b=await grip.boundingBox()
  const client=await p.context().newCDPSession(p)
  const press=(type,y)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:y?[{x:b.x+b.width/2,y}]:[]})
  await press('touchStart',b.y+12)
  await press('touchMove',b.y+62)
  await press('touchEnd')
  await frames()
  assert.equal(await height(),first+50)
  assert.equal(await p.locator('.desk-stage').evaluate(el=>el.scrollLeft),0)
  assert.equal(await p.locator('.desk-report').count(),0)
})

test('Troca rápida no site · busca sem acento, teclado e seleção da conversa',async t=>{
  const {p,input}=await setup(t,false,false,4)
  await input.fill('Rascunho da origem')
  await p.keyboard.press('Control+Shift+k')
  const list=p.locator('dialog.quick-switch')
  const field=list.getByRole('combobox')
  await field.fill('acucar cafe')
  await list.getByRole('option',{name:'Açúcar e café'}).waitFor()
  await field.fill('Conversa 2')
  await field.press('Enter')
  await list.waitFor({state:'detached'})
  await p.locator('[data-chat=sidebar-2] [aria-current=true]').waitFor()
  assert.equal(await input.inputValue(),'')
})

test('Code no navegador · proposta local revisável sem execução e sem reativar histórico',async t=>{
  const {p,desk,button,enter,leave,request,question,calls}=await openStudio(t,'Code')
  const text='\n```lume-action\n{"op":"replace","path":"src/test.ts","before":"abc","after":"xyz"}\n```'
  await p.evaluate(text=>{
    window.teamText=text
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>{window.copied=s}}})
  },text)
  await request.getByRole('checkbox',{name:'Propor alterações e comandos'}).check()
  await request.getByRole('textbox',{name:'Pedido'}).fill('Propor mudança')
  await button(request,'Executar').click()
  await button(question,'Executar').click()
  await button(desk,'Copiar alteração').click()
  assert.equal(await p.evaluate(()=>window.copied),'xyz')
  assert(JSON.stringify(await calls()).includes('lume-action'))
  assert.equal(await desk.getByRole('button',{name:/Revisar no Windows/}).count(),0)
  await leave()
  await enter()
  assert.equal(await desk.locator('.pc-action').count(),0)
})

test('Troca rápida no celular · filtros por toque mantêm a busca e distinguem ramos do original',async t=>{
  const {p,button,turn}=await setup(t,true,false,2)
  await p.setViewportSize({width:320,height:640})
  await button(turn(10),'Mais ações da resposta').tap()
  await button(turn(10),'Ramificar daqui').tap()
  await turn(11).waitFor({state:'hidden'})
  await p.locator('.menu-btn').tap()
  await p.locator('.chat-link:not(:has([aria-current=true]))').filter({hasText:'Açúcar e café'}).locator('button').first().tap()
  await turn(11).waitFor()
  await p.locator('.menu-btn').tap()
  await button(p,'Opções de Conversa 1').tap()
  await button(p,'Favoritar conversa').tap()
  await p.locator('.menu-btn').tap()
  await button(p,'Alternar conversa (Ctrl + Shift + K)').tap()
  const list=p.locator('dialog.quick-switch')
  const field=list.getByRole('combobox')
  await field.waitFor()
  assert.equal(await list.getByRole('option',{selected:true}).getAttribute('aria-current'),'page')
  await button(list,'Favoritos').tap()
  assert.deepEqual(await list.getByRole('option').allTextContents(),['Conversa 1'])
  await field.fill('10 pergunta')
  await list.getByText('Nenhum título encontrado.').waitFor()
  await button(list,'Ramificações').tap()
  assert.equal(await field.inputValue(),'10 pergunta')
  assert.equal(await button(list,'Ramificações').getAttribute('aria-pressed'),'true')
  assert.equal(await list.evaluate(el=>el.scrollWidth<=el.clientWidth),true)
  await list.getByRole('option',{name:'Ramo · 11 · Pergunta 10'}).tap()
  await turn(11).waitFor({state:'hidden'})
  await turn(10).waitFor()
  await p.locator('.app[data-drawer=false]').waitFor()
})

test('Troca rápida no site · teclado alcança as extremidades sem montar todo o histórico',async t=>{
  const {p,button}=await setup(t,false,false,124)
  await p.keyboard.press('Control+Shift+k')
  const list=p.locator('dialog.quick-switch')
  const field=list.getByRole('combobox')
  const selected=list.getByRole('option',{selected:true})
  await field.press('End')
  assert.equal(await selected.textContent(),'Conversa 124')
  assert.equal(await selected.getAttribute('aria-setsize'),'125')
  assert.equal(await field.getAttribute('aria-activedescendant'),await selected.getAttribute('id'))
  assert(await list.getByRole('option').count()<=60)
  await field.press('ArrowDown')
  assert.equal(await selected.textContent(),'Conversa 124')
  await field.press('Home')
  assert.equal(await selected.textContent(),'Açúcar e café')
  await field.press('ArrowUp')
  assert.equal(await selected.textContent(),'Açúcar e café')
  await field.press('PageDown')
  assert.equal(await selected.textContent(),'Conversa 60')
  await button(list,'Próxima página').click()
  assert.equal(await selected.textContent(),'Conversa 120')
  assert.equal(await list.getByRole('option').count(),5)
  await button(list,'Página anterior').click()
  assert.equal(await selected.textContent(),'Conversa 60')
  await field.press('PageUp')
  assert.equal(await selected.textContent(),'Açúcar e café')
  await field.fill('Conversa 12')
  assert.equal(await selected.textContent(),'Conversa 12')
  await field.press('Enter')
  await p.locator('[data-chat=sidebar-12] [aria-current=true]').waitFor()
})

test('Troca rápida · Ctrl + K com foco no filtro abre a busca no conteúdo',async t=>{
  const {p,button}=await setup(t)
  await p.keyboard.press('Control+Shift+k')
  const list=p.locator('dialog.quick-switch')
  await list.getByRole('combobox').waitFor()
  await p.keyboard.press('Tab')
  assert(await button(list,'Recentes').evaluate(el=>el===document.activeElement))
  await p.keyboard.press('Control+k')
  await p.locator('dialog.library .searchbox input:focus').fill('Pergunta 11')
  await p.locator('dialog.library .hit').filter({hasText:'Pergunta 11'}).first().waitFor()
  assert.equal(await list.count(),0)
})
