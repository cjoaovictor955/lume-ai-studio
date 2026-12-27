import {test} from 'node:test'
import assert from 'node:assert/strict'
import {textSize} from '../../src/chat/chat.ts'
import {textSizeTypeScript} from '../../src/chat/textSize.ts'
import {messageBytes,messageSize,messageTokens} from '../../src/chat/context.ts'
import type {Message} from '../../shared/types.ts'

test('Métrica UTF-16 preserva orçamento e peso em blocos, controles e pares incompletos',t=>{
  const instances=t.mock.method(WebAssembly,'Instance')
  textSize('pequeno 🚀')
  textSize('Ação\n'.repeat(10000))
  textSize('— Ação com travessão. '.repeat(5000))
  textSize('😀'.repeat(20000))
  assert.equal(instances.mock.callCount(),0)
  const alphabet=Array.from({length:65536},(_,i)=>String.fromCharCode(i)).join('')
  for(const text of [
    alphabet,alphabet.split('').reverse().join(''),
    '東'.repeat(16383)+'🚀🇧🇷','東'+'🍃'.repeat(35000)+'\udf00',
    'a'.repeat(2000)+'漢'.repeat(16384)+'\ud800',
    '漢字'.repeat(3)+'texto com espaços'.repeat(8000),
    '\0\n\t\u000b😀\u0301 … 中文 русский العربية'.repeat(5000),
  ])assert.deepEqual(textSize(text),textSizeTypeScript(text))
  assert.equal(instances.mock.callCount(),1)
})

test('O orçamento conjunto conserva tokens e bytes inclusive com texto, PDF e máscara',()=>{
  const messages:Message[]=[
    {role:'assistant',text:''},
    {role:'user',text:'Descrição em português 🚀',files:[]},
    {role:'user',text:'東京 🐈'.repeat(6000),files:[
      {name:'versão 1.txt',mime:'text/plain',data:'漢字\n'.repeat(3000)},
      {name:'relatório.pdf',mime:'application/pdf',data:'JVBERg=='},
      {name:'図.png',mime:'image/png',data:'iVBORw==',mask:'iVBORw=='},
    ]},
  ]
  for(const message of messages)
    assert.deepEqual(messageSize(message),{cost:messageTokens(message),bytes:messageBytes(message)})
})

test('Sem WebAssembly, entradas longas e prévias repetidas usam a regra original',async t=>{
  const blocked=t.mock.method(WebAssembly,'Module',function(){throw new WebAssembly.CompileError('bloqueado')})
  const path='../../src/chat/textSize.ts?blocked'
  const fallback:typeof import('../../src/chat/textSize.ts')=await import(path)
  for(const text of ['中文🚀'.repeat(5000),'中文'.repeat(6000)])
    assert.deepEqual(fallback.textSize(text),textSizeTypeScript(text))
  assert.equal(blocked.mock.callCount(),1)
})
