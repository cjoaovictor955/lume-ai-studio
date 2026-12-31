import assert from 'node:assert/strict'
import test from 'node:test'
import {IDBFactory} from 'fake-indexeddb'
import {getModel,withModel} from '../../shared/models.ts'
import type {ChatRequest,ChatEvent} from '../../shared/types.ts'
import {permission,permissionKey,references,runVcs} from '../../src/vcs/automation.ts'
import {connectMcp,documentFile,tool} from '../../src/vcs/extensions.ts'

const url='https://example.org/mcp'
const search={name:'buscar',inputSchema:{type:'object'},annotations:{readOnlyHint:true}}
const request:ChatRequest={...withModel(getModel()),vcs:{id:'a',name:'A',locked:false},messages:[{role:'user',text:'teste'}]}
const signal=new AbortController().signal
async function collect(send:(input:ChatRequest)=>AsyncGenerator<ChatEvent>,input=request){
  for await(const event of runVcs(input,'',signal,send))assert.notEqual(event.type,'error')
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
  const missingSchema=JSON.stringify([url,search.name,null,null,search.annotations])
  data.set(permissionKey('lume.mcp.1.a'),JSON.stringify(['{',invalid,missingSchema]))
  const fetch=t.mock.method(globalThis,'fetch',server(()=>({tools:[]})))
  await collect(async function*(input){
    assert.equal(input.capabilities,undefined)
    yield {type:'done'}
  })
  assert.equal(fetch.mock.callCount(),0)
})

test('MCP não inicia descoberta com autorização aninhada ou diferente do contrato gravado',async t=>{
  const data=device()
  const fetch=t.mock.method(globalThis,'fetch',server(()=>({tools:[search]})))
  const grant=permission(url,search)
  for(const value of [[grant],' '+grant]){
    data.set(permissionKey('lume.mcp.1.a'),JSON.stringify([value]))
    await collect(async function*(input){
      assert.equal(input.capabilities,undefined)
      yield {type:'done'}
    })
  }
  assert.equal(fetch.mock.callCount(),0)
})

test('Seleção automática exige uma lista de IDs e não aceita um trecho de texto',async()=>{
  const data=device()
  data.delete('lume.mcp.1.a')
  for(const kind of ['skills','plugins']){
    data.set('lume.vcs.1',JSON.stringify([{id:'a',docs:[],automate:true,[kind]:'outro-id'}]))
    data.set('lume.'+kind+'.1',JSON.stringify([{id:'id',name:'Restrita',text:'description: reservada'}]))
    await collect(async function*(input){
      assert.equal(input.capabilities,undefined)
      yield {type:'done'}
    })
  }
})

test('Permissão de Skill alterada para texto durante a rodada não autoriza o resultado',async()=>{
  const data=device()
  data.delete('lume.mcp.1.a')
  const agent={id:'a',docs:[],automate:true,skills:['s']}
  data.set('lume.skills.1',JSON.stringify([{id:'s',name:'Revisão',text:'instruções'}]))
  for(const change of [{automate:'false'},{skills:'outra-s'}]){
    data.set('lume.vcs.1',JSON.stringify([agent]))
    let sends=0
    await assert.rejects(collect(async function*(){
      if(++sends===1){
        yield {type:'invoke',name:'lume_skill_0',args:'{}'}
        data.set('lume.vcs.1',JSON.stringify([{...agent,...change}]))
      }
      yield {type:'done'}
    }),/revogada/)
    assert.equal(sends,1)
  }
})

test('Consulta automática exige permissões booleanas para enviar documentos e aprofundar',async t=>{
  const data=device()
  data.delete('lume.mcp.1.a')
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  t.after(()=>{Reflect.deleteProperty(globalThis,'indexedDB')})
  await documentFile('','doc',new File(['teste'],'restrito.txt'))
  const vcs={...request.vcs!,automatic:true,retrieve:true}
  const agent={...vcs,docs:[{id:'doc',name:'restrito.txt'}],deep:true}
  for(const flag of ['automatic','retrieve','deep']){
    data.set('lume.vcs.1',JSON.stringify([{...agent,[flag]:'false'}]))
    await assert.rejects(references('',{...request,vcs},'teste',signal,1000,1000,0),/Reaplique/)
  }
})

test('Plugin remove linhas repetidas e ordena com quebras Windows e Mac',()=>{
  const json='{"name":"Lista","steps":["unique","sort"]}'
  assert.equal(tool(json,'z\r\na\ra\nz').output,'a\nz')
})

test('Revalida referências automáticas após descobrir o MCP e antes de cada rodada',async t=>{
  const data=device()
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  t.after(()=>{Reflect.deleteProperty(globalThis,'indexedDB')})
  const docs=[{id:'arquivo',name:'pessoal.txt'}]
  const vcs={...request.vcs!,automatic:true,retrieve:true}
  const save=(automatic:boolean)=>data.set('lume.vcs.1',JSON.stringify([{...vcs,docs,automatic}]))
  await documentFile('','arquivo',new File(['trecho reservado'],'pessoal.txt'))
  let stage=''
  t.mock.method(globalThis,'fetch',server(()=>{
    if(stage==='list')save(false)
    return {tools:[search]}
  },()=>save(false)))
  for(stage of ['list','call']){
    save(true)
    const {files}=await references('',{...request,vcs},'trecho',signal)
    assert.deepEqual(files.map(f=>f.data),['trecho reservado'])
    const input={...request,vcs,messages:[{...request.messages[0],files}]}
    let sends=0
    async function* send():AsyncGenerator<ChatEvent>{
      if(++sends===1)yield {type:'invoke',name:'lume_mcp_0',args:'{}'}
      yield {type:'done'}
    }
    await assert.rejects(collect(send,input),/Reaplique/)
    assert.equal(sends,stage==='list'?0:1)
  }
})

test('Não oferece a descrição de uma Skill revogada durante a descoberta MCP',async t=>{
  const data=device()
  data.set('lume.vcs.1',JSON.stringify([{id:'a',docs:[],automate:true,skills:['s']}]))
  data.set('lume.skills.1',JSON.stringify([{id:'s',name:'Revisão',text:'description: instruções privadas'}]))
  t.mock.method(globalThis,'fetch',server(()=>{
    data.set('lume.skills.1','[]')
    return {tools:[search]}
  }))
  let sends=0
  await assert.rejects(collect(async function*(){sends++;yield {type:'done'}}),/revogada/)
  assert.equal(sends,0)
})

test('Zerar ações ou rodadas durante a descoberta MCP preserva o chat sem oferecer ferramentas',async t=>{
  const data=device()
  let limit=''
  t.mock.method(globalThis,'fetch',server(()=>{
    data.set('lume.vcs.1',JSON.stringify([{id:'a',docs:[],[limit]:0}]))
    return {tools:[search]}
  }))
  let sends=0
  for(limit of ['actionLimit','roundLimit']){
    data.set('lume.vcs.1',JSON.stringify([{id:'a',docs:[]}]))
    await collect(async function*(input){
      assert.equal(input.capabilities,undefined)
      sends++
      yield {type:'done'}
    })
  }
  assert.equal(sends,2)
})

test('Índice de uma biblioteca grande aceita consultar a próxima página',async()=>{
  const data=device()
  data.delete('lume.mcp.1.a')
  const vcs={...request.vcs!,automatic:true,retrieve:true}
  const docs=Array.from({length:52},(_,i)=>({id:String(i),name:'documento-'+(i+1)+'.txt'}))
  data.set('lume.vcs.1',JSON.stringify([{...vcs,docs,deep:true,actionLimit:2}]))
  let sends=0
  async function* send(input:ChatRequest):AsyncGenerator<ChatEvent>{
    const files=input.messages[0].files??[]
    if(sends===1)assert.equal(files[0].data.split('\n').length,50)
    if(sends===2){
      assert.equal(input.capabilities,undefined)
      assert.equal(files[1].data,'51 documento-51.txt\n52 documento-52.txt')
    }else{
      const index=input.capabilities?.find(c=>c.name.startsWith('lume_catalog_'))
      assert.ok(index)
      yield {type:'invoke',name:index.name,args:JSON.stringify({inicio:sends*50+1})}
    }
    sends++
    yield {type:'done'}
  }
  await collect(send,{...request,vcs})
  assert.equal(sends,3)
})

test('Índice e consulta de documentos rejeitam seletores inválidos sem ampliar a consulta',async()=>{
  const data=device()
  data.delete('lume.mcp.1.a')
  const vcs={...request.vcs!,automatic:true,retrieve:true}
  const docs=Array.from({length:52},(_,i)=>({id:String(i),name:'documento-'+(i+1)+'.txt'}))
  data.set('lume.vcs.1',JSON.stringify([{...vcs,docs,deep:true}]))
  for(const [kind,args] of [['document',{arquivo:true,busca:''}],['document',{arquivo:[1],busca:''}],
    ['catalog',{inicio:0}],['catalog',{busca:false}]] as const){
    let sends=0
    await assert.rejects(collect(async function*(input){
      if(++sends===1){
        const action=input.capabilities?.find(c=>c.name.startsWith('lume_'+kind+'_'))
        assert.ok(action)
        yield {type:'invoke',name:action.name,args:JSON.stringify(args)}
      }
      yield {type:'done'}
    },{...request,vcs}),/Consulta inválida/)
    assert.equal(sends,1)
  }
})

test('Repetir uma consulta MCP não descarta outros argumentos no mesmo lote',async t=>{
  device()
  let calls=0,sends=0
  t.mock.method(globalThis,'fetch',server(()=>({tools:[search]}),()=>{calls++}))
  await collect(async function*(input){
    if(++sends===1){
      const name=input.capabilities![0].name
      for(const page of [1,1,2])yield {type:'invoke',name,args:JSON.stringify({page})}
    }else assert.equal(input.messages[0].files?.length,2)
    yield {type:'done'}
  })
  assert.equal(calls,2)
  assert.equal(sends,2)
})
