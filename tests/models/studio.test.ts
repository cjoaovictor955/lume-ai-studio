import {test} from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {getModel, imageModels, pictureModel, withModel} from '../../shared/models.ts'
import type {Attachment, ChatEvent, ChatRequest, Message} from '../../shared/types.ts'
import {generate, images, validPicture} from '../../server/providers/images.ts'
import {addConnection,address,discoverModels,loadConnections,profiles,removeConnection,runConnection} from '../../src/models/connections.ts'
import {newAnswer,restoreSettings,storedSettings} from '../../src/chat/chat.ts'
import {prepare} from '../../src/chat/context.ts'
import {persist,unlock} from '../../src/account/vault.ts'

const signal=new AbortController().signal
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const source:Attachment={mime:'image/png',data:png,name:'teste.png'}
const prompt:Message={role:'user',text:'uma janela'}
const base='http://127.0.0.1:9876/v1'
const request:ChatRequest={...withModel(imageModels[0]),system:'Aquarela',messages:[prompt]}
async function collect(stream:AsyncIterable<ChatEvent>) {
  const events:ChatEvent[]=[]
  for await(const item of stream) events.push(item)
  return events
}

test('Só a mensagem e os anexos atuais entram no pedido de imagem, mesmo com fixados',()=>{
  const settings={...request,picture:{...request.picture!,width:1280,height:720}}
  const restored=restoreSettings(storedSettings(settings))
  assert.deepEqual(restored.picture,settings.picture)
  assert.equal(restored.model,request.model)
  const plan=prepare([{prompt:{role:'user',text:'antes'},pinned:true,answer:newAnswer('abc')}],restored,prompt)
  assert.deepEqual(plan.messages,[])
  assert.equal(plan.system,'Aquarela')
  assert.deepEqual(plan.prompt,prompt)
  assert.equal(withModel(pictureModel('gemini','test'),restored).picture?.width,undefined)
})

test('Geração e edição usam endpoints, dimensões e partes binárias adequados',async t=>{
  const calls:Request[]=[]
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    calls.push(new Request(url,init))
    return Response.json({data:[{b64_json:png}]})
  })
  const input={...request,picture:{...request.picture!,width:1280,height:720,complexity:'medium' as const,quality:'high' as const}}
  const result=await collect(images(input,'fixture',signal))
  assert.deepEqual(result.map(e=>e.type),['status','image','done'])
  assert.equal(calls[0].url,'https://api.openai.com/v1/images/generations')
  assert.equal(calls[0].redirect,'error')
  const body=await calls[0].json()
  assert.deepEqual(body,{model:imageModels[0].apiId,prompt:'Aquarela\n\numa janela',size:'1280x720',complexity:'medium',quality:'high'})
  await collect(images({...input,messages:[{...prompt,files:[{...source,mask:png}]}]},'fixture',signal))
  assert.ok(calls[1].url.endsWith('/v1/images/edits'))
  const parts=await calls[1].formData()
  assert.equal(parts.get('size'),'1280x720')
  for(const part of ['image','mask']) {
    const file=parts.get(part)
    assert.ok(file instanceof Blob)
    assert.equal(file.type,'image/png')
    assert.equal(Buffer.from(await file.arrayBuffer()).toString('base64'),png)
  }
})

test('Gemini usa resolução e referência. OpenRouter recebe a referência e pede base64',async t=>{
  const calls:Request[]=[]
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    calls.push(new Request(url,init))
    return Response.json(calls.length===1?{candidates:[{content:{parts:[{thought:true,text:'privado'},{inlineData:{data:png}}]}}]}:{data:[{b64_json:png}]})
  })
  for(const provider of ['gemini','openrouter'] as const) {
    const input:ChatRequest={...withModel(pictureModel(provider,'modelo')),messages:[{...prompt,files:[source]}],picture:{ratio:'16:9',quality:'auto',resolution:'4K'}}
    const items=await collect(images(input,'fixture',signal))
    assert.deepEqual(items.map(e=>e.type),['status','image','done'])
  }
  assert.equal(calls[0].headers.get('x-goog-api-key'),'fixture')
  assert.equal(calls[0].headers.get('authorization'),null)
  assert.deepEqual((await calls[0].json()).generationConfig.imageConfig,{aspectRatio:'16:9',imageSize:'4K'})
  const body=await calls[1].json()
  assert.equal(body.input_references[0].image_url.url,'data:image/png;base64,'+png)
  assert.equal(body.response_format,'b64_json')
})

test('Máscaras incompatíveis e tamanhos inválidos são recusados antes da rede e sem nova tentativa',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({data:[{url:'https://untrusted.invalid'}]}))
  for(const engine of ['openrouter','gemini'] as const)
    await assert.rejects(collect(generate({...request,messages:[{...prompt,files:[{...source,mask:png}]}]},engine,base,'fixture','',signal)),/máscara/)
  for(const width of [0,NaN,512.3,99999]) assert.equal(validPicture({...request.picture,width,height:1024}),false)
  await assert.rejects(collect(images({...request,picture:{...request.picture!,width:1025,height:1024}},'fixture',signal)),/múltiplos/)
  assert.equal(mock.mock.callCount(),0)
  await assert.rejects(collect(images(request,'fixture',signal)),/base64/)
  assert.equal(mock.mock.callCount(),1)
})

test('WebUI envia parâmetros automáticos, semente zero, checkpoint e intensidade de edição',async t=>{
  const calls:Request[]=[]
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    calls.push(new Request(url,init))
    return Response.json({images:[png]})
  })
  for(const files of [[],[source]]) await collect(generate({...request,messages:[{...prompt,files}],
    picture:{ratio:'1:1',quality:'low',seed:0,strength:0,negative:'neve'}},'sd',base,'local','',signal))
  assert.ok(calls[0].url.endsWith('/sdapi/v1/txt2img'))
  const first=await calls[0].json()
  assert.equal(first.width,512)
  assert.equal(first.steps,14)
  assert.equal(first.seed,0)
  assert.equal(first.negative_prompt,'neve')
  assert.equal(first.override_settings.sd_model_checkpoint,'local')
  assert.equal(first.override_settings_restore_afterwards,true)
  assert.ok(calls[1].url.endsWith('/sdapi/v1/img2img'))
  const second=await calls[1].json()
  assert.deepEqual(second.init_images,[png])
  assert.equal(second.denoising_strength,0)
})

test('Chat local aceita raciocínio separado em JSON e em streaming sem duplicar campos equivalentes',async t=>{
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  t.after(()=>Reflect.deleteProperty(globalThis,'indexedDB'))
  t.mock.method(globalThis,'fetch',async (_url:string,init:RequestInit)=>{
    const {stream}=JSON.parse(String(init.body))
    const finish_reason='stop'
    if(!stream) return Response.json({choices:[{message:{reasoning_content:'Resumo',content:'OK'},finish_reason}]})
    const delta={reasoning:'Resumo',reasoning_content:'Resumo',content:'OK'}
    return new Response('data: '+JSON.stringify({choices:[{delta,finish_reason}]})+'\n\n')
  })
  for(const stream of [true,false]) {
    const model=await addConnection({key:'',model:'modelo',name:'local',kind:'chat',base,stream})
    const input={...withModel(getModel(model)),messages:[prompt]}
    try {
      assert.deepEqual(await collect(runConnection(input,signal)),[
        {type:'status',stage:'reasoning'},{type:'summary',delta:'Resumo'},
        {type:'status',stage:'answer'},{type:'text',delta:'OK'},{type:'done'},
      ])
      const controller=new AbortController()
      const pending=runConnection(input,controller.signal)
      assert.deepEqual((await pending.next()).value,{type:'status',stage:'reasoning'})
      controller.abort()
      await assert.rejects(pending.next(),{name:'AbortError'})
    } finally { await removeConnection(model) }
  }
})

test('Chat local sem streaming descarta conteúdo de respostas com erro',async t=>{
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  t.after(()=>Reflect.deleteProperty(globalThis,'indexedDB'))
  const error={message:'privado'}
  const choice={message:{reasoning:'privado',content:'parcial'},finish_reason:'stop'}
  const responses=[{error,choices:[choice]},{choices:[{...choice,error}]}]
  t.mock.method(globalThis,'fetch',async ()=>Response.json(responses.shift()))
  const model=await addConnection({key:'',model:'modelo',name:'local',kind:'chat',base,stream:false})
  try {
    const input={...withModel(getModel(model)),messages:[prompt]}
    for(let i=0;i<2;i++) await assert.rejects(runConnection(input,signal).next(),{message:'O modelo interrompeu a geração.'})
  } finally { await removeConnection(model) }
})

for(const fallback of [false,true]) test('Inclusão e remoção simultâneas preservam o catálogo '+(fallback?'sem Web Locks':'com a trava do navegador'),async t=>{
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  t.after(()=>Reflect.deleteProperty(globalThis,'indexedDB'))
  if(fallback){
    Object.defineProperty(navigator,'locks',{value:undefined,configurable:true})
    t.after(()=>Reflect.deleteProperty(navigator,'locks'))
  }
  const add=(model:string)=>addConnection({kind:'chat',base,key:'',name:model,model})
  const old=await add('antigo')
  const [a,,b]=await Promise.all([add('novo'),removeConnection(old),add('outro')])
  await loadConnections()
  assert.deepEqual(new Set(profiles().map(p=>p.id)),new Set([a,b]))
  await Promise.all([removeConnection(a),removeConnection(b)])
  assert.equal(await unlock('connections'),undefined)
})

test('A chave removida em outra aba não é reutilizada e o cofre inválido não é sobrescrito',async t=>{
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  t.after(()=>Reflect.deleteProperty(globalThis,'indexedDB'))
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({}))
  const entry={kind:'chat' as const,name:'local',model:'modelo',base,key:'fixture-local'}
  const model=await addConnection(entry)
  const input={...withModel(getModel(model)),messages:[prompt]}
  await persist('connections',undefined)
  await assert.rejects(runConnection(input,signal).next(),/Conecte/)
  assert.equal(mock.mock.callCount(),0)
  assert.equal(profiles().length,0)
  const broken='{"fixture-private":'
  await persist('connections',broken)
  await assert.rejects(addConnection(entry),/cofre/)
  assert.equal(await unlock('connections'),broken)
  await persist('connections',undefined)
  await removeConnection(await addConnection(entry))
})

test('Uma alteração feita por outra aba sobrevive a uma edição com catálogo local desatualizado',async t=>{
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  t.after(()=>Reflect.deleteProperty(globalThis,'indexedDB'))
  const entry={kind:'chat' as const,name:'local',model:'modelo',base,key:''}
  const old=await addConnection(entry)
  const other='@studio:chat-'+crypto.randomUUID()
  await persist('connections',JSON.stringify([{...entry,id:other}]))
  const added=await addConnection({...entry,name:'novo'})
  assert.deepEqual(profiles().map(p=>p.id),[other,added])
  await persist('connections',JSON.stringify([{...entry,id:old},{...entry,id:other}]))
  await removeConnection(other)
  assert.deepEqual(profiles().map(p=>p.id),[old])
  await removeConnection(old)
})

test('Busca filtra identificadores, protege a chave e aceita nomes de checkpoints com espaços',async t=>{
  const secret='fixture-private'
  const rows=[{id:'v1/m:4'},{id:'v1/m:4',context_length:8192},{id:'model\n1'},{id:'  '},{id:'a'.repeat(513)},{id:secret},null,{}]
  const replies=[Response.json({data:rows}),Response.json([{title:'Modelo SD [ab12]'},{title:'Modelo SD [ab12]'}]),
    new Response(secret),Response.json(null)]
  const mock=t.mock.method(globalThis,'fetch',async()=>replies.shift()!)
  assert.deepEqual(await discoverModels(base,secret,false,signal),[{id:'v1/m:4',context:8192}])
  assert.deepEqual(await discoverModels(base,'',true,signal),[{id:'Modelo SD [ab12]',context:undefined}])
  for(let i=0;i<2;i++) await assert.rejects(discoverModels(base,secret,false,signal),{message:'Catálogo inválido.'})
  await assert.rejects(discoverModels(base+'/'+secret,secret,false,signal),/credencial/)
  assert.equal(mock.mock.callCount(),4)
})

test('A busca respeita cancelamento e não exibe erros brutos da rede ou da API',async t=>{
  const marker='fixture-private'
  const replies=[401,429,503]
  const mock=t.mock.method(globalThis,'fetch',async()=>{
    const status=replies.shift()
    if(!status) throw Error(marker)
    return new Response(marker,{status,headers:{'Retry-After':'14'}})
  })
  const controller=new AbortController()
  controller.abort()
  await assert.rejects(discoverModels(base,marker,false,controller.signal),{name:'AbortError'})
  assert.equal(mock.mock.callCount(),0)
  for(const reason of [/recusou a chave/,/14 s/,/temporariamente/,/servidor/]) {
    await assert.rejects(discoverModels(base,marker,false,signal),(error:Error)=>{
      assert.doesNotMatch(error.message,/fixture-private/)
      assert.match(error.message,reason)
      return true
    })
  }
  assert.equal(mock.mock.callCount(),4)
})

test('Conexões locais ficam no aparelho e isolam as chaves do catálogo e do chat',async t=>{
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  t.after(()=>Reflect.deleteProperty(globalThis,'indexedDB'))
  for(const url of ['http://host.example','https://user@host.example','https://example.test/?key=test','file:///x','http://localhost.example'])
    assert.throws(()=>address(url))
  const calls:Request[]=[]
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    calls.push(new Request(url,init))
    return Response.json(url.endsWith('/models')?{data:[{id:'modelo',context_length:4096}]}:
      {choices:[{message:{content:'Olá'},finish_reason:'stop'}]})
  })
  assert.deepEqual(await discoverModels(base+'/','',false,signal),[{id:'modelo',context:4096}])
  const ids:string[]=[]
  for(const key of ['','fixture-api']) ids.push(await addConnection({key,model:'modelo',name:'local',kind:'chat',
    base:key?'https://example.test/v1':base,context:4096,stream:false}))
  await loadConnections()
  assert.equal(profiles().length,2)
  assert.ok(!JSON.stringify(profiles()).includes('fixture-api'))
  for(const id of ids) {
    const settings=withModel(getModel(id))
    assert.equal(getModel(id).context,4096)
    assert.equal(JSON.stringify(storedSettings(settings)).includes('fixture-api'),false)
    const result=await collect(runConnection({...settings,messages:[{...prompt,files:[source]}]},signal))
    assert.ok(result.some(e=>e.type==='text' && e.delta==='Olá'))
    await removeConnection(id)
    assert.equal(getModel(id).unavailable,true)
    await assert.rejects(collect(runConnection({...settings,messages:[prompt]},signal)),/Conecte/)
  }
  assert.equal(calls.length,3)
  assert.equal(calls[1].url,base+'/chat/completions')
  assert.equal(calls[1].headers.has('authorization'),false)
  assert.equal((await calls[1].json()).messages[0].content[1].type,'image_url')
  assert.equal(calls[2].url,'https://example.test/v1/chat/completions')
  assert.equal(calls[2].headers.get('authorization'),'Bearer fixture-api')
  assert.ok(calls.every(r=>r.redirect==='error' && r.credentials==='omit'))
})

test('GPT Image 2.6 preserva variantes, compressão zero e dimensões 4K em geração e edição',async t=>{
  const calls:Request[]=[]
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    calls.push(new Request(url,init))
    return Response.json({data:[{b64_json:png},{b64_json:png}]})
  })
  const picture={...request.picture!,width:3840,height:2160,format:'webp' as const,compression:0,variants:2}
  assert.equal(validPicture({...picture,variants:0}),false)
  assert.equal(validPicture({...picture,compression:101}),false)
  const result=await collect(images({...request,picture},'fixture',signal))
  assert.equal(result.filter(event=>event.type==='image').length,2)
  const body=await calls[0].json()
  assert.equal(body.size,'3840x2160')
  assert.equal(body.output_compression,0)
  assert.equal(body.n,2)
  await collect(images({...request,picture,messages:[{...prompt,files:[source]}]},'fixture',signal))
  const parts=await calls[1].formData()
  assert.equal(parts.get('output_compression'),'0')
  assert.equal(parts.get('n'),'2')
})
