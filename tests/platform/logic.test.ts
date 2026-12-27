import {test} from 'node:test'
import assert from 'node:assert/strict'
import {logic,postLogicJob,prepareLogic,type LogicJob} from '../../src/platform/logic.ts'

test('O núcleo pode tentar de novo após falha e compartilha apenas o módulo compilado',async t=>{
  const fail=t.mock.method(WebAssembly,'Module',function(){throw new WebAssembly.CompileError('bloqueado')})
  const rejected=prepareLogic()
  assert.equal(prepareLogic(),rejected)
  await assert.rejects(rejected,WebAssembly.CompileError)
  assert.equal(fail.mock.callCount(),1)
  fail.mock.restore()
  const first=prepareLogic()
  assert.equal(prepareLogic(),first)
  await first
  assert.equal(logic().unicode_fold('Ação'),'acao')
  const input={documents:['Pergunta','Histórico']}
  const messages:LogicJob<typeof input>[]=[]
  postLogicJob({postMessage(message){messages.push(structuredClone(message))}},input)
  assert.equal(messages.length,1)
  const {logicModule,...payload}=messages[0]
  assert(logicModule instanceof WebAssembly.Module)
  assert(WebAssembly.Module.exports(logicModule).some(e=>e.name==='unicode_fold'))
  assert.deepEqual(payload,input)
  assert.deepEqual(Object.keys(input),['documents'])
})

test('WebView sem clonagem de módulo recebe o pedido original e outros erros são propagados',()=>{
  logic()
  const seen:unknown[]=[]
  const job={query:'Consulta'}
  const extra=new WebAssembly.Module(new Uint8Array([0,97,115,109,1,0,0,0]))
  postLogicJob({postMessage(value){
    seen.push(value)
    if(value.logicModule)throw new DOMException('indisponível','DataCloneError')
  }},job,{searchModule:extra})
  assert.equal(seen.length,2)
  assert.equal((seen[0] as {searchModule:WebAssembly.Module}).searchModule,extra)
  assert.equal(seen[1],job)
  const fail=new DOMException('interrompido','AbortError')
  let calls=0
  assert.throws(()=>postLogicJob({postMessage(){calls++;throw fail}},job),error=>error===fail)
  assert.equal(calls,1)
})
