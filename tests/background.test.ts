import assert from 'node:assert/strict'
import test from 'node:test'
import {replyTask,checkpoints} from '../src/replyTask.ts'
import {dragOffset} from '../src/useSwipes.ts'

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
