import {inputPart,measured} from '../../shared/media.ts'
import {liveBackend,audioFormats,audioMode,extensions,fileVoices,maxRecording,voices,type AudioRequest,type AudioResult} from '../../shared/audio.ts'
import {isRecord,PublicError,upstreamError} from '../transport.ts'

export function validAudio(value:unknown):value is AudioRequest{
  if(!isRecord(value)||typeof value.model!=='string'||!value.mode||audioMode(value.model)!==value.mode)return false
  if(value.mode==='realtime')return typeof value.sdp==='string' && value.sdp.startsWith('v=0') &&
    (value.history===undefined || (Array.isArray(value.history) && value.history.length<=128 &&
      value.history.every(m=>isRecord(m) && (m.role==='assistant'||m.role==='user') && typeof m.text==='string'))) &&
    (value.tools===undefined || (value.model!=='gpt-live-transcribe' && Array.isArray(value.tools) && value.tools.length<=66 &&
      value.tools.every(c=>isRecord(c) && typeof c.name==='string' && /^lume_[a-z]+_\d+$/.test(c.name) &&
        typeof c.description==='string' && isRecord(c.parameters) && c.parameters.type==='object'))) &&
    value.sdp.length<=65536 && typeof value.instructions==='string' && typeof value.voice==='string' && voices.includes(value.voice)
  if(typeof value.text!=='string')return false
  if(value.mode==='speech')return !!value.text.trim() && value.text.length<=4096 && typeof value.voice==='string' &&
    fileVoices.includes(value.voice) && typeof value.speed==='number' && value.speed>=.25 && value.speed<=4
  return (value.mode==='transcribe'||!!value.text.trim()) && typeof value.ext==='string' && extensions(value.model).includes(value.ext) &&
    typeof value.data==='string' && value.data.length>0 && value.data.length%4===0 &&
    value.data.length/4*3-(value.data.endsWith('==')?2:value.data.endsWith('=')?1:0)<=maxRecording &&
    !/[^a-zA-Z0-9+/=]/.test(value.data) && !value.data.slice(0,-2).includes('=') && (value.data.at(-2)!=='=' || value.data.endsWith('=='))
}

function base64(data:Uint8Array){
  let text=''
  for(let i=0;i<data.length;i+=16384)text+=String.fromCharCode(...data.subarray(i,i+16384))
  return btoa(text)
}
export async function runAudio(req:AudioRequest,key:string,signal:AbortSignal):Promise<AudioResult>{
  if(!validAudio(req))throw new PublicError('Confira o modelo, o formato e o tamanho do áudio.')
  async function post(path:string,payload:object){
    const raw=payload instanceof FormData
    const res=await fetch('https://api.openai.com/v1/'+path,{method:'POST',signal,credentials:'omit',
      redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
      headers:{Authorization:'Bearer '+key,...(!raw && {'Content-Type':'application/json'})},
      body:raw?payload:JSON.stringify(payload)})
    if(!res.ok)throw new PublicError(upstreamError(res.status,res.headers.get('retry-after')))
    return res
  }
  const {model}=req
  if(req.mode==='realtime'){
    const instructions=req.instructions.trim()?req.instructions:undefined
    const tools=req.tools?.map(({name,description,parameters})=>({type:'function',name,description,parameters}))
    let sdp:unknown
    if(model.startsWith('gpt-live-1.')){
      const delegation=tools?.length?{type:'responses',responses:{model:liveBackend,instructions,
        tools:tools.map(tool=>({...tool,strict:false})),tool_choice:'auto',parallel_tool_calls:false}}:undefined
      const res=await post('live/sessions',{session:{model,instructions,delegation,...(req.history?.length && {input:req.history.map(inputPart)})},transport:{type:'webrtc',sdp:req.sdp}})
      sdp=(await res.json()).transport?.sdp
    }else{
      const session=model==='gpt-live-transcribe'
        ? {type:'transcription',audio:{input:{transcription:{model},turn_detection:null}}}
        : {type:'realtime',model,instructions,...(tools?.length && {tools,tool_choice:'auto'}),audio:{input:{transcription:{model:'gpt-transcribe'}},output:{voice:req.voice}}}
      const secret=await (await post('realtime/client_secrets',{session})).json()
      if(typeof secret?.value!=='string'||!secret.value)throw new PublicError('Sessão de voz inválida.')
      const answer=await fetch('https://api.openai.com/v1/realtime/calls',{method:'POST',signal,
        credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
        headers:{Authorization:'Bearer '+secret.value,'Content-Type':'application/sdp'},body:req.sdp})
      if(!answer.ok)throw new PublicError(upstreamError(answer.status,answer.headers.get('retry-after')))
      sdp=await answer.text()
    }
    if(typeof sdp!=='string'||!sdp.startsWith('v=0'))throw new PublicError('Resposta WebRTC inválida.')
    return {sdp}
  }
  if(req.mode==='speech'){
    const res=await post('audio/speech',{model,input:req.text,voice:req.voice,speed:req.speed,response_format:'mp3'})
    const bytes=new Uint8Array(await res.arrayBuffer())
    if(!bytes.length)throw new PublicError('A OpenAI não retornou áudio.')
    return {mp3:base64(bytes)}
  }
  let text:unknown,usage:unknown
  if(req.mode==='transcribe'){
    const form=new FormData()
    form.set('model',model)
    form.set('file',new Blob([Uint8Array.from(atob(req.data),c=>c.charCodeAt(0))],{type:audioFormats[req.ext]}),'audio.'+req.ext)
    const result=await (await post('audio/transcriptions',form)).json()
    text=result.text;usage=result.usage
  }else if(model.startsWith('gpt-6.3-astra')){
    const result=await (await post('responses',{model,store:false,input:[{role:'user',content:[
      {type:'input_audio',audio_url:'data:'+audioFormats[req.ext]+';base64,'+req.data},
      {type:'input_text',text:req.text}]}]})).json()
    if(result.status!=='completed')throw new PublicError('A análise não foi concluída.')
    usage=result.usage
    text=result.output?.flatMap((item:{content?:unknown[]})=>item.content??[])
      .filter((part:{type:string})=>part.type==='output_text').map((part:{text:string})=>part.text).join('\n')
  }else{
    const result=await (await post('chat/completions',{model,modalities:['text'],messages:[{role:'user',content:[
      {type:'text',text:req.text},{type:'input_audio',input_audio:{data:req.data,format:req.ext}}]}]})).json()
    usage=result.usage
    text=result.choices?.[0]?.message?.content
  }
  if(typeof text!=='string'||!text.trim())throw new PublicError('Nenhum texto retornado. Confira se o arquivo tem som.')
  const meter=measured('audio',usage)
  return {text,...(meter && {usage:meter})}
}
