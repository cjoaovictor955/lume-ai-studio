import test from 'node:test'
import assert from 'node:assert/strict'
import {voiceSeed,voiceJournal,withVoice} from '../../src/voice/voiceHistory.ts'
import {imageEstimate,measured,inputPart,timed} from '../../shared/media.ts'
import {conversationCost} from '../../src/usage/pricing.ts'
import {conversation,newAnswer,title,applyEvent,type Turn} from '../../src/chat/chat.ts'
import {getModel,withModel} from '../../shared/models.ts'
import {runSpecial,validSpecial} from '../../server/providers/special.ts'
import {audioMode} from '../../shared/audio.ts'
import {generate} from '../../server/providers/images.ts'
import {runAudio} from '../../server/providers/audio.ts'
const make=()=>conversation(withModel(getModel()))
const turn=(text:string):Turn=>({prompt:{role:'user',text},answer:{...newAnswer('gpt-5.4-mini'),text:'Resposta'}})
const signal=new AbortController().signal
test('Voz mantém as instruções intactas, envia documentos como dados, preserva falas e limita contexto',()=>{
  const chat=make()
  chat.settings.system='Regra do criador'
  chat.settings.vcs={id:'1',name:'Projeto',locked:false}
  chat.turns=[turn('Oi'),turn('Veja o arquivo')]
  const seed=voiceSeed(chat,128000,false,'',[{name:'Teste',mime:'text/plain',data:'Dados do VCS'}])
  assert.equal(seed.instructions,chat.settings.system)
  assert.deepEqual(seed.history.map(m=>m.text),['Teste\nDados do VCS','Oi','Resposta','Veja o arquivo','Resposta'])
  assert.equal(inputPart(seed.history[2]).content[0].type,'output_text')
  chat.turns=Array.from({length:100},(_,i)=>turn('item '+i))
  chat.turns[0].pinned=true
  const live=voiceSeed(chat,128000,true,'')
  assert.equal(live.history.length,128)
  assert.equal(live.history[0].text,'item 0')
  assert.equal(live.history.at(-2)?.text,'item 99')
  assert.throws(()=>voiceSeed(chat,10,false,'x'.repeat(1000)),/limite/)
})
test('Voz descarta apenas o arquivo da última fala e mantém o texto UTF-16 sem alterações',()=>{
  const chat=make()
  chat.settings.system=''
  const text='\ud800🚀\udc00'
  const latest=turn(text)
  latest.prompt.files=[{name:'longo',mime:'text/plain',data:'東'.repeat(200)}]
  chat.turns=[latest]
  const seed=voiceSeed(chat,50,false,'')
  assert.equal(seed.clipped,true)
  assert.deepEqual(seed.history,[{role:'user',text},{role:'assistant',text:'Resposta'}])
  latest.pinned=true
  assert.throws(()=>voiceSeed(chat,50,false,''),/limite/)
  latest.pinned=false
  latest.prompt.text=' '
  assert.throws(()=>voiceSeed(chat,50,false,''),/limite/)
})
test('Transcrição atrasada, resposta interrompida e evento repetido ficam no turno certo',()=>{
  const j=voiceJournal('gpt-realtime-2.1')
  const usage={input_tokens:175,output_tokens:65,input_token_details:{audio_tokens:65,cached_tokens:15,cached_tokens_details:{audio_tokens:5,text_tokens:10}},output_token_details:{audio_tokens:30}}
  j.ingest({type:'input_audio_buffer.committed',item_id:'a'})
  j.ingest({type:'response.created',response:{id:'b'}})
  j.ingest({type:'response.output_audio_transcript.delta',response_id:'b',delta:'Bom'})
  j.ingest({type:'input_audio_buffer.committed',item_id:'c'})
  j.ingest({type:'response.output_audio_transcript.done',response_id:'b',transcript:'Bom dia'})
  const end={type:'response.done',response:{id:'b',usage}}
  j.ingest(end);j.ingest(end)
  j.ingest({type:'conversation.item.input_audio_transcription.completed',item_id:'a',transcript:'Olá',usage:{seconds:3}})
  j.ingest({type:'conversation.item.input_audio_transcription.completed',item_id:'c',transcript:'E agora?',usage:{seconds:2}})
  const a=withVoice(make(),j.snapshot())
  const b=withVoice(a,j.snapshot())
  assert.deepEqual(b.turns.map(t=>[t.prompt.text,t.answer.text]),[['Olá','Bom dia'],['E agora?','']])
  assert.equal(b.expenses?.length,2)
  const cost=conversationCost(b.turns,{},b.expenses).total
  assert.ok(Math.abs(cost.audio-((100*4+60*32+15*.4+30*64+35*24)/1e6+5*.0045/60))<1e-10)
  assert.equal(cost.priced,3)
})
test('Live usa contagem acumulada uma vez e ordena falas sobrepostas',()=>{
  const j=voiceJournal('gpt-live-1.2')
  j.ingest({type:'session.output_transcript.delta',start_ms:2000,delta:'Oi'})
  j.ingest({type:'session.input_transcript.delta',start_ms:0,delta:'Teste'})
  j.ingest({type:'session.usage.updated',usage:{seconds:20}})
  j.ingest({type:'session.closed',usage:{seconds:60,paused_seconds:10}})
  const snap=j.snapshot()
  assert.equal(snap.turns[0].prompt.text,'Teste')
  assert.equal(snap.turns.length,1)
  const {total}=conversationCost(snap.turns,{},snap.expenses)
  assert.equal(total.priced,1)
  assert.ok(Math.abs(total.total-.045)<1e-10)
})
test('Live mantém a medição acumulada quando a interface marca uma atualização parcial',()=>{
  const j=voiceJournal('gpt-live-1.2')
  assert.equal(j.snapshot(2).expenses[0].usage?.media?.partial,true)
  assert.equal(j.ingest({type:'session.usage.updated',usage:{seconds:4}}),true)
  const partial=j.snapshot()
  partial.expenses[0].usage!.media!.partial=true
  assert.equal(j.ingest({type:'session.closed',usage:{seconds:-1}}),false)
  const final=j.snapshot(7)
  assert.deepEqual(final.expenses[0].usage,measured('audio',{seconds:4}))
  assert.equal(withVoice(withVoice(make(),partial),final).expenses?.length,1)
})
test('Voz registra os gastos de cada resposta sem texto antes e depois de uma ferramenta',()=>{
  const j=voiceJournal('gpt-realtime-2.1')
  const usage={input_tokens:2,output_tokens:1}
  j.ingest({type:'response.done',response:{id:'a',status:'completed',output:[{type:'function_call'}],usage}})
  const first=j.snapshot()
  j.ingest({type:'response.done',response:{id:'b',usage}})
  const last=j.snapshot()
  assert.equal(first.expenses.length,1)
  assert.equal(last.turns.length,0)
  assert.deepEqual(last.expenses.map(e=>e.usage),[measured('audio',usage),measured('audio',usage)])
})
test('Encerrar o diário duas vezes preserva o último histórico e ignora eventos tardios',()=>{
  const j=voiceJournal('gpt-realtime-2.1')
  j.ingest({type:'response.output_audio_transcript.delta',response_id:'a',delta:'salvo'})
  const last=j.snapshot()
  j.dispose()
  j.dispose()
  j.record({type:'source',title:'atrasada',url:'https://example.org'})
  assert.equal(j.ingest({type:'response.done',response:{id:'a'}}),false)
  assert.throws(()=>j.snapshot(),/encerrada/)
  assert.equal(last.turns[0].answer.text,'salvo')
})
test('GPT Live recebe histórico e Realtime habilita transcrição',async t=>{
  const history=[{role:'user' as const,text:'Dados'}]
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    if(url.endsWith('/calls'))return new Response('v=0')
    const {session}=JSON.parse(String(init.body))
    assert.equal(session.instructions,'VCS')
    if(url.endsWith('/sessions')){
      assert.deepEqual(session.input,[inputPart(history[0])])
      return Response.json({transport:{sdp:'v=0'}})
    }
    assert.equal(session.audio.input.transcription.model,'gpt-transcribe')
    return Response.json({value:'fixture'})
  })
  for(const model of ['gpt-live-1.2','gpt-realtime-2.1'])await runAudio({mode:'realtime',model,voice:'marin',sdp:'v=0',instructions:'VCS',history},'fixture',signal)
})
test('Imagem e áudio usam tarifas próprias e contabilizam cada chamada uma vez',async t=>{
  const model='gpt-image-2'
  const name='@paint:openai:'+model
  const usage={input_tokens:20,input_tokens_details:{image_tokens:15,text_tokens:5},output_tokens:100}
  t.mock.method(globalThis,'fetch',async()=>Response.json({data:[{b64_json:'iVBORw0KGgo='}],usage}))
  const row=turn('Faça uma paisagem')
  row.answer=newAnswer(name)
  for await(const e of generate({...withModel(getModel(name)),messages:[row.prompt]},'openai','https://example.org',model,'fixture',signal))
    row.answer=applyEvent(row.answer,e,1)
  const cost=conversationCost([row],{},[{model:'gpt-transcribe',finishedAt:1,usage:timed(60)}]).total
  assert.equal(cost.image,.003145)
  assert.equal(cost.audio,.0045)
  assert.equal(cost.unpricedTools,false)
  assert.equal(measured('audio',{input_tokens:2,output_tokens:1,input_token_details:{audio_tokens:3}}),undefined)
})
test('Modelos especiais roteiam TTS datado, moderação e similaridade sem enviar o chat',async t=>{
  for(const id of ['tts-1-1106','tts-1-hd-1106'])assert.equal(audioMode(id),'speech')
  assert.equal(validSpecial({model:'text-embedding-3-small',dimensions:1600,text:'a'}),false)
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body))
    if(url.endsWith('moderations')){
      assert.deepEqual(body.input,[{type:'text',text:'Oi'}])
      return Response.json({results:[{flagged:false,category_scores:{violence:.001}}]})
    }
    assert.deepEqual(body.input,['Oi','Olá'])
    return Response.json({data:[{index:1,embedding:[0,1]},{index:0,embedding:[1,0]}],usage:{prompt_tokens:2}})
  })
  for(const model of ['omni-moderation-2024-09-26','omni-moderation-latest'])
    assert.deepEqual(await runSpecial({model,text:'Oi'},'fixture',signal),{flagged:false,scores:[['violence',.001]]})
  for(const model of ['text-embedding-3-large','text-embedding-3-small']){
    const result=await runSpecial({model,text:'Oi',second:'Olá',dimensions:2},'fixture',signal)
    assert.ok('vector' in result && result.similarity===0)
    assert.deepEqual(result.vector,[1,0])
  }
})
test('O título pula saudações, reduz pedidos e respeita o nome manual',()=>{
  const chat=make()
  chat.turns=[turn('Olá!'),turn('Por favor, crie um leitor de PDF em Rust')]
  assert.equal(title(chat),'Leitor de PDF em Rust')
  assert.equal(title({...chat,name:'Meu título'}),'Meu título')
})

test('Estimativa por resolução nunca converte qualidade desconhecida em uma cobrança exata',()=>{
  const model='gpt-image-2.6-flare'
  assert.equal(imageEstimate(model,'1024x1024','auto'),undefined)
  const usage=imageEstimate(model,'1024x1024','high',2)
  const {total}=conversationCost([],{},[{model,usage,finishedAt:0}])
  assert.equal(total.image,.10536)
  assert.equal(total.missing,1)
})
