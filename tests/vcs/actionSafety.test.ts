import assert from 'node:assert/strict'
import test from 'node:test'
import {getModel,withModel} from '../../shared/models.ts'
import type {ChatRequest,ChatEvent} from '../../shared/types.ts'
import {permission,permissionKey,runVcs} from '../../src/vcs/automation.ts'
import {connectMcp,tool} from '../../src/vcs/extensions.ts'

const url='https://example.org/mcp'
const search={name:'buscar',inputSchema:{type:'object'},annotations:{readOnlyHint:true}}
const request:ChatRequest={...withModel(getModel()),vcs:{id:'a',name:'A',locked:false},messages:[{role:'user',text:'teste'}]}
const signal=new AbortController().signal
async function collect(send:(input:ChatRequest)=>AsyncGenerator<ChatEvent>){
  for await(const event of runVcs(request,'',signal,send))assert.notEqual(event.type,'error')
}
function device(){
  const data=new Map<string,string>()
  Object.defineProperty(globalThis,'localStorage',{value:{getItem:(key:string)=>data.get(key)??null},configurable:true})
  data.set('lume.vcs.1',JSON.stringify([{id:'a',docs:[]}]))
  data.set('lume.mcp.1.a',url)
  data.set(permissionKey('lume.mcp.1.a'),JSON.stringify([permission(url,search)]))
  return data
}
function server(page:(cursor?:string)=>object,call:()=>void=()=>assert.fail('unexpected tools/call')){
  return async (_url:string,init:RequestInit)=>{
    const {id,method,params}=JSON.parse(String(init.body))
    if(!id)return new Response(null,{status:202})
    if(method==='tools/call')call()
    const result=method==='initialize'?{protocolVersion:'2025-11-25'}:
      method==='tools/list'?page(params.cursor):{content:['private']}
    return Response.json({jsonrpc:'2.0',id,result})
  }
}

test('MCP descobre páginas e oferece só a ferramenta autorizada pelo contrato exato',async t=>{
  device()
  const cursors:(string|undefined)[]=[]
  t.mock.method(globalThis,'fetch',server(cursor=>{
    cursors.push(cursor)
    return cursor?{tools:[search]}:{tools:[{...search,name:'outra'}],nextCursor:'opaque+/='}
  }))
  async function* send(input:ChatRequest):AsyncGenerator<ChatEvent>{
    assert.equal(input.capabilities?.length,1)
    assert.match(input.capabilities[0].description,/buscar/)
    yield {type:'done'}
  }
  await collect(send)
  assert.deepEqual(cursors,[undefined,'opaque+/='])
})

test('MCP rejeita cursores cíclicos e ferramentas ambíguas entre páginas',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',server(()=>({tools:[],nextCursor:'a'})))
  await assert.rejects(connectMcp(url,signal),/cursor/i)
  assert.equal(fetch.mock.callCount(),4)
  fetch.mock.mockImplementation(server(cursor=>({tools:[search],nextCursor:cursor?undefined:'a'})))
  await assert.rejects(connectMcp(url,signal),/duplicado/)
})

test('Chat respeita limite reduzido antes da execução e antes de entregar resultado MCP',async t=>{
  const data=device()
  let calls=0
  const disable=()=>data.set('lume.vcs.1',JSON.stringify([{id:'a',docs:[],actionLimit:0}]))
  t.mock.method(globalThis,'fetch',server(()=>({tools:[search]}),()=>{calls++;disable()}))
  for(const before of [true,false]){
    data.set('lume.vcs.1',JSON.stringify([{id:'a',docs:[]}]))
    let sends=0
    async function* send():AsyncGenerator<ChatEvent>{
      if(++sends===1){
        yield {type:'invoke',name:'lume_mcp_0',args:'{}'}
        if(before)disable()
      }
      yield {type:'done'}
    }
    await assert.rejects(collect(send),/limites/i)
    assert.equal(sends,1)
    assert.equal(calls,before?0:1)
  }
})

test('Revogar uma Skill durante outra ação impede enviar seu resultado pendente',async t=>{
  const data=device()
  const save=(automate:boolean)=>data.set('lume.vcs.1',JSON.stringify([{id:'a',docs:[],automate,skills:['s']}]))
  save(true)
  data.set('lume.skills.1',JSON.stringify([{id:'s',name:'Skill',text:'private'}]))
  t.mock.method(globalThis,'fetch',server(()=>({tools:[search]}),()=>save(false)))
  let sends=0
  await assert.rejects(collect(async function*(){
    if(++sends===1){
      yield {type:'invoke',name:'lume_skill_0',args:'{}'}
      yield {type:'invoke',name:'lume_mcp_1',args:'{}'}
    }
    yield {type:'done'}
  }),/revogada/)
  assert.equal(sends,1)
})

test('Autorizações inválidas ou conflitantes não iniciam uma conexão MCP',async t=>{
  const data=device()
  const invalid=JSON.stringify([url,search.name,null,search.inputSchema,{readOnlyHint:true,destructiveHint:'true'}])
  data.set(permissionKey('lume.mcp.1.a'),JSON.stringify(['{',invalid]))
  const fetch=t.mock.method(globalThis,'fetch',server(()=>({tools:[]})))
  await collect(async function*(input){
    assert.equal(input.capabilities,undefined)
    yield {type:'done'}
  })
  assert.equal(fetch.mock.callCount(),0)
})

test('Plugin remove linhas repetidas e ordena com quebras Windows e Mac',()=>{
  const json='{"name":"Lista","steps":["unique","sort"]}'
  assert.equal(tool(json,'z\r\na\ra\nz').output,'a\nz')
})
