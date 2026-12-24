import test from 'node:test'
import assert from 'node:assert/strict'
import {passages,tool,artifacts,connectMcp,documentFile} from '../../src/vcs/extensions.ts'
import {getModel,withModel} from '../../shared/models.ts'
import {prepare} from '../../src/chat/context.ts'
import {newAnswer} from '../../src/chat/chat.ts'
import {openrouter} from '../../server/providers/compatible.ts'
import {profilePlan,validateProfile} from '../../src/account/profile.ts'
import {IDBFactory} from 'fake-indexeddb'

test('VCS mantém sistema vazio ou literal mesmo na rolagem e restaura trava',()=>{
  for(const system of ['', '  linha 1\nlinha 2  ']) {
    const model=getModel()
    const s=withModel(model,{...withModel(model),system,vcs:{id:'a',name:'teste',locked:true},rolling:true})
    const turn={prompt:{role:'user' as const,text:'a'.repeat(5000)},answer:newAnswer(model.id)}
    const plan=prepare([turn],s,{role:'user',text:'Teste'},200)
    assert.equal(plan.omitted,1)
    assert.equal(plan.system,system)
    assert.ok(s.vcs?.locked)
  }
})
test('OpenRouter recebe os valores explícitos sem acrescentar instruções',async t=>{
  const settings=withModel(getModel('@openrouter:teste/modelo'))
  const mock=t.mock.method(globalThis,'fetch',async (_url:string,_init:RequestInit)=>new Response('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',{headers:{'Content-Type':'text/event-stream'}}))
  for await (const e of openrouter({...settings,topP:0.4,temperature:0,repetition:1.12,messages:[{role:'user',text:'oi'}]},'fixture',new AbortController().signal)) assert.notEqual(e.type,'error')
  const body=JSON.parse(String(mock.mock.calls[0].arguments[1]?.body))
  assert.equal(body.top_p,0.4);assert.equal(body.temperature,0);assert.equal(body.repetition_penalty,1.12)
  assert.deepEqual(body.messages.map((m:{role:string})=>m.role),['user'])
})
test('Documentos locais, busca no fim de arquivo grande e isolamento',async()=>{
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  const doc=new File(['x'.repeat(4000000)+' Teclado mecânico'],'teste.txt')
  await documentFile('.1','abc',doc)
  assert.equal(await documentFile('.2','abc'),undefined)
  const saved=await documentFile('.1','abc')
  const found=await passages(saved!,'mecanico',new AbortController().signal)
  assert.match(found[0],/Teclado/)
  await assert.rejects(passages(doc,'',AbortSignal.abort()))
  await documentFile('.1','abc',null)
  assert.equal(await documentFile('.1','abc'),undefined)
})
test('Plugins transformam texto sem executar scripts e artefatos preservam código',()=>{
  assert.equal(tool('{"name":"linhas","steps":["trim","unique","sort",{"template":"{{rascunho}}!"}]}',' b\na\nb ').output,'a\nb!')
  assert.throws(()=>tool('{"name":"x","steps":["eval"]}',''))
  assert.equal(artifacts(['texto\n```js\nalert(1)\n```'])[0].text,'alert(1)\n')
})
test('MCP usa JSON, SSE, sessão e apenas argumentos explícitos',async t=>{
  const calls:string[]=[]
  t.mock.method(globalThis,'fetch',async (_url:string,init:RequestInit)=>{
    const {id,method,params}=JSON.parse(String(init.body));calls.push(method)
    assert.equal(init.credentials,'omit')
    if(method==='initialize')return Response.json({id,jsonrpc:'2.0',result:{protocolVersion:'2025-11-25'}},{headers:{'Mcp-Session-Id':'teste'}})
    assert.equal(new Headers(init.headers).get('Mcp-Session-Id'),'teste')
    if(!id)return new Response(null,{status:202})
    if(method==='tools/list') return Response.json({id,jsonrpc:'2.0',result:{tools:[{name:'exemplo',inputSchema:{}}]}})
    assert.deepEqual(params,{name:'exemplo',arguments:{x:1}})
    return new Response('data: '+JSON.stringify({id,jsonrpc:'2.0',result:{content:['abc']}})+'\r\n\r\n',{headers:{'Content-Type':'text/event-stream'}})
  })
  const client=await connectMcp('https://example.org/mcp',new AbortController().signal)
  assert.equal(calls.length,3)
  assert.match(await client.call(client.tools[0].name,'{"x":1}'),/abc/)
  await assert.rejects(connectMcp('https://example.org/?secret=x',new AbortController().signal))
  assert.equal(calls.length,4)
})
test('Perfil recusa chaves e preserva prompts concorrentes',async()=>{
  assert.throws(()=>validateProfile({token:'x'}))
  const map=new Map<string,string>()
  const store={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>map.set(k,v)}
  const prompt={id:'p',text:'base',title:'P'}
  const key='lume.prompts.1.42'
  map.set(key,JSON.stringify([prompt]))
  const first=await profilePlan(store,'.42',[],{},new Set())
  first.commit()
  map.set(key,JSON.stringify([{...prompt,text:'A'}]))
  const plan=await profilePlan(store,'.42',[],{'prompts.1/p':JSON.stringify({...prompt,text:'B'})},new Set())
  assert.equal(plan.copies,1)
  plan.commit()
  assert.deepEqual(JSON.parse(map.get(key)!).map((p:{text:string})=>p.text),['A','B'])
  const race=await profilePlan(store,'.42',[],plan.rows,new Set())
  map.set(key,'[]')
  assert.throws(race.commit,/alterado/)
})
