import test from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {getModel,withModel} from '../../shared/models.ts'
import type {ChatEvent,ChatRequest} from '../../shared/types.ts'
import {permission,permissionKey,runVcs,references} from '../../src/vcs/automation.ts'
import {applyEvent,newAnswer,usageTable} from '../../src/chat/chat.ts'
import {messageSize} from '../../src/chat/context.ts'
import {documentFile} from '../../src/vcs/extensions.ts'
import {syncDocuments} from '../../src/account/sync.ts'
import {groq} from '../../server/providers/groq.ts'
import {openai} from '../../server/providers/openai.ts'
import {gemini} from '../../server/providers/gemini.ts'
import {anthropic} from '../../server/providers/anthropic.ts'
import {importPreferences} from '../../src/account/profile.ts'

function device() {
  const map=new Map<string,string>()
  const store={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>map.set(k,v)}
  Object.defineProperty(globalThis,'localStorage',{value:store,configurable:true})
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  return store
}

test('Drive privado restaura partes com senha em outro dispositivo sem publicar uma cópia truncada',async t=>{
  const entries=new Map<string,{id:string,bytes:Buffer}>()
  const account={id:'42',token:'fixture',pass:'senha de testes',expires:Date.now()+600000}
  const id=crypto.randomUUID()
  const rows={'vcs.1/a':JSON.stringify({docs:[{id,name:'a.pdf'}]})}
  const mock=t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    const u=new URL(url)
    if(init.method==='POST') {
      const data=Buffer.from(await (init.body as Blob).arrayBuffer())
      const first=data.indexOf('\r\n\r\n')+4
      const meta=JSON.parse(data.subarray(first,data.indexOf('\r\n',first)).toString())
      assert.deepEqual(meta.parents,['appDataFolder'])
      const start=data.indexOf('\r\n\r\n',first)+4
      const bytes=data.subarray(start,data.lastIndexOf('\r\n--'))
      entries.set(meta.name,{id:'file'+entries.size,bytes})
      return Response.json({})
    }
    if(u.searchParams.has('q')){
      assert.equal(u.searchParams.get('spaces'),'appDataFolder')
      const file=entries.get(u.searchParams.get('q')!.split("'")[1])
      return Response.json({files:file?[{id:file.id,size:file.bytes.length,version:'1'}]:[]})
    }
    const file=[...entries.values()].find(e=>u.pathname.endsWith('/'+e.id))!
    return new Response(new Uint8Array(file.bytes))
  })
  const first=device()
  assert.equal(await syncDocuments(account,first,rows),1)
  const file=new File([new Uint8Array(6*1024*1024),'!'],'a.pdf',{type:'application/pdf'})
  await documentFile('.42',id,file)
  assert.equal(await syncDocuments(account,first,rows),0)
  assert.deepEqual([...entries.keys()].map(k=>k.slice(-5)),['1.enc','0.enc'])
  const count=mock.mock.callCount()
  await syncDocuments(account,first,rows)
  assert.equal(mock.mock.callCount(),count)
  assert.equal(await syncDocuments(account,device(),rows),0)
  const restored=await documentFile('.42',id)
  assert.equal(restored?.type,file.type)
  assert.deepEqual(await restored!.arrayBuffer(),await file.arrayBuffer())
  const last=[...entries.values()][0]
  last.bytes[35]^=1
  await assert.rejects(syncDocuments(account,device(),rows),/danificado/)
  assert.equal(await documentFile('.42',id),undefined)
})

const request:ChatRequest={...withModel(getModel('qwen/qwen3.8-27b')),system:'  literal\n',
  vcs:{name:'A',locked:false,id:'a'},messages:[{role:'user',text:'teste'}]}
const events=async (send:(input:ChatRequest,signal:AbortSignal)=>AsyncGenerator<ChatEvent>,signal=new AbortController().signal)=>{
  const output:ChatEvent[]=[]
  for await(const e of runVcs(request,'',signal,send))output.push(e)
  return output
}
test('VCS separa trechos do texto, arquivos ausentes e cancelamento',async()=>{
  const store=device()
  store.setItem('lume.vcs.1',JSON.stringify([{id:'a',docs:[{id:'1',name:'a.txt'},{id:'2',name:'b.pdf'}]}]))
  await documentFile('','1',new File(['semente azul'],'a.txt'))
  const result=await references('',request,'azul',new AbortController().signal)
  assert.match(result.files[0].data,/semente azul/)
  assert.match(result.notes[0],/b.pdf.*pendente/)
  await assert.rejects(references('',request,'azul',AbortSignal.abort()),/aborted/i)
})
test('A prévia inicial ignora espaços isolados e conserva literalmente os trechos úteis',async()=>{
  const store=device()
  const docs=[{id:'1',name:'branco.txt'},{id:'2',name:'notas.txt'}]
  store.setItem('lume.vcs.1',JSON.stringify([{id:'a',docs}]))
  const text='  Notas\n\t'
  await documentFile('','1',new File([' \t\n'.repeat(4000)],'branco.txt'))
  await documentFile('','2',new File([text],'notas.txt'))
  for(const query of ['','ausente']){
    const {files}=await references('',request,query,new AbortController().signal)
    assert.equal(files.length,1)
    assert.equal(files[0].data,text)
  }
})
test('Uma referência grande demais não descarta trechos menores que já cabiam',async()=>{
  const store=device()
  const docs=[{id:'1',name:'curto.txt'},{id:'2',name:'azul.txt'}]
  await documentFile('','1',new File(['céu azul'],'curto.txt'))
  await documentFile('','2',new File(['azul ','x'.repeat(2000)],'azul.txt'))
  for(const order of [docs,docs.slice().reverse()]){
    store.setItem('lume.vcs.1',JSON.stringify([{id:'a',docs:order}]))
    for(const [tokens,bytes] of [[100,5000],[5000,60]]){
      const r=await references('',request,'azul',new AbortController().signal,tokens,bytes)
      assert.deepEqual(r.files.map(f=>f.data),['céu azul'])
      assert.equal(r.notes.length,1)
      assert.match(r.notes[0],/azul.txt/)
    }
  }
})
test('Uma conversa antiga não pode enviar automaticamente documentos após revogação',async()=>{
  const store=device()
  const input={...request,vcs:{...request.vcs!,automatic:true,retrieve:true}}
  const docs=[{id:'1',name:'arquivo.txt'}]
  await documentFile('','1',new File(['conteúdo privado'],'arquivo.txt'))
  const save=(automatic:boolean,retrieve:boolean)=>store.setItem('lume.vcs.1',JSON.stringify([{id:'a',docs,automatic,retrieve}]))
  const query=()=>references('',input,'privado',new AbortController().signal)
  save(true,true)
  assert.equal((await query()).files.length,1)
  save(false,true)
  await assert.rejects(query(),/Reaplique/)
  save(false,false)
  await assert.rejects(query(),/Reaplique/)
  save(true,true)
  const reading=query()
  save(false,true)
  await assert.rejects(reading,/Reaplique/)
})
test('A autorização de uma Skill é verificada novamente após a transmissão do modelo',async()=>{
  const store=device()
  const save=(automate:boolean)=>store.setItem('lume.vcs.1',JSON.stringify([{id:'a',docs:[],automate,skills:['s']}]))
  save(true)
  store.setItem('lume.skills.1',JSON.stringify([{id:'s',name:'Revisão',text:'regra privada'}]))
  let sends=0
  await assert.rejects(events(async function*(input){
    sends++
    if(input.capabilities)yield {type:'invoke',name:input.capabilities[0].name,args:'{}'}
    save(false)
    yield {type:'done'}
  }),/revogada/)
  assert.equal(sends,1)
})
test('VCS inclui nomes de arquivos e ferramentas na margem antes de enviar a amostra',async()=>{
  const store=device()
  store.setItem('lume.vcs.1',JSON.stringify([{id:'a',docs:[],automate:true,skills:['s']}]))
  store.setItem('lume.skills.1',JSON.stringify([{id:'s',name:'Revisão',text:'Revise.'}]))
  const files=Array.from({length:3},()=>({mime:'text/plain' as const,name:'字'.repeat(80)+'.txt',data:'a'}))
  const limited={...request,maxTokens:getModel(request.model).context-200,
    messages:[{...request.messages[0],files}]}
  let sent=false
  const stream=runVcs(limited,'',new AbortController().signal,async function*(){
    sent=true
    yield {type:'done'}
  })
  await assert.rejects(stream.next(),/contexto das ferramentas/)
  assert.equal(sent,false)
})
test('VCS compacta só resultados e arredonda o texto dos anexos restantes uma vez',async()=>{
  const store=device()
  const skills=['A','B','C'].map(name=>({id:name,name,text:name.repeat(2101)}))
  store.setItem('lume.vcs.1',JSON.stringify([{id:'a',docs:[],automate:true,skills:skills.map(s=>s.id)}]))
  store.setItem('lume.skills.1',JSON.stringify(skills))
  const files=skills.slice(1).map(s=>({name:'Skill · '+s.name+'.txt',mime:'text/plain' as const,data:s.text}))
  const promptCost=messageSize({text:request.system}).cost+messageSize(request.messages[0]).cost+8
  const pairCost=messageSize({text:'',files}).cost
  assert.equal(pairCost+1,files.reduce((n,file)=>n+messageSize({text:'',files:[file]}).cost,0))
  for(const shortage of [0,1]){
    const input={...request,maxTokens:getModel(request.model).context-promptCost-pairCost+shortage}
    const sent:ChatRequest[]=[]
    const stream=runVcs(input,'',new AbortController().signal,async function*(turn){
      sent.push(turn)
      if(sent.length===1)for(const tool of turn.capabilities??[])yield {type:'invoke',name:tool.name,args:'{}'}
      yield {type:'done'}
    })
    const output:ChatEvent[]=[]
    for await(const event of stream)output.push(event)
    assert.equal(output.at(-1)?.type,'done')
    assert.equal(sent.length,2)
    assert.deepEqual(sent[1].messages,[{...input.messages[0],files:files.slice(shortage)}])
    assert.equal(input.messages[0].files,undefined)
  }
})
test('VCS valida a rodada inteira antes da primeira ação e mede argumentos em UTF-16',async()=>{
  const store=device()
  store.setItem('lume.vcs.1',JSON.stringify([{id:'a',docs:[],automate:true,skills:['s'],actionLimit:1}]))
  store.setItem('lume.skills.1',JSON.stringify([{id:'s',name:'Revisão',text:'Revise.'}]))
  const call={type:'invoke' as const,name:'lume_skill_0',args:'{}'}
  const max='{"x":"'+'😀'.repeat(32764)+'"}'
  assert.equal(max.length,65536)
  const send=(batch:ChatEvent[])=>async function*(input:ChatRequest):AsyncGenerator<ChatEvent>{
    if(input.capabilities)yield* batch
    yield {type:'done'}
  }
  const accepted=await events(send([...Array(7).fill(call),{...call,args:max}]))
  assert.equal(accepted.filter(e=>e.type==='activity' && e.label.startsWith('Consulta')).length,1)
  for(const [batch,error] of [
    [[call,{...call,args:'['}],/incompletos/],
    [[call,{...call,args:'null'}],/inválidos/],
    [[call,{...call,args:'[]'}],/inválidos/],
    [[call,{...call,args:max+' '}],/autorizada/],
    [Array(9).fill(call),/autorizada/]
  ] as const){
    const stream=runVcs(request,'',new AbortController().signal,send([...batch]))
    await assert.rejects(stream.next(),error)
  }
})
test('VCS interrompe o relógio de raciocínio durante a consulta e a espera pela rodada seguinte',async()=>{
  const store=device()
  store.setItem('lume.vcs.1',JSON.stringify([{id:'a',docs:[],automate:true,skills:['s']}]))
  store.setItem('lume.skills.1',JSON.stringify([{id:'s',name:'Revisão',text:'Revise.'}]))
  const result=await events(async function*(input){
    if(input.capabilities){
      yield {type:'summary',delta:'Consultar.'}
      yield {type:'invoke',name:input.capabilities[0].name,args:'{}'}
    }else{
      yield {type:'status',stage:'reasoning'}
      yield {type:'text',delta:'OK'}
    }
    yield {type:'done'}
  })
  assert.deepEqual(result.map(e=>e.type),['summary','activity','activity','status','text','done'])
  const times=[100,300,1500,2000,2300,2350]
  let answer=newAnswer(request.model)
  for(const [i,event] of result.entries()){
    answer=applyEvent(answer,event,times[i])
    if(event.type==='activity')assert.equal(answer.stage,undefined)
  }
  assert.equal(answer.reasoningMs,200+300)
  assert.equal(answer.summary,'Consultar.')
  assert.equal(answer.text,'OK')
})
test('VCS preserva a indicação de uso parcial mesmo que todas as rodadas tenham contagens',async()=>{
  const store=device()
  store.setItem('lume.vcs.1',JSON.stringify([{id:'a',docs:[],automate:true,skills:['s']}]))
  store.setItem('lume.skills.1',JSON.stringify([{id:'s',name:'Revisão',text:'Revise.'}]))
  const result=await events(async function*(input){
    yield {type:'usage',input:10,output:5,costUsd:.02}
    if(input.capabilities)yield {type:'invoke',name:input.capabilities[0].name,args:'{}'}
    else yield {type:'text',delta:'OK'}
    yield {type:'done',partialUsage:!!input.capabilities}
  })
  assert.deepEqual(result.at(-1),{type:'done',partialUsage:true})
  assert.deepEqual(result.filter(e=>e.type==='usage').map(e=>e.costUsd),[.02,.02])
})
test('VCS marca totais parciais se faltar o uso da primeira ou da última rodada',async()=>{
  const store=device()
  store.setItem('lume.vcs.1',JSON.stringify([{id:'a',docs:[],automate:true,skills:['s']}]))
  store.setItem('lume.skills.1',JSON.stringify([{id:'s',name:'Revisão',text:'Revise.'}]))
  for(const missing of [0,1,-1]){
    const result=await events(async function*(input){
      const round=input.capabilities?0:1
      if(round!==missing)yield {type:'usage',input:10,output:5,cached:2,reasoning:1}
      if(input.capabilities)yield {type:'invoke',name:input.capabilities[0].name,args:'{}'}
      else yield {type:'text',delta:'OK'}
      yield {type:'done'}
    })
    const answer=result.reduce((a,event)=>applyEvent(a,event,1),newAnswer(request.model))
    const table=usageTable([{prompt:request.messages[0],answer}])
    assert.equal(table.partial,missing!==-1)
    assert.deepEqual(table.last,missing===-1
      ? {input:'20',output:'10',cached:'4',reasoning:'2'}
      : {input:'10*',output:'5*',cached:'2*',reasoning:'1*'})
  }
})
test('Groq em fluxo usa uma Skill e um plugin, sem alterar histórico ou sistema',async t=>{
  const store=device()
  store.setItem('lume.vcs.1',JSON.stringify([{id:'a',docs:[],automate:true,plugins:['p'],skills:['s']}]))
  store.setItem('lume.skills.1',JSON.stringify([{id:'s',name:'Revisão',text:'Revise a ortografia.'}]))
  store.setItem('lume.plugins.1',JSON.stringify([{id:'p',name:'Linhas',text:'{"name":"Linhas","steps":["sort"]}'}]))
  const requests:ChatRequest[]=[]
  t.mock.method(globalThis,'fetch',async (_url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body))
    assert.equal(body.messages[0].content,request.system)
    const chunks=body.tools?[
      {delta:{tool_calls:[{index:0,function:{name:'lume_skill_0',arguments:'{}'}},
        {index:1,function:{name:'lume_plugin_1',arguments:'{"text":'}}]}},
      {delta:{tool_calls:[{index:1,function:{arguments:'"z\\na"}'}}]},finish_reason:'tool_calls'}
    ]:[{delta:{content:'Concluído'},finish_reason:'stop'}]
    return new Response(chunks.map(c=>'data: '+JSON.stringify({choices:[c]})+'\n\n').join('')+'data: [DONE]\n\n',
      {headers:{'Content-Type':'text/event-stream'}})
  })
  const result=await events(async function*(input,signal){requests.push(input);yield* groq(input,'fixture',signal)})
  assert.equal(requests.length,2)
  assert.equal(requests[0].capabilities?.length,2)
  assert.equal(requests[1].capabilities,undefined)
  assert.deepEqual(requests[1].messages[0].files?.map(f=>f.data),['Revise a ortografia.','a\nz'])
  assert.equal(request.messages[0].files,undefined)
  assert.deepEqual(result.slice(-2),[{type:'text',delta:'Concluído'},{type:'done'}])
})
test('MCP exige permissão local idêntica e chamada completa antes de executar',async t=>{
  const store=device()
  const url='https://example.org/mcp',key='lume.mcp.1.a'
  store.setItem('lume.vcs.1',JSON.stringify([{id:'a',docs:[]}]))
  store.setItem(key,url)
  const tool={name:'buscar',inputSchema:{type:'object'},annotations:{readOnlyHint:true}}
  const write={...tool,name:'escrever',annotations:{readOnlyHint:true,destructiveHint:true}}
  const allow=(values:string[])=>store.setItem(permissionKey(key),JSON.stringify(values))
  const grant=permission(url,tool)
  allow([grant,permission(url,write)])
  let calls=0
  t.mock.method(globalThis,'fetch',async (_url:string,init:RequestInit)=>{
    const {id,method,params}=JSON.parse(String(init.body))
    if(!id)return new Response(null,{status:202})
    if(method==='tools/call'){calls++;assert.deepEqual(params,{name:'buscar',arguments:{x:1}})}
    const result=method==='initialize'?{protocolVersion:'2025-11-25'}:method==='tools/list'?{tools:[tool,write]}:{content:['resultado']}
    return Response.json({id,jsonrpc:'2.0',result})
  })
  const call={type:'invoke' as const,name:'lume_mcp_0',args:'{"x":1}'}
  await assert.rejects(events(async function*(){yield call}),/interrompida/)
  await assert.rejects(events(async function*(){yield {...call,args:'{'};yield {type:'done'}}),/incompletos/)
  await assert.rejects(events(async function*(){yield {...call,name:'lume_mcp_1'};yield {type:'done'}}),/autorizada/)
  await assert.rejects(events(async function*(){yield call;allow([]);yield {type:'done'}}),/revogada/)
  allow([permission(url,{...tool,description:'antiga'})])
  await assert.rejects(events(async function*(){yield call;yield {type:'done'}}),/autorizada/)
  assert.equal(calls,0)
  allow([grant])
  await events(async function*(input){
    if(input.capabilities){assert.equal(input.capabilities.length,1);yield call}
    else {assert.match(input.messages[0].files![0].data,/resultado/);yield {type:'text',delta:'ok'}}
    yield {type:'done'}
  })
  assert.equal(calls,1)
})

test('Importação explícita inclui originais e preserva permissões locais separadas',async()=>{
  const store=device(),id=crypto.randomUUID()
  const agent={id:'a',name:'Teste',docs:[{id,name:'a.txt'}],settings:withModel(getModel())}
  store.setItem('lume.vcs.1',JSON.stringify([agent]))
  store.setItem('lume.mcp.1.a','https://example.org')
  await documentFile('',id,new File(['original'],'a.txt'))
  await importPreferences(store,'.42')
  assert.equal(await (await documentFile('.42',id))?.text(),'original')
  assert.equal(store.getItem('lume.mcp.1.42.a'),null)
  assert.equal(store.getItem('lume.vcs.1.42'),JSON.stringify([agent]))
})

test('Biblioteca consulta o fim de um arquivo de 15 MiB e busca blocos por demanda',async()=>{
  const store=device()
  const input={...request,vcs:{...request.vcs!,automatic:true,retrieve:true}}
  const agent={id:'a',docs:[{id:'d',name:'manual.txt'}],automatic:true,retrieve:true,deep:true}
  const save=(actionLimit:number,roundLimit:number)=>store.setItem('lume.vcs.1',JSON.stringify([{...agent,actionLimit,roundLimit}]))
  save(9,7)
  await documentFile('','d',new File(['x'.repeat(15*1024*1024),' experimento roxo'],'manual.txt'))
  const result=await references('',input,'experimento',new AbortController().signal)
  assert.match(result.files.at(-1)!.data,/experimento roxo/)
  assert.ok(result.files.reduce((n,f)=>n+f.data.length,0)<10000)
  for(const [actions,rounds,expected] of [[9,7,7],[1,4,1],[0,5,0],[20,0,0]]){
    save(actions,rounds)
    let sent=0
    async function* send(req:ChatRequest):AsyncGenerator<ChatEvent>{
      const attachments=req.messages[0].files??[]
      assert.equal(attachments.length,sent)
      assert.ok(attachments.every(f=>f.data.length===8192))
      if(req.capabilities){
        yield {type:'invoke',name:req.capabilities[0].name,args:JSON.stringify({arquivo:1,bloco:++sent,busca:''})}
      }else yield {type:'text',delta:'final'}
      yield {type:'done'}
    }
    const answers=[]
    for await(const e of runVcs(input,'',new AbortController().signal,send))if(e.type==='text')answers.push(e.delta)
    assert.deepEqual(answers,['final'])
    assert.equal(sent,expected)
  }
})

test('Adaptadores reconhecem chamadas concluídas sem duplicar eventos finais',async t=>{
  const name='lume_skill_0',args='{}'
  const item={type:'function_call',id:'fn1',name,arguments:args}
  const responses=[
    [{type:'response.output_item.done',item,output_index:0},{type:'response.completed',response:{output:[item]}}],
    [{type:'content_block_start',index:0,content_block:{type:'tool_use',id:'fn1',name,input:{}}},
      {type:'content_block_stop',index:0},{type:'message_delta',delta:{stop_reason:'tool_use'}},{type:'message_stop'}],
    [{candidates:[{finishReason:'STOP',content:{parts:[{functionCall:{name,args:{}}}]}}]}]
  ]
  t.mock.method(globalThis,'fetch',async (_url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body))
    assert.equal(body.tools[0].name??body.tools[0].functionDeclarations[0].name,name)
    return new Response(responses.shift()!.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''),
      {headers:{'Content-Type':'text/event-stream'}})
  })
  for(const [adapter,model] of [[openai,'gpt-5.4-mini'],[anthropic,'claude-sonnet-5-6'],[gemini,'gemini-4-neon']] as const) {
    const input={...withModel(getModel(model)),messages:request.messages,capabilities:[{name,description:'teste',parameters:{type:'object',properties:{}}}]}
    const output=[]
    for await(const e of adapter(input,'fixture',new AbortController().signal))output.push(e)
    assert.deepEqual(output.filter(e=>e.type==='invoke'),[{type:'invoke',name,args}])
    assert.equal(output.at(-1)?.type,'done')
  }
})
