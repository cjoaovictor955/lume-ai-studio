import {test} from 'node:test'
import assert from 'node:assert/strict'
import {catalog} from '../../shared/catalog.ts'
import {catalogModel,getModel,rememberModels,withModel} from '../../shared/models.ts'
import {restoreSettings,storedSettings} from '../../src/chat/chat.ts'
import {runAudio,validAudio} from '../../server/providers/audio.ts'
import {caption} from '../../src/voice/voice.ts'
import {openai} from '../../server/providers/openai.ts'
import type {AudioRequest} from '../../shared/audio.ts'

const signal=new AbortController().signal
const audio={mode:'transcribe',model:'gpt-transcribe',ext:'wav',data:'UklGRg==',text:''} as const
const realtime={mode:'realtime',model:'gpt-realtime-2.1',voice:'marin',instructions:'',sdp:'v=0\r\n'} as const
test('Catálogo aplica limites oficiais a snapshots e mantém desconhecidos sem janela fictícia',()=>{
  for(const [id,n] of Object.entries({'gpt-4.1':1047576,'gpt-5.4-mini-2026-03-17':400000,
    'gpt-6.3-astra':1050000,'gpt-realtime-2.1':128000,'gpt-realtime-mini':32000,'o3':200000})){
    const m=catalogModel('openai',id)
    assert.equal(m.context,n)
    assert.ok(!m.estimated)
  }
  assert.equal(catalogModel('openai','gpt-unlisted').estimated,true)
  assert.equal(catalogModel('openrouter','gpt-4.1').estimated,true)
  assert.equal(catalogModel('openai','gpt-live-1.2').unavailable,true)
})
test('Metadados válidos da conta prevalecem sobre preset e valores antigos',async()=>{
  const [fresh]=await catalog('groq','fixture',signal,async()=>Response.json({data:[
    {id:'llama-3.3-70b-versatile',context_window:0,context_length:99000,max_output_tokens:12345}
  ]}))
  assert.equal(fresh.context,99000)
  assert.equal(fresh.maxOutput,12345)
  rememberModels([fresh])
  const settings=storedSettings(withModel(fresh))
  assert.equal(settings.limits?.context,99000)
  restoreSettings({...settings,limits:{context:32000,maxOutput:8192}})
  assert.equal(getModel(settings.model).context,99000)
})
test('Áudio rejeita modo trocado, formato inválido e parâmetros incompatíveis antes do envio',()=>{
  assert.ok(validAudio(audio))
  for(const change of [{ext:'exe'},{mode:'speech'},{model:'gpt-5.4'},{data:'AA=X'},{data:''}])
    assert.equal(validAudio({...audio,...change}),false)
  assert.equal(validAudio({...realtime,voice:'unknown'}),false)
  assert.equal(validAudio({...realtime,sdp:''}),false)
})
test('WebRTC obtém uma credencial efêmera para o SDP sem devolver chaves ao cliente',async t=>{
  const calls:Request[]=[]
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    calls.push(new Request(url,init))
    return url.endsWith('/client_secrets')?Response.json({value:'ephemeral'}):new Response('v=0\r\nanswer')
  })
  for(const model of ['gpt-realtime-2.1','gpt-live-transcribe']){
    const result=await runAudio({...realtime,model},'fixture',signal)
    assert.deepEqual(result,{sdp:'v=0\r\nanswer'})
    const [setup,callsdp]=calls.splice(0)
    assert.equal(setup.url,'https://api.openai.com/v1/realtime/client_secrets')
    assert.equal(setup.headers.get('authorization'),'Bearer fixture')
    const {session}=await setup.json()
    assert.equal(session.type,model===realtime.model?'realtime':'transcription')
    assert.equal(session.instructions,undefined)
    assert.equal(callsdp.headers.get('authorization'),'Bearer ephemeral')
    assert.equal(callsdp.headers.get('content-type'),'application/sdp')
    assert.equal(await callsdp.text(),realtime.sdp)
  }
})
test('GPT-Live negocia transporte e separa fragmentos de voz',async t=>{
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    assert.ok(url.endsWith('/live/sessions'))
    assert.deepEqual(JSON.parse(String(init.body)),{session:{model:'gpt-live-1.2'},transport:{type:'webrtc',sdp:realtime.sdp}})
    return Response.json({transport:{sdp:'v=0'}})
  })
  assert.deepEqual(await runAudio({...realtime,model:'gpt-live-1.2'},'fixture',signal),{sdp:'v=0'})
  assert.equal(caption({type:'session.input_transcript.delta',delta:'olá'})?.speaker,'user')
  assert.equal(caption({type:'response.output_audio_transcript.done',transcript:'olá'})?.speaker,'ai')
})
test('Os modos de áudio usam APIs distintas e mantêm as requisições isoladas',async t=>{
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    assert.equal(init.redirect,'error')
    assert.equal(init.credentials,'omit')
    if(url.endsWith('/audio/transcriptions')){
      assert.ok(init.body instanceof FormData)
      assert.equal(init.body.get('model'),'gpt-transcribe')
      assert.equal((init.body.get('file') as File).size,4)
      return Response.json({text:'teste'})
    }
    const data=JSON.parse(String(init.body))
    if(url.endsWith('/responses')){
      assert.equal(data.store,false)
      assert.equal(data.input[0].content[0].audio_url,'data:audio/wav;base64,'+audio.data)
      return Response.json({status:'completed',output:[{content:[{type:'output_text',text:'teste'}]}]})
    }
    if(url.endsWith('/chat/completions')){
      assert.equal(data.messages[0].content[1].input_audio.format,'wav')
      return Response.json({choices:[{message:{content:'teste'}}]})
    }
    assert.ok(url.endsWith('/audio/speech'))
    assert.equal(data.speed,1.5)
    return new Response(new Uint8Array([1,2,3]))
  })
  const items:AudioRequest[]=[audio,...['gpt-audio','gpt-6.3-astra'].map(model=>({...audio,mode:'analyze' as const,model,text:'Identifique o som'}))]
  for(const input of items)assert.deepEqual(await runAudio(input,'fixture',signal),{text:'teste'})
  assert.deepEqual(await runAudio({mode:'speech',model:'gpt-4o-mini-tts',voice:'alloy',text:'Olá',speed:1.5},'fixture',signal),{mp3:'AQID'})
})
test('O provedor pode falhar sem que a chave ou a resposta bruta apareçam no erro',async t=>{
  t.mock.method(globalThis,'fetch',async()=>new Response('fixture',{status:403}))
  await assert.rejects(runAudio(audio,'fixture',signal),e=>e instanceof Error && !e.message.includes('fixture') && e.message.includes('acesso'))
})
test('Pro sem streaming interpreta a resposta completa e Astra recebe WAV no Modo Teste',async t=>{
  t.mock.method(globalThis,'fetch',async(_:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body))
    const result={status:'completed',output:[{type:'message',id:'m',content:[{type:'output_text',text:'ok'}]}]}
    if(body.model==='gpt-5.5-pro'){
      assert.equal(body.stream,false)
      return Response.json(result)
    }
    assert.equal(body.input[0].content[0].audio_url,'data:audio/wav;base64,'+audio.data)
    return new Response('data: '+JSON.stringify({type:'response.completed',response:result})+'\n\n')
  })
  for(const model of ['gpt-5.5-pro','gpt-6.3-astra']){
    const events=[]
    for await(const event of openai({...withModel(getModel(model)),lab:true,audioWav:model.includes('astra')?audio.data:undefined,
      messages:[{role:'user',text:'oi'}]},'fixture',signal))events.push(event)
    assert.equal(events.find(x=>x.type==='text')?.delta,'ok')
  }
})
