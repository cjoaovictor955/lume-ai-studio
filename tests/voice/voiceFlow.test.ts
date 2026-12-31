import test from 'node:test'
import assert from 'node:assert/strict'
import {logic} from '../../src/platform/logic.ts'
import {caption} from '../../src/voice/voice.ts'
import {voiceJournal} from '../../src/voice/voiceHistory.ts'
import type {HistoryMessage} from '../../shared/media.ts'

test('A legenda conserva fragmentos UTF-16 e separa transcrições completas de deltas',()=>{
  const text='\ud800oi\udfff'
  assert.deepEqual(caption({type:'session.output_transcript.delta',delta:text}),{speaker:'ai',text,fragment:true})
  assert.deepEqual(caption({type:'conversation.item.input_audio_transcription.completed',transcript:text}),
    {speaker:'user',text,fragment:false})
  assert.equal(caption({type:'session.input_transcript.delta',delta:123}),undefined)
  assert.equal(caption([]),undefined)
})
test('Realtime envia o histórico sem separar um emoji e aguarda a confirmação do último trecho',()=>{
  const flow=new (logic().VoiceFlow)('gpt-realtime-2.1')
  try{
    const text='a'.repeat(9999)+'🌐fim'
    const queue:HistoryMessage[]=flow.history([{role:'user',text}])
    assert.deepEqual(queue.map(row=>row.text),['a'.repeat(9999),'🌐fim'])
    flow.await_seed('hist2')
    assert.notEqual(flow.receive({type:'conversation.item.created',item:{id:'hist1'}}),'ready')
    assert.equal(flow.receive({type:'conversation.item.added',item:{id:'hist2'}}),'ready')
    assert.notEqual(flow.receive({type:'conversation.item.done',item:{id:'hist2'}}),'ready')
  }finally{flow.free()}
})
test('Realtime aguarda entradas e respostas independentes e ignora IDs de evento repetidos',()=>{
  const flow=new (logic().VoiceFlow)('gpt-realtime-2.1')
  try{
    flow.receive({type:'input_audio_buffer.committed',item_id:'u',event_id:'a'})
    flow.receive({type:'response.created',response:{id:'r'}})
    assert.equal(flow.finish(),4000)
    flow.receive({type:'response.done',response:{id:'r'}})
    assert.equal(flow.drained(),false)
    assert.equal(flow.receive({type:'conversation.item.input_audio_transcription.completed',item_id:'u',event_id:'a'}),undefined)
    assert.equal(flow.drained(),false)
    flow.receive({type:'conversation.item.input_audio_transcription.failed',item_id:'u'})
    assert.equal(flow.drained(),true)
  }finally{flow.free()}
})
test('Live só fecha a medição com uso informado e preserva um salvamento ao interromper',()=>{
  const flow=new (logic().VoiceFlow)('gpt-live-1.2')
  const journal=voiceJournal('gpt-live-1.2')
  function receive(event:Record<string,unknown>){
    const route=flow.receive(event)
    if(journal.ingest(event) && route?.closed)flow.confirm_usage()
  }
  try{
    assert.equal(flow.checkpoint(false,false,true),undefined)
    assert.equal(flow.checkpoint(false,true,true),true)
    receive({type:'session.usage.updated',usage:{seconds:3}})
    receive({type:'session.closed'})
    assert.equal(flow.checkpoint(true,false,true),true)
    receive({type:'session.closed',usage:{}})
    assert.equal(flow.checkpoint(true,false,true),true)
    assert.equal(journal.snapshot(20).expenses[0].usage?.media?.seconds,3)
    receive({type:'session.closed',usage:{seconds:5}})
    assert.equal(flow.checkpoint(true,false,true),false)
    assert.equal(journal.snapshot(20).expenses[0].usage?.media?.seconds,5)
    assert.equal(flow.finish(),15000)
  }finally{journal.dispose();flow.free()}
})
test('Ditado sinaliza falhas e entrega texto final sem criar histórico de conversa',()=>{
  const flow=new (logic().VoiceFlow)('gpt-live-transcribe')
  try{
    assert.equal(flow.receive({type:'conversation.item.input_audio_transcription.failed'}),'error')
    assert.deepEqual(flow.receive({type:'conversation.item.input_audio_transcription.completed',transcript:'fala'}),
      {text:'fala',complete:true})
    assert.equal(flow.checkpoint(true,true,true),undefined)
    assert.equal(flow.finish(),10000)
  }finally{flow.free()}
})
