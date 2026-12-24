import assert from 'node:assert/strict'
import test from 'node:test'
import {replyTask,checkpoints} from '../../src/chat/replyTask.ts'
import {dragOffset,swipePreview} from '../../src/ui/useSwipes.ts'

test('Ocultar salva o último texto, sem esperar um frame ou repetir o envio',t=>{
  const page=Object.assign(new EventTarget(),{hidden:false})
  const host=new EventTarget()
  Object.defineProperties(globalThis,{window:{value:host,configurable:true},document:{value:page,configurable:true}})
  t.after(()=>{Reflect.deleteProperty(globalThis,'window');Reflect.deleteProperty(globalThis,'document')})
  const writes:string[]=[]
  const pending=checkpoints(text=>writes.push(text))
  pending.update('a',1)
  pending.update('ab',200)
  assert.deepEqual(writes,['a'])
  page.hidden=true
  page.dispatchEvent(new Event('visibilitychange'))
  host.dispatchEvent(new Event('pagehide'))
  pending.update('abc',501)
  pending.update('abcd',540)
  assert.deepEqual(writes,['a','ab','abc'])
  pending.dispose()
  host.dispatchEvent(new Event('pagehide'))
  assert.deepEqual(writes,['a','ab','abc'])
})

test('A ponte nativa sinaliza o encerramento uma vez e não revela mensagens ou chaves',t=>{
  const log:string[]=[]
  const host={prompt:(key:string,state:string)=>{log.push(key+' '+state);return 'ok'},chrome:{}}
  Object.defineProperty(globalThis,'window',{value:host,configurable:true})
  t.after(()=>Reflect.deleteProperty(globalThis,'window'))
  assert.equal(replyTask(false),undefined)
  const a=replyTask(true)!
  assert.deepEqual(log,['lume-reply start'])
  a(true);a(false)
  host.chrome={webview:{postMessage:(value:string)=>log.push(value)}}
  const b=replyTask(true)!
  b(false)
  assert.deepEqual(log,['lume-reply start','lume-reply saved','reply:start','reply:failed'])
})

test('O menu acompanha distâncias intermediárias e para nos dois limites',()=>{
  assert.equal(dragOffset(0,240,false),-240)
  assert.equal(dragOffset(90,240,false),-150)
  assert.equal(dragOffset(-150,240,true),-150)
  assert.equal(dragOffset(290,240,false),0)
  assert.equal(dragOffset(-380,240,true),-240)
})

test('O arraste agrupa eventos, não altera o estilo do chat e limpa quadros interrompidos',t=>{
  const queue=new Map<number,FrameRequestCallback>()
  let count=0
  Object.defineProperties(globalThis,{
    requestAnimationFrame:{configurable:true,value:(cb:FrameRequestCallback)=>{queue.set(++count,cb);return count}},
    cancelAnimationFrame:{configurable:true,value:(id:number)=>queue.delete(id)}
  })
  t.after(()=>{
    Reflect.deleteProperty(globalThis,'requestAnimationFrame')
    Reflect.deleteProperty(globalThis,'cancelAnimationFrame')
  })
  function element(){
    const attrs=new Set<string>()
    const css:Record<string,string>={}
    return {attrs,offsetWidth:240,style:Object.assign(css,{
      setProperty:(k:string,v:string)=>{css[k]=v},removeProperty:(k:string)=>{delete css[k]}
    }),setAttribute:(key:string)=>attrs.add(key),removeAttribute:(key:string)=>attrs.delete(key)}
  }
  const rail=element(),shade=element(),handle=element(),message=element()
  const root={...element(),querySelector:(key:string)=>key==='.rail'?rail:key==='.shade'?shade:handle}
  function paint(){
    assert.equal(queue.size,1)
    const callback=Array.from(queue.values())[0]
    queue.clear()
    callback(16)
  }
  const menu=swipePreview(root as unknown as HTMLElement,null,false)
  for(let dx=12;dx<=60;dx++)menu.move(dx)
  assert.equal(rail.style.transform,undefined)
  paint()
  assert.equal(rail.style.transform,'translate3d(-180px,0,0)')
  assert.equal(handle.style.transform,rail.style.transform)
  assert.equal(shade.style.opacity,'0.25')
  assert.equal(root.style['--drag-x'],undefined)
  assert.ok(root.attrs.has('data-tracking'))
  menu.move(170)
  menu.stop()
  assert.equal(queue.size,0)
  assert.equal(root.attrs.size,0)
  assert.equal(rail.style.transform,undefined)
  assert.equal(handle.style.transform,undefined)
  assert.equal(shade.style.opacity,undefined)
  const swipe=swipePreview(root as unknown as HTMLElement,message as unknown as HTMLElement,false)
  swipe.move(-32)
  paint()
  assert.ok(message.attrs.has('data-swiping'))
  assert.ok(parseFloat(message.style['--swipe-x'])<0)
  swipe.stop()
  assert.equal(message.attrs.size,0)
  assert.equal(message.style['--swipe-x'],undefined)
})
