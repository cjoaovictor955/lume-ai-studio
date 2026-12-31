import test from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {documentFile} from '../../src/vcs/extensions.ts'
import {permission,permissionKey} from '../../src/vcs/automation.ts'
import {prepareTools,toolSession,type ToolEvent,type VoiceTools} from '../../src/voice/voiceTools.ts'
import {voiceJournal} from '../../src/voice/voiceHistory.ts'
import {validAudio,runAudio} from '../../server/providers/audio.ts'
import type {Expense} from '../../shared/media.ts'
import type {Settings} from '../../shared/types.ts'

const settings:Settings={provider:'openai',model:'gpt-realtime-2.1',web:false,code:false,image:false,effort:'auto',
  system:'privado',vcs:{id:'a',name:'Teste',locked:false,automatic:true,retrieve:true}}
const call=(name:string,id:string,args:object={})=>({type:'function_call',name,call_id:id,arguments:JSON.stringify(args)})
const done=(...output:object[])=>({type:'response.done',response:{status:'completed',output}})
function device(){
  const store=new Map<string,string>()
  Object.defineProperty(globalThis,'localStorage',{value:{getItem:(key:string)=>store.get(key)??null},configurable:true})
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  return store
}
async function fixture(s=settings,live=false){
  const output:object[]=[],records:ToolEvent[]=[],expenses:Expense[]=[]
  const signal=new AbortController().signal
  const charge=(e:Expense)=>expenses.push(e)
  const record=(e:ToolEvent)=>records.push(e)
  const tools=await prepareTools('',s,signal,charge,record)
  const bridge=toolSession(tools,{live,signal,send:e=>output.push(e),record,charge,maxBytes:()=>65536,status:()=>{}})
  return {output,records,expenses,tools,...bridge}
}
test('Realtime e Live registram apenas funções locais autorizadas e preservam instruções',async t=>{
  const tools=[{name:'lume_skill_0',description:'Regras',parameters:{type:'object'}}]
  const config={mode:'realtime' as const,sdp:'v=0',voice:'marin',instructions:'original',tools}
  assert.equal(validAudio({...config,model:'gpt-live-transcribe'}),false)
  assert.equal(validAudio({...config,model:'gpt-realtime',tools:[{...tools[0],name:'fora'}]}),false)
  const sessions:Record<string,unknown>[]=[]
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    if(url.endsWith('/calls'))return new Response('v=0')
    const {session}=JSON.parse(String(init.body))
    sessions.push(session)
    return Response.json({value:'fixture',transport:{sdp:'v=0'}})
  })
  for(const model of ['gpt-realtime-2.1','gpt-live-1.2'])await runAudio({...config,model},'fixture',new AbortController().signal)
  assert.deepEqual(sessions[0].tools,[{...tools[0],type:'function'}])
  assert.equal(sessions[0].instructions,'original')
  assert.deepEqual(sessions[1].delegation,{type:'responses',responses:{instructions:'original',model:'gpt-6-luna',
    tool_choice:'auto',parallel_tool_calls:false,tools:[{...tools[0],type:'function',strict:false}]}})
})
test('Um lote completo executa Skill, plugin e leitura do arquivo apenas uma vez',async()=>{
  const store=device()
  store.set('lume.vcs.1',JSON.stringify([{id:'a',automatic:true,retrieve:true,deep:true,docs:[{id:'d',name:'livro.txt'}],
    automate:true,skills:['s'],plugins:['p'],roundLimit:1}]))
  store.set('lume.skills.1',JSON.stringify([{id:'s',name:'S',text:'Regras locais'}]))
  store.set('lume.plugins.1',JSON.stringify([{id:'p',name:'P',text:JSON.stringify({name:'P',steps:['uppercase']})}]))
  await documentFile('','d',new File(['história do mar'],'livro.txt'))
  const f=await fixture()
  const calls=[call('lume_skill_0','x'),call('lume_plugin_1','y',{text:'já'}),call('lume_document_2','z',{arquivo:1,busca:'mar'})]
  await f.ingest({type:'response.function_call_arguments.done',item:calls[0]})
  await f.ingest({type:'response.done',response:{status:'cancelled',output:calls}})
  assert.equal(f.output.length,0)
  await f.ingest(done(...calls))
  await f.ingest(done(...calls))
  assert.equal(f.output.length,4)
  assert.match(JSON.stringify(f.output),/Regras locais.*JÁ.*história do mar/)
  assert.deepEqual(f.output.at(-1),{type:'response.create',response:{tool_choice:'none'}})
  await f.ingest(done(call('lume_skill_0','other')))
  assert.doesNotMatch(JSON.stringify(f.output.at(-1)),/Regras locais/)
  await f.ingest({type:'input_audio_buffer.committed'})
  store.set('lume.skills.1','[]')
  await f.ingest(done(call('lume_skill_0','again')))
  assert.match(JSON.stringify(f.output.at(-2)),/permission changed/)
})
test('Biblioteca manual, limite zero e revogação do MCP impedem chamadas',async t=>{
  const store=device()
  const url='https://example.org/mcp',key='lume.mcp.1.a'
  const agent={id:'a',docs:[{id:'1',name:'f'}],retrieve:true,deep:true,automatic:false}
  store.set('lume.vcs.1',JSON.stringify([agent]))
  const tool={name:'buscar',inputSchema:{type:'object'},annotations:{readOnlyHint:true}}
  store.set(key,url)
  store.set(permissionKey(key),JSON.stringify([permission(url,tool)]))
  let count=0
  t.mock.method(globalThis,'fetch',async(_url:string,init:RequestInit)=>{
    const {id,method}=JSON.parse(String(init.body))
    if(!id)return new Response(null,{status:202})
    if(method==='tools/call')count++
    const result=method==='initialize'?{protocolVersion:'2025-11-25'}:method==='tools/list'?{tools:[tool]}:{content:['achado']}
    return Response.json({id,jsonrpc:'2.0',result})
  })
  const f=await fixture()
  assert.deepEqual([...f.tools.enabled.keys()],['lume_mcp_0'])
  await f.ingest(done(call('lume_mcp_0','a')))
  assert.match(JSON.stringify(f.output),/achado/)
  store.delete(permissionKey(key))
  await f.ingest(done(call('lume_mcp_0','b',{q:'b'})))
  assert.equal(count,1)
  store.set('lume.vcs.1',JSON.stringify([{...agent,actionLimit:0}]))
  assert.equal((await fixture({...settings,web:true})).tools.enabled.size,0)
})
test('Pesquisa e código usam tarefas isoladas, salvam fontes, script e cobrança',async t=>{
  const requests:object[]=[]
  t.mock.method(globalThis,'fetch',async(_url:string,init:RequestInit)=>{
    const input=JSON.parse(String(init.body))
    requests.push(input)
    const events=[input.web?{type:'source',title:'Teste',url:'https://example.org'}:{type:'code',code:'2+2',output:'4'},
      {type:'text',delta:'Resultado'},{type:'usage',input:45,output:4,webCalls:Number(input.web)},{type:'done'}]
    return new Response(events.map(e=>JSON.stringify(e)+'\n').join(''))
  })
  const f=await fixture({...settings,vcs:undefined,web:true,code:true})
  await f.ingest(done(call('lume_web_0','a',{query:'clima'}),call('lume_code_0','b',{query:'2+2'})))
  assert.equal(requests.length,2)
  assert.doesNotMatch(JSON.stringify(requests),/privado/)
  assert.deepEqual(f.records.map(e=>e.type),['activity','source','activity','code'])
  assert.equal(f.expenses.length,2)
  assert.match(JSON.stringify(f.output),/example.org/)
  assert.deepEqual(f.output.at(-1),{type:'response.create'})
})
test('Imagem vira mensagem visual no Realtime e saída multimodal na delegação Live',async()=>{
  for(const live of [false,true]){
    const output:object[]=[]
    const name='lume_document_0'
    const tools:VoiceTools={limits:()=>({limit:4,rounds:3}),enabled:new Map([[name,{label:'Foto',spec:{name,description:'',parameters:{}},
      run:async()=>[{name:'foto.png',mime:'image/png',data:'AQID'}]}]])}
    const bridge=toolSession(tools,{live,signal:new AbortController().signal,maxBytes:()=>65536,send:e=>output.push(e),charge:()=>{},record:()=>{},status:()=>{}})
    const item=call(name,'img')
    if(live){
      const wrap=(event:object)=>({type:'response.event',delegation_id:'d',event})
      await bridge.ingest(wrap({type:'response.output_item.done',item}))
      assert.equal(output.length,0)
      await bridge.ingest(wrap({type:'response.completed',response:{id:'r',output:[]}}))
      assert.equal(output.length,2)
      assert.match(JSON.stringify(output[0]),/response.item.create.*input_image/)
    }else{
      await bridge.ingest(done(item))
      assert.equal(output.length,3)
      assert.match(JSON.stringify(output[1]),/conversation.item.create.*input_image/)
    }
    assert.match(JSON.stringify(output),/data:image\/png;base64,AQID/)
    assert.deepEqual(output.at(-1),{type:'response.create'})
  }
})
test('Voz impede envio de descrição e execução se a permissão mudou durante a conexão',async()=>{
  const f=await fixture({...settings,vcs:undefined,web:true})
  const action=f.tools.enabled.get('lume_web_0')!
  let ran=false
  action.check=()=>{throw Error('revogada')}
  action.run=async()=>{ran=true;return 'privado'}
  assert.throws(()=>f.specs(),/revogada/)
  await f.ingest(done(call('lume_web_0','x',{query:'teste'})))
  assert.equal(ran,false)
  assert.doesNotMatch(JSON.stringify(f.output),/privado/)
})
test('Voz descarta a imagem se o acesso ou o limite muda enquanto ela é preparada',async()=>{
  for(const reason of ['permission','limit']){
    const output:object[]=[]
    const name='lume_document_0'
    let revoked=false
    const tools:VoiceTools={limits:()=>({limit:revoked && reason==='limit'?0:3,rounds:2}),enabled:new Map([[name,{
      label:'Foto',spec:{name,description:'',parameters:{}},
      check:()=>{if(revoked && reason==='permission')throw Error('revogada')},
      run:async()=>[{name:'foto.png',mime:'image/png',data:'AQID'}]
    }]])}
    const bridge=toolSession(tools,{live:false,signal:new AbortController().signal,send:e=>output.push(e),
      maxBytes:()=>{queueMicrotask(()=>{revoked=true});return 65536},charge:()=>{},record:()=>{},status:()=>{}})
    await bridge.ingest(done(call(name,'img')))
    assert.ok(revoked)
    assert.match(JSON.stringify(output),/permission changed/)
    assert.doesNotMatch(JSON.stringify(output),/foto.png|input_image|AQID/)
  }
})
test('Interrupção cancela ferramenta e descarta resposta tardia',async()=>{
  const f=await fixture({...settings,vcs:undefined,web:true})
  let signal:AbortSignal|undefined
  let release!:(result:string)=>void
  const wait=new Promise<string>(resolve=>{release=resolve})
  f.tools.enabled.get('lume_web_0')!.run=async(_,s)=>{signal=s;return wait}
  const running=f.ingest(done(call('lume_web_0','a',{query:'clima'})))
  await f.ingest({type:'input_audio_buffer.speech_started'})
  release('tarde')
  await running
  assert.ok(signal?.aborted)
  assert.equal(f.output.length,0)
})
test('Live separa delegações, descarta falhas e cobra cada conclusão uma vez',async()=>{
  const f=await fixture({...settings,vcs:undefined,web:true},true)
  const seen:string[]=[]
  f.tools.enabled.get('lume_web_0')!.run=async({query})=>{seen.push(String(query));return 'ok'}
  const emit=(id:string,event:object)=>f.ingest({type:'response.event',delegation_id:id,event})
  const usage={input_tokens:12,output_tokens:4,input_tokens_details:{cached_tokens:3}}
  const complete=(id:string)=>emit(id,{type:'response.completed',response:{id,usage}})
  for(const id of ['a','b'])await emit(id,{type:'response.output_item.done',item:call('lume_web_0',id,{query:id})})
  await emit('a',{type:'response.failed'})
  await complete('b')
  await complete('b')
  await complete('a')
  assert.deepEqual(seen,['b'])
  assert.equal(f.expenses.length,2)
  assert.deepEqual(f.expenses[0].usage,{type:'usage',input:12,output:4,cached:3})
})
test('Voz conta argumentos repetidos no limite, mas mantém IDs processados entre falas',async()=>{
  const name='lume_web_0'
  const seen:unknown[]=[]
  const controller=new AbortController()
  const tools:VoiceTools={limits:()=>({limit:2,rounds:3}),enabled:new Map([[name,{
    label:'Consulta',spec:{name,description:'',parameters:{}},
    run:async({query}:Record<string,unknown>)=>{seen.push(query);return 'ok'}
  }]])}
  const session=toolSession(tools,{live:false,signal:controller.signal,send:()=>{},maxBytes:()=>65536,
    status:()=>{},record:()=>{},charge:()=>{}})
  try{
    const first=call(name,'a',{query:'\ud800'})
    await session.ingest(done(first,call(name,'b',{query:'\ud800'}),call(name,'c',{query:'extra'})))
    assert.deepEqual(seen,['\ud800'])
    await session.ingest({type:'input_audio_buffer.committed'})
    await session.ingest(done(first,call(name,'d',{query:'\ud800'}),call(name,'e',{query:'\ud801'})))
    assert.deepEqual(seen,['\ud800','\ud800','\ud801'])
  }finally{controller.abort()}
})
test('Encerrar a sessão durante uma chamada bloqueia resultados e eventos tardios',async()=>{
  const controller=new AbortController()
  const name='lume_web_0'
  const sent:object[]=[]
  let release!:(text:string)=>void
  const wait=new Promise<string>(resolve=>{release=resolve})
  const tools:VoiceTools={limits:()=>({limit:2,rounds:2}),enabled:new Map([[name,{
    label:'Consulta',spec:{name,description:'',parameters:{}},run:async()=>wait
  }]])}
  const session=toolSession(tools,{live:false,signal:controller.signal,send:e=>sent.push(e),
    maxBytes:()=>65536,status:()=>{},record:()=>{},charge:()=>{}})
  const running=session.ingest(done(call(name,'a')))
  controller.abort()
  await Promise.resolve()
  release('tarde')
  await running
  await session.ingest(done(call(name,'b')))
  assert.deepEqual(sent,[])
})
test('Cancelar dentro de um callback impede novas ferramentas, imagens e respostas',async()=>{
  for(const stop of ['status','record','check','send']){
    const controller=new AbortController()
    const log:string[]=[]
    const hook=(name:string)=>{
      log.push(name)
      if(name===stop)controller.abort()
    }
    const name='lume_web_0'
    const tools:VoiceTools={limits:()=>({limit:4,rounds:4}),enabled:new Map([[name,{
      label:'Consulta',spec:{name,description:'',parameters:{}},check:()=>hook('check'),
      async run(){
        hook('run')
        return [{name:'teste',mime:'image/png',data:'AA=='}]
      }
    }]])}
    const session=toolSession(tools,{live:false,signal:controller.signal,send:()=>hook('send'),
      maxBytes:()=>64000,status:()=>hook('status'),record:()=>hook('record'),charge:()=>{}})
    await session.ingest(done(call(name,'first'),call(name,'next')))
    await session.ingest(done(call(name,'late')))
    assert.ok(log.includes(stop))
    assert.equal(log.indexOf(stop),log.length-1)
    assert.equal(log.includes('run'),stop==='send')
  }
})
test('Várias respostas de uma consulta viram um turno com uso anterior e fontes',()=>{
  const j=voiceJournal('gpt-realtime-2.1')
  const usage={input_tokens:10,output_tokens:5}
  j.ingest({type:'input_audio_buffer.committed',item_id:'u'})
  j.ingest({type:'response.done',response:{id:'a',status:'completed',usage,output:[call('lume_web_0','a')]}})
  j.record({type:'source',title:'ref',url:'https://example.org'})
  j.ingest({type:'response.created',response:{id:'b'}})
  j.ingest({type:'response.output_audio_transcript.done',response_id:'b',transcript:'Resposta'})
  j.ingest({type:'response.done',response:{id:'b',usage}})
  j.ingest({type:'response.output_audio_transcript.done',response_id:'a',transcript:'antigo'})
  j.ingest({type:'conversation.item.input_audio_transcription.completed',item_id:'u',transcript:'Pergunta'})
  const {turns}=j.snapshot()
  assert.equal(turns.length,1)
  assert.equal(turns[0].answer.text,'Resposta')
  assert.equal(turns[0].answer.priorUsage?.length,1)
  assert.equal(turns[0].answer.sources.length,1)
})
