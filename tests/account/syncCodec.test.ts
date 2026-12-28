import assert from 'node:assert/strict'
import test,{type TestContext} from 'node:test'
import {syncCodec} from '../../native/modules.ts'
import {decodeBytes} from '../../src/account/syncCodec.ts'

function withoutNativeDecoder(t:TestContext){
  const original=Object.getOwnPropertyDescriptor(Uint8Array,'fromBase64')
  if(!original)return
  Object.defineProperty(Uint8Array,'fromBase64',{configurable:true,value:undefined})
  t.after(()=>{Object.defineProperty(Uint8Array,'fromBase64',original)})
}

test('Drive restaura cada byte, inclusive no limite entre blocos e no preenchimento final',t=>{
  withoutNativeDecoder(t)
  const bytes=new Uint8Array(6*1024*1024)
  for(let i=0;i<bytes.length;i++)bytes[i]=(i*31+i%17)&255
  const instances=t.mock.method(WebAssembly,'Instance')
  for(const size of [0,1,2,3,3071,3072,3073,49150,49151,49152,49153,49154,98306,bytes.length]){
    const part=bytes.subarray(0,size)
    const restored=decodeBytes(Buffer.from(part).toString('base64'))
    assert.deepEqual(restored,part)
    assert.equal(restored.buffer.byteLength,size)
  }
  assert.equal(instances.mock.callCount(),1)
})

test('Drive mantém a aceitação e os erros de atob mesmo na fronteira de blocos',()=>{
  const full='YWJj'.repeat(16384)
  for(const data of [full+'Zg',full+'Zh==',full+'AAA',full+' \n\t\rZg==',full+'\f   ']){
    assert.deepEqual(decodeBytes(data),Uint8Array.from(atob(data),c=>c.charCodeAt(0)))
  }
  for(const data of [full+'A',full+'A===',full+'Zg=A',full+'ÁABC',full+'🔥==',
    full+'-___',full+'\0ABC',full.slice(0,-2)+'==AAAA']){
    assert.throws(()=>decodeBytes(data),{name:'InvalidCharacterError'})
  }
})

test('Base64 de entrada recusa comprimentos inválidos no módulo Rust',()=>{
  const {capacity,decode}=new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(syncCodec,'base64'))).exports
  assert.ok(typeof capacity==='function' && typeof decode==='function')
  for(const count of [-1,1,capacity()/3*4+1,capacity()/3*4+4])assert.equal(decode(count),0)
})

test('Buffers reutilizados não retêm documentos após a leitura ou uma falha',async t=>{
  withoutNativeDecoder(t)
  const instances=t.mock.method(WebAssembly,'Instance')
  const path='../../src/account/syncCodec.ts?cleanup'
  const codec:typeof import('../../src/account/syncCodec.ts')=await import(path)
  const chunk='/wAB'.repeat(16384)
  codec.decodeBytes(chunk)
  const instance=instances.mock.calls[0].result
  assert.ok(instance instanceof WebAssembly.Instance)
  const {memory,INPUT,OUTPUT,capacity}=instance.exports
  assert.ok(memory instanceof WebAssembly.Memory && INPUT instanceof WebAssembly.Global &&
    OUTPUT instanceof WebAssembly.Global && typeof capacity==='function')
  const bytes=new Uint8Array(memory.buffer,Number(INPUT.value),capacity())
  const text=new Uint8Array(memory.buffer,Number(OUTPUT.value),capacity()/3*4)
  assert.ok(!bytes.some(Boolean) && !text.some(Boolean))
  assert.throws(()=>codec.decodeBytes(chunk+'!!!!'),{name:'InvalidCharacterError'})
  assert.ok(!bytes.some(Boolean) && !text.some(Boolean))
  assert.equal(instances.mock.callCount(),1)
})

test('Drive decodifica arquivos se a compilação Wasm for bloqueada',async t=>{
  withoutNativeDecoder(t)
  const blocked=t.mock.method(WebAssembly,'Module',function(){throw new WebAssembly.CompileError('blocked')})
  const path='../../src/account/syncCodec.ts?blocked'
  const fallback:typeof import('../../src/account/syncCodec.ts')=await import(path)
  const bytes=Uint8Array.from({length:49153},(_,i)=>i&255)
  assert.deepEqual(fallback.decodeBytes(Buffer.from(bytes).toString('base64')),bytes)
  assert.throws(()=>fallback.decodeBytes('!!!!'.repeat(16384)),{name:'InvalidCharacterError'})
  assert.equal(blocked.mock.callCount(),1)
})
