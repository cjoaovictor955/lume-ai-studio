import assert from 'node:assert/strict'
import {after,before,test} from 'node:test'
import {resolve,sep} from 'node:path'
import {existsSync} from 'node:fs'
import {chromium} from 'playwright-core'
import {contrast} from '../../src/ui/palette.ts'

const root=resolve(process.env.LUME_TEST_DIST||'dist')
let browser
before(async()=>{browser=await chromium.launch({channel:process.env.LUME_CHROMIUM||'chrome'})})
after(async()=>{await browser?.close()})

// Exercise both frontend origins with isolated storage and no external traffic.
async function open(t,mobile=false){
  const base=mobile||existsSync(resolve(root,'download.js'))?'https://lume.invalid/':'https://localhost/'
  const p=await browser.newPage({
    viewport:mobile?{width:390,height:810}:{width:1360,height:860},
    isMobile:mobile,hasTouch:mobile,locale:'pt-BR',serviceWorkers:'block'
  })
  const errors=[]
  p.on('pageerror',error=>errors.push(error.message))
  t.after(async()=>{await p.close();assert.deepEqual(errors,[])})
  p.setDefaultTimeout(8000)
  await p.route('**/*',route=>{
    const url=route.request().url()
    if(!url.startsWith(base))return route.abort()
    const path=new URL(url).pathname.slice(1)
    if(path==='api/keys')return route.fulfill({json:{}})
    if(path.startsWith('api/'))return route.abort()
    const file=resolve(root,path||'index.html')
    if(!file.startsWith(root+sep))return route.abort()
    return route.fulfill({path:file})
  })
  await p.goto(base+'index.html')
  await p.locator('.composer textarea').waitFor()
  return p
}

const size=locator=>locator.evaluate(el=>[el.offsetWidth,el.offsetHeight])
async function center(locator){
  const {x,y,width,height}=await locator.boundingBox()
  return {x:x+width/2,y:y+height/2}
}

async function checkGrip(locator){
  const result=await locator.evaluate(el=>{
    const r=el.getBoundingClientRect()
    const mark=el.querySelector('svg')
    if(!mark)throw Error('Alça sem indicador visível')
    const style=getComputedStyle(mark)
    const box=mark.getBoundingClientRect()
    const overlaps=el.closest('.composer')!==null&&[...document.querySelectorAll('.composer :is(button,textarea),footer button')].some(other=>{
      const b=other.getBoundingClientRect()
      return b.width&&b.height&&r.left<b.right&&r.right>b.left&&r.top<b.bottom&&r.bottom>b.top
    })
    return {
      colors:[style.color,style.backgroundColor],
      visible:style.opacity==='1'&&style.visibility==='visible'&&
        box.width>=12&&box.height>=12&&box.left>=0&&box.right<=innerWidth&&box.top>=0&&box.bottom<=innerHeight,
      reachable:r.width>=24&&r.height>=24&&document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el,
      overlaps
    }
  })
  const {colors,...checks}=result
  assert.deepEqual(checks,{visible:true,reachable:true,overlaps:false})
  const hex=rgb=>'#'+rgb.match(/\d+/g).map(n=>Number(n).toString(16).padStart(2,'0')).join('')
  assert.ok(contrast(...colors.map(hex))>=3,colors.join(' / '))
}

test('Alças visíveis sem passar o mouse mesmo com ícones da mesma cor do fundo',async t=>{
  for(const mobile of [false,true]){
    const p=await open(t,mobile)
    await p.evaluate(()=>localStorage.setItem('lume.appearance.1',JSON.stringify({
      palette:{base:'#000000',panel:'#000000',soft:'#000000',accent:'#000000'}
    })))
    await p.reload()
    await checkGrip(p.locator('[data-resize=chat]'))
    await checkGrip(p.locator('[data-resize=editor]'))
    const grip=p.getByRole('separator',{name:'Largura da barra lateral'})
    if(mobile){
      await p.getByRole('button',{name:'Abrir menu'}).tap()
      // The drawer starts offscreen. Measure its settled position, even on slow frames.
      await grip.waitFor({state:'visible'})
      await grip.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)))
    }
    await checkGrip(grip)
  }
})

test('Personalizar só restaura ao salvar e preserva a barra de outra conta',async t=>{
  const p=await open(t)
  const rail=p.getByRole('separator',{name:'Largura da barra lateral'})
  const width=async()=>(await size(p.locator('.rail')))[0]
  const original=await width()
  await rail.press('ArrowRight')
  await p.evaluate(()=>{
    localStorage.setItem('lume.size.1.rail.large.outraconta','371')
    localStorage.setItem('lume.resize.1.sidebar.work.outraconta.large','377')
    localStorage.setItem('lume.resize.1.sidebar.code.small','310')
  })
  const keys=()=>p.evaluate(()=>['lume.size.1.rail.large','lume.size.1.rail.large.outraconta',
    'lume.resize.1.window.workshop personal.large'].map(key=>localStorage.getItem(key)))
  const dialog=p.locator('dialog.personal')
  async function chooseReset(){
    await p.getByRole('button',{name:'Personalizar',exact:true}).click()
    await dialog.getByText('Elementos e movimento',{exact:true}).click()
    await dialog.getByRole('checkbox',{name:'Restaurar tamanhos neste dispositivo ao salvar'}).check()
  }
  await chooseReset()
  await dialog.getByRole('button',{name:'Redimensionar janela'}).press('ArrowRight')
  await dialog.getByRole('button',{name:'Cancelar',exact:true}).click()
  await dialog.waitFor({state:'detached'})
  const saved=await keys()
  assert.equal(await width(),original+10)
  assert.deepEqual(saved.slice(0,2),[String(original+10),'371'])
  assert.ok(saved[2])
  await chooseReset()
  await dialog.getByRole('button',{name:'Salvar visual'}).click()
  await dialog.waitFor({state:'detached'})
  await p.waitForFunction(n=>document.querySelector('.rail').offsetWidth===n,original)
  assert.deepEqual(await keys(),[null,'371',null])
  assert.deepEqual(await p.evaluate(()=>[
    localStorage.getItem('lume.resize.1.sidebar.work.outraconta.large'),
    localStorage.getItem('lume.resize.1.sidebar.code.small')
  ]),['377',null])
})

test('Setas rápidas somam cada passo, Esc desfaz o arraste e o duplo clique restaura',async t=>{
  const p=await open(t)
  const rail=p.getByRole('separator',{name:'Largura da barra lateral'})
  const width=async()=>(await size(p.locator('.rail')))[0]
  const initial=await width()
  await rail.focus()
  for(let i=0;i<3;i++)await p.keyboard.press('ArrowRight')
  await p.keyboard.press('Shift+ArrowLeft')
  assert.equal(await width(),initial+29)
  assert.equal(await rail.getAttribute('aria-valuenow'),String(initial+29))
  const {x,y}=await center(rail)
  await p.mouse.move(x,y)
  await p.mouse.down()
  await p.mouse.move(x+40,y)
  await p.locator('[data-resize=rail][data-dragging]').waitFor()
  await p.keyboard.press('Escape')
  await p.mouse.up()
  assert.equal(await width(),initial+29)
  await p.reload()
  await rail.waitFor()
  assert.equal(await width(),initial+29)
  await rail.dblclick()
  await p.waitForFunction(n=>document.querySelector('.rail').offsetWidth===n,initial)
  assert.equal(await p.locator('[data-sized-rail]').count(),0)
})

test('A alça superior aumenta o diálogo para cima e recupera a medida após estreitar a janela',async t=>{
  const p=await open(t)
  await p.keyboard.press('Control+k')
  const dialog=p.locator('dialog.library')
  const grip=dialog.getByRole('button',{name:'Redimensionar janela'})
  await dialog.getByRole('searchbox').waitFor()
  await checkGrip(grip)
  const [width,height]=await size(dialog)
  await grip.press('ArrowUp')
  assert.deepEqual(await size(dialog),[width,height+10])
  await grip.press('End')
  const large=await size(dialog)
  assert.ok(large[0]>width && large[1]>height)
  await p.setViewportSize({width:900,height:610})
  await p.waitForFunction(()=>parseInt(document.querySelector('dialog').style.width)<=876)
  await p.setViewportSize({width:1360,height:860})
  await p.waitForFunction(n=>document.querySelector('dialog').offsetWidth===n,large[0])
  assert.deepEqual(await size(dialog),large)
  await p.setViewportSize({width:900,height:610})
  await p.waitForFunction(()=>parseInt(document.querySelector('dialog').style.width)<=876)
  await grip.press('ArrowLeft')
  assert.equal((await size(dialog))[0],866)
  await p.setViewportSize({width:1360,height:860})
  await grip.press('Enter')
  assert.deepEqual(await size(dialog),[width,height])
})

test('Arrastar o campo mantém a altura ao reabrir o editor e Enter restaura o tema',async t=>{
  const p=await open(t)
  await p.keyboard.press('Control+/')
  const create=p.getByRole('button',{name:'Novo',exact:true})
  await create.click()
  const field=p.locator('.prompt-book textarea')
  const grip=p.getByRole('button',{name:'Altura do campo'})
  await checkGrip(grip)
  await grip.hover()
  const {x,y}=await center(grip)
  const height=(await size(field))[1]
  await p.mouse.move(x,y)
  await p.mouse.down()
  await p.mouse.move(x,y+36)
  await p.mouse.up()
  assert.equal((await size(field))[1],height+36)
  await p.getByRole('button',{name:'Voltar',exact:true}).click()
  await create.click()
  assert.equal((await size(field))[1],height+36)
  await grip.press('Enter')
  assert.equal((await size(field))[1],height)
})

test('Arrastar pelo toque não aciona deslizar e restaurar tamanhos cancela o gesto ativo',async t=>{
  const p=await open(t,true)
  const client=await p.context().newCDPSession(p)
  const touch=(type,point)=>client.send('Input.dispatchTouchEvent',{type,touchPoints:point?[point]:[]})
  const chat=p.locator('[data-resize=chat]')
  const width=async()=>(await size(p.locator('.compose-area')))[0]
  const initial=await width()
  const {x,y}=await center(chat)
  await touch('touchStart',{x,y})
  await touch('touchMove',{x:x-45,y})
  await touch('touchEnd')
  assert.equal(await width(),initial-90)
  await touch('touchStart',await center(chat))
  await touch('touchMove',{x:x-85,y})
  await p.locator('[data-resize=chat][data-dragging]').waitFor()
  await p.evaluate(()=>{
    for(const key of Object.keys(localStorage))if(key.startsWith('lume.size.1.'))localStorage.removeItem(key)
    window.dispatchEvent(new Event('lume-reset-sizes'))
  })
  await touch('touchEnd')
  assert.equal(await width(),initial)
  assert.equal(await p.locator('[data-dragging],dialog[open],[data-sized-chat]').count(),0)
  const editor=p.locator('[data-resize=editor]')
  const start=await center(editor)
  await touch('touchStart',start)
  await touch('touchMove',{...start,y:start.y-42})
  await touch('touchEnd')
  assert.equal((await center(editor)).y,start.y-42)
  await editor.press('Enter')
  assert.equal((await center(editor)).y,start.y)
})

test('Chat e Code compartilham o botão de alças e lembram a escolha após recarregar',async t=>{
  const page=await open(t)
  const button=page.locator('.rail .resize-toggle')
  await button.click()
  await page.reload()
  await button.waitFor()
  assert.equal(await button.getAttribute('aria-pressed'),'false')
  assert.equal(await page.locator('[data-resize=editor]').count(),0)
  await page.locator('.rail .lume-modes').getByRole('button',{name:'Code'}).click()
  await page.locator('.desk-request textarea').waitFor()
  assert.equal(await page.locator('.desk-request>[data-axis=field]').count(),0)
  await page.locator('.desk-bar .resize-toggle').click()
  await checkGrip(page.locator('.desk-request>[data-axis=field]'))
  await page.reload()
  await checkGrip(page.locator('[data-resize=editor]'))
  assert.equal(await button.getAttribute('aria-pressed'),'true')
})
