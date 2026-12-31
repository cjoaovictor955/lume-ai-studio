import test,{type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {connectVoice} from '../../src/voice/voice.ts'
import type {SessionUpdate} from '../../src/voice/voiceHistory.ts'
import {conversationCost} from '../../src/usage/pricing.ts'

// Drive the actual channel callbacks. The fake peer never touches the microphone or network.
async function connection(t:TestContext,model:string,start=1000){
  const controller=new AbortController()
  const saves:SessionUpdate[]=[],ended:boolean[]=[]
  let clock=start
  let finish:(()=>void)|undefined
  const channel={
    readyState:'open',bufferedAmount:0,send(_data:string){},
    onmessage(_e:{data:string}){},onopen(){},onclose(){}
  }
  class Peer {
    createDataChannel(){return channel}
    addTrack(){}
    async createOffer(){return {sdp:'fixture'}}
    async setLocalDescription(){}
    async setRemoteDescription(){}
    close(){}
  }
  const original=Object.getOwnPropertyDescriptor(globalThis,'RTCPeerConnection')
  Object.defineProperty(globalThis,'RTCPeerConnection',{configurable:true,value:Peer})
  t.after(()=>{
    controller.abort()
    if(original)Object.defineProperty(globalThis,'RTCPeerConnection',original)
    else Reflect.deleteProperty(globalThis,'RTCPeerConnection')
  })
  t.mock.method(globalThis,'fetch',async()=>Response.json({sdp:'fixture'}))
  t.mock.method(performance,'now',()=>clock)
  const stream={getAudioTracks:():MediaStreamTrack[]=>[]} as MediaStream
  const player={pause(){},srcObject:null} as HTMLAudioElement
  await connectVoice({mode:'realtime',model,instructions:'',voice:'marin'},stream,player,controller.signal,
    fn=>{finish=fn},failure=>{ended.push(failure);controller.abort()},()=>{},update=>saves.push(update),()=>{})
  channel.onopen()
  assert.ok(finish)
  return {finish,saves,ended,close:()=>channel.onclose(),
    abort:()=>controller.abort(),advance:(ms:number)=>{clock+=ms},
    emit:(event:object)=>channel.onmessage({data:JSON.stringify(event)})}
}

test('Live não substitui uma duração válida por totais de tokens sem duração no fechamento',async t=>{
  const call=await connection(t,'gpt-live-1.2')
  call.emit({type:'session.usage.updated',usage:{seconds:12}})
  call.finish()
  call.emit({type:'session.closed',usage:{input_tokens:10,output_tokens:5}})
  const update=call.saves.at(-1)!
  assert.equal(update.expenses[0].usage?.media?.seconds,12)
  assert.equal(update.expenses[0].usage?.media?.partial,true)
  assert.equal(conversationCost(update.turns,{},update.expenses).total.priced,1)
})

test('Live cancelado com relógio iniciado em zero mantém duração parcial e ignora mensagens tardias',async t=>{
  const call=await connection(t,'gpt-live-1.2',0)
  call.advance(3500)
  call.abort()
  call.emit({type:'session.closed',usage:{seconds:9}})
  assert.equal(call.saves.length,1)
  const media=call.saves[0].expenses[0].usage?.media
  assert.equal(media?.seconds,3.5)
  assert.equal(media?.partial,true)
})

test('O encerramento confirmado do Live publica uma única medição final',async t=>{
  const call=await connection(t,'gpt-live-1.2')
  call.advance(12000)
  call.finish()
  call.emit({type:'session.closed',usage:{seconds:12}})
  assert.deepEqual(call.ended,[false])
  assert.equal(call.saves.length,1)
  const media=call.saves[0].expenses[0].usage?.media
  assert.equal(media?.seconds,12)
  assert.equal(media?.partial,undefined)
})

test('Realtime preserva o consumo confirmado quando a conclusão repetida vem sem medição',async t=>{
  const call=await connection(t,'gpt-realtime-2.1')
  call.emit({type:'response.output_audio_transcript.done',response_id:'r',transcript:'oi'})
  call.emit({type:'response.done',response:{id:'r',usage:{input_tokens:5,output_tokens:2}}})
  call.emit({type:'response.done',response:{id:'r'}})
  call.finish()
  const update=call.saves.at(-1)!
  assert.equal(update.turns[0].answer.usage?.input,5)
  assert.equal(conversationCost(update.turns,{},update.expenses).total.priced,1)
})

test('Realtime interrompido durante a espera da transcrição avisa a falha e salva a fala parcial',async t=>{
  const call=await connection(t,'gpt-realtime-2.1')
  call.emit({type:'input_audio_buffer.committed',item_id:'u'})
  call.emit({type:'response.output_audio_transcript.delta',response_id:'r',delta:'início'})
  call.finish()
  assert.deepEqual(call.ended,[])
  call.close()
  assert.deepEqual(call.ended,[true])
  assert.equal(call.saves.at(-1)?.turns[0].answer.text,'início')
})

test('Uma transcrição repetida sem medição mantém a duração conhecida sem cobrar duas vezes',async t=>{
  const call=await connection(t,'gpt-realtime-2.1')
  const event={type:'conversation.item.input_audio_transcription.completed',item_id:'u',transcript:'teste'}
  call.emit({...event,usage:{seconds:7}})
  call.emit(event)
  call.finish()
  const update=call.saves.at(-1)!
  assert.equal(update.expenses.length,1)
  assert.equal(update.expenses[0].usage?.media?.seconds,7)
})

test('Totais parciais não apagam a duração da transcrição e uma correção posterior prevalece',async t=>{
  const call=await connection(t,'gpt-realtime-2.1')
  const event={type:'conversation.item.input_audio_transcription.completed',item_id:'u',transcript:'teste'}
  call.emit({...event,usage:{seconds:7}})
  call.emit({...event,usage:{input_tokens:20,output_tokens:4}})
  const update=call.saves.at(-1)!
  assert.equal(update.expenses[0].usage?.media?.seconds,7)
  assert.equal(update.expenses[0].usage?.input,20)
  assert.equal(conversationCost(update.turns,{},update.expenses).total.audio,7*.0045/60)
  call.emit({...event,usage:{seconds:8}})
  call.finish()
  assert.equal(call.saves.at(-1)?.expenses[0].usage?.media?.seconds,8)
  assert.equal(call.saves.at(-1)?.expenses[0].usage?.input,20)
  assert.equal(update.expenses[0].usage?.media?.seconds,7)
})

test('Totais parciais não apagam áudio e cache de uma resposta, mas medições corrigidas são aceitas',async t=>{
  const call=await connection(t,'gpt-realtime-2.1')
  const totals={input_tokens:50,output_tokens:12}
  const detailed={...totals,input_token_details:{audio_tokens:30,cached_tokens:10,cached_tokens_details:{audio_tokens:5}},output_token_details:{audio_tokens:8}}
  const done=(usage:object)=>call.emit({type:'response.done',response:{id:'r',usage}})
  done(detailed)
  const first=call.saves.at(-1)!
  done(totals)
  const second=call.saves.at(-1)!
  assert.deepEqual(second.expenses[0].usage,first.expenses[0].usage)
  assert.equal(conversationCost([],{},second.expenses).total.audio,conversationCost([],{},first.expenses).total.audio)
  done({...totals,input_token_details:{},output_token_details:{audio_tokens:9}})
  assert.equal(call.saves.at(-1)?.expenses[0].usage?.media?.outAudio,9)
  assert.equal(call.saves.at(-1)?.expenses[0].usage?.media?.cachedAudio,5)
  done({...totals,input_token_details:{audio_tokens:23,cached_tokens:0}})
  assert.equal(call.saves.at(-1)?.expenses[0].usage?.media?.outAudio,9)
  assert.equal(call.saves.at(-1)?.expenses[0].usage?.media?.audio,23)
  assert.equal(call.saves.at(-1)?.expenses[0].usage?.cached,0)
  done({...totals,output_tokens:20})
  call.finish()
  assert.equal(call.saves.at(-1)?.expenses[0].usage?.output,20)
  assert.equal(first.expenses[0].usage?.media?.outAudio,8)
})
