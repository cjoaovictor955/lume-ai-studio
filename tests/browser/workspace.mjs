import assert from 'node:assert/strict'
import {after,before,test} from 'node:test'
import {resolve,sep} from 'node:path'
import {existsSync} from 'node:fs'
import {chromium} from 'playwright-core'

const root=resolve(process.env.LUME_TEST_DIST||'dist')
const packaged=existsSync(resolve(root,'download.js'))
const direct=packaged||existsSync(resolve(root,'version.json'))
const phone={width:320,height:680}
const wide={width:1180,height:750}
let browser
before(async()=>{browser=await chromium.launch({channel:process.env.LUME_CHROMIUM||'chrome'})})
after(async()=>{await browser?.close()})

async function setup(t,platform){
  const mobile=platform==='android'
  const origin=platform==='web'&&!packaged?'https://localhost':'https://lume.invalid'
  const page=await browser.newPage({locale:'pt-BR',serviceWorkers:'block',reducedMotion:'reduce',
    viewport:mobile?phone:wide,isMobile:mobile,hasTouch:mobile,
    userAgent:mobile?'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 Mobile':undefined})
  t.after(()=>page.close())
  page.setDefaultTimeout(6500)
  const errors=[]
  page.on('pageerror',error=>errors.push(error.message))
  t.after(()=>assert.deepEqual(errors,[]))
  const text='```lume-action\n{"op":"run","profile":"node-test"}\n```'
  await page.route('**/*',route=>{
    const url=new URL(route.request().url())
    if(url.origin!==origin)return route.abort()
    if(url.pathname==='/api/keys')return route.fulfill({json:{openai:true}})
    if(url.pathname==='/api/chat')return route.fulfill({body:JSON.stringify({type:'text',delta:text})+'\n{"type":"done"}\n'})
    const path=resolve(root,url.pathname.slice(1))
    if(!path.startsWith(root+sep)||url.pathname.startsWith('/api/'))return route.abort()
    return route.fulfill({path})
  })
  await page.goto(origin+'/index.html')
  if(direct){
    // Pages and the packaged UI have no /api/chat proxy. Keep the test
    // credentials in this disposable tab and intercept before any network IO.
    await page.getByRole('button',{name:'Configurar chave de API'}).click()
    await page.locator('input[type=password]').fill('fixture-local-only')
    await page.getByRole('switch',{name:/Lembrar neste navegador/}).click()
    await page.getByRole('button',{name:'Usar nesta aba'}).click()
    await page.evaluate(delta=>{
      const fetch=window.fetch
      const events=[{type:'response.output_text.delta',delta},{type:'response.completed',response:{status:'completed',output:[]}}]
      window.fetch=(url,init)=>url==='https://api.openai.com/v1/responses'?
        Promise.resolve(new Response(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''),{headers:{'Content-Type':'text/event-stream'}})):
        fetch(url,init)
    },text)
  }
  if(mobile)await page.locator('.menu-btn').tap()
  const modes=page.locator('.rail .lume-modes')
  await modes.waitFor()
  if(platform==='windows')await page.evaluate(()=>{
    window.requests=[]
    const listeners=new Set()
    window.chrome.webview={
      addEventListener:(_,fn)=>listeners.add(fn),removeEventListener:(_,fn)=>listeners.delete(fn),
      postMessage:msg=>{
        if(!msg.startsWith('pc:'))return
        const prefix=msg.slice(0,40)
        window.requests.push(msg.slice(40))
        const result=msg.endsWith(':pick')?{ok:true,folder:'Projeto'}:{ok:true}
        listeners.forEach(fn=>fn({data:prefix+JSON.stringify(result)}))
      }
    }
  })
  await modes.getByRole('button',{name:mobile?'Code':'Work'}).click()
  const desk=page.locator('.desk-shell')
  const request=desk.locator('.desk-request')
  const task=request.getByRole('textbox',{name:'Pedido'})
  await task.fill('Verificar a tarefa')
  async function start(){
    await request.getByRole('button',{name:'Executar'}).click()
    await page.locator('dialog.lume-question').getByRole('button',{name:'Executar'}).click()
  }
  return {page,desk,request,task,start}
}

test('Work · estreitar o painel durante a execução mantém Parar acessível',async t=>{
  const {page,desk,request,start}=await setup(t,'web')
  await page.evaluate(()=>{
    const fetch=window.fetch
    window.fetch=(url,init)=>url!=='/api/chat'&&url!=='https://api.openai.com/v1/responses'?fetch(url,init):new Promise((_,reject)=>{
      init.signal.addEventListener('abort',()=>reject(init.signal.reason),{once:true})
    })
  })
  await desk.locator('.desk-side nav').getByRole('button',{name:'Agentes'}).click()
  const grip=desk.locator('[data-axis=sidebar]')
  const side=desk.locator('.desk-side')
  const initial=await side.evaluate(el=>el.offsetWidth)
  await grip.press('ArrowRight')
  await page.waitForFunction(n=>document.querySelector('.desk-side').offsetWidth>n,initial)
  const width=await side.evaluate(el=>el.offsetWidth)
  await start()
  await desk.locator('[data-status=running]').waitFor()
  await page.setViewportSize(phone)
  assert.ok(await request.getByRole('button',{name:'Parar'}).isVisible())
  await request.getByRole('button',{name:'Parar'}).click()
  await desk.locator('[data-status=cancelled]').waitFor()
  await page.setViewportSize(wide)
  await page.waitForFunction(n=>document.querySelector('.desk-side').offsetWidth===n,width)
  assert.equal(await side.evaluate(el=>el.offsetWidth),width)
})

test('Code · painel compacto devolve o foco e abre o relatório escolhido',async t=>{
  const {page,desk,task,start}=await setup(t,'android')
  const nav=desk.locator('.desk-side nav')
  assert.equal(await nav.locator('[aria-pressed=true]').count(),0)
  await nav.getByRole('button',{name:'Arquivos'}).tap()
  const explorer=desk.locator('.xp')
  assert.equal(await explorer.getByRole('button',{name:'Abrir pasta'}).count(),0)
  await explorer.locator('input[type=file][multiple]').setInputFiles(['a.ts','b.ts'].map(name=>({
    name,mimeType:'text/plain',buffer:Buffer.from('const a=1')
  })))
  await explorer.locator('.xp-list button').nth(1).waitFor()
  await desk.locator('.desk-back').tap()
  await desk.locator('.desk-roster button').first().press('Enter')
  await desk.locator('.desk-back:focus').waitFor()
  await page.keyboard.press('Escape')
  await page.waitForFunction(()=>document.activeElement===document.querySelector('.desk-request textarea'))
  assert.equal(await task.inputValue(),'Verificar a tarefa')
  await start()
  await desk.locator('[data-status=done]').waitFor()
  await nav.getByRole('button',{name:'Histórico'}).tap()
  await desk.locator('.desk-board button').tap()
  await desk.locator('.desk-report:focus').waitFor()
  await page.evaluate(()=>{
    document.addEventListener('click',e=>{
      if(e.target.matches('a[download]')){
        e.preventDefault()
        window.exportName=e.target.download
      }
    })
  })
  await desk.getByRole('button',{name:/\.md/}).tap()
  assert.match(await page.evaluate(()=>window.exportName),/^Lume-\d+\.md$/)
  assert.equal(await page.locator('a[download^="Lume-"]').count(),0)
})

test('Code · voltar ao pedido não rouba o foco da próxima interação',async t=>{
  const {desk}=await setup(t,'android')
  await desk.locator('.desk-side nav').getByRole('button',{name:'Arquivos'}).tap()
  const back=desk.locator('.desk-back:focus')
  await back.waitFor()
  const kept=await back.evaluate(async button=>{
    button.click()
    await Promise.resolve()
    const next=document.querySelector('.desk-roster button')
    next.focus()
    const focused=document.activeElement===next
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))
    return focused&&document.activeElement===next
  })
  assert.equal(kept,true)
})

test('Work · revisar e copiar no Windows dispensa pasta e não concede execução',async t=>{
  const {page,desk,request,start}=await setup(t,'windows')
  await desk.locator('.desk-side nav').getByRole('button',{name:'Arquivos'}).click()
  await desk.getByRole('button',{name:'Abrir pasta'}).waitFor()
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:async s=>{window.copied=s}}}))
  const preview=request.getByRole('checkbox',{name:'Propor alterações e comandos'})
  await preview.check()
  await start()
  await desk.getByRole('button',{name:'Copiar comando'}).click()
  assert.equal(await page.evaluate(()=>window.copied),'node --test')
  assert.deepEqual(await page.evaluate(()=>window.requests),['ping'])
  assert.equal(await desk.getByRole('button',{name:/Revisar no Windows/}).count(),0)
  await preview.uncheck()
  await request.getByRole('button',{name:/Propor ações no PC/}).click()
  await request.getByRole('button',{name:/Desconectar pasta/}).waitFor()
  assert.equal(await desk.locator('.pc-action').count(),0)
  await start()
  await desk.getByRole('button',{name:/Revisar no Windows/}).waitFor()
  assert.deepEqual(await page.evaluate(()=>window.requests),['ping','pick'])
})

test('Work · modelos, pendências, fontes e entregas sem sobrescrever o pedido',async t=>{
  const {desk,request,task,start}=await setup(t,'web')
  await task.fill('')
  await desk.getByRole('button',{name:/Plano de ação/}).click()
  const draft=await task.inputValue()
  assert.match(draft,/prazos/)
  const input=desk.getByRole('textbox',{name:'Nova tarefa'})
  for(const item of ['Finalizada','Próxima etapa']){
    await input.fill(item)
    await input.press('Enter')
  }
  await desk.getByRole('checkbox',{name:'Finalizada'}).check()
  const insert=desk.locator('.board-insert')
  await insert.click()
  assert.equal(await task.inputValue(),draft+'\n\n- Próxima etapa')
  assert.equal(await insert.isDisabled(),true)
  await desk.getByRole('button',{name:/Fontes/}).click()
  const source='Dados do projeto\n  texto com espaços e acentos  '
  await desk.locator('.work-sources textarea').fill(source)
  await desk.getByRole('button',{name:'Incluir fonte'}).click()
  assert.equal(await request.locator('details pre').textContent(),source)
  await start()
  await desk.getByRole('button',{name:'Usar como fonte'}).click()
  const refs=await request.locator('details pre').allTextContents()
  assert.equal(refs.length,2)
  assert.match(refs[1],/node-test/)
  assert.equal(await request.getByRole('button',{name:'Salvar trecho'}).count(),2)
  assert.equal(await task.inputValue(),draft+'\n\n- Próxima etapa')
  await desk.locator('.desk-bar .lume-modes').getByRole('button',{name:'Code'}).click()
  await desk.page().locator('.lume-question').getByRole('button',{name:'Cancelar'}).click()
  assert.equal(await request.locator('details pre').first().textContent(),source)
})

test('Code · guia no celular, modelos e arraste de arquivos não enviam a seleção',async t=>{
  const {page,desk,request,task}=await setup(t,'android')
  await task.fill('')
  await desk.getByRole('button',{name:/Criar testes/}).tap()
  assert.match(await task.inputValue(),/testes/)
  await desk.getByRole('button',{name:'Como usar Code'}).tap()
  await page.getByRole('button',{name:'Ver arquivos'}).tap()
  const explorer=desk.locator('.xp')
  const files=await page.evaluateHandle(()=>{
    const data=new DataTransfer()
    for(const name of ['a.ts','b.ts'])data.items.add(new File(['const x=1'],name,{type:'text/plain'}))
    return data
  })
  await explorer.dispatchEvent('dragover',{dataTransfer:files})
  await desk.locator('.xp[data-dragging=true]').waitFor()
  await explorer.dispatchEvent('drop',{dataTransfer:files})
  await files.dispose()
  await explorer.locator('.xp-list button').nth(1).waitFor()
  assert.equal(await explorer.locator('.xp-list button').count(),2)
  assert.equal(await request.locator('details pre').count(),0)
  assert.equal(await desk.locator('.desk-report').count(),0)
  assert.equal(await desk.evaluate(el=>el.scrollWidth<=el.clientWidth),true)
})

test('O seletor de fluxo abre e aceita teclado sem abrir outra tela',async t=>{
  const {page,request}=await setup(t,'web')
  await request.locator('.desk-budget summary').click()
  const flow=request.getByRole('combobox',{name:'Fluxo'})
  await flow.click()
  if(await flow.evaluate(el=>getComputedStyle(el).appearance==='base-select')){
    assert.equal(await flow.evaluate(el=>getComputedStyle(el,'::picker(select)').borderRadius),'15px')
  }
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  assert.equal(await flow.inputValue(),'1')
})
