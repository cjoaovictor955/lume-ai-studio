export const speechModels={
  realtime:['gpt-realtime-2.1','gpt-realtime-2.1-mini','gpt-realtime-2','gpt-realtime-1.5','gpt-realtime','gpt-realtime-mini','gpt-live-1.2','gpt-live-1.1','gpt-live-transcribe'],
  transcribe:['gpt-transcribe','gpt-4o-transcribe','gpt-4o-mini-transcribe','whisper-1'],
  analyze:['gpt-6.3-astra','gpt-audio-1.5','gpt-audio','gpt-audio-mini'],
  speech:['gpt-4o-mini-tts','tts-1','tts-1-hd','tts-1-1106','tts-1-hd-1106']
}
export type AudioMode=keyof typeof speechModels
export function audioMode(id:string):AudioMode|undefined{
  const base=id.replace(/-\d{4}-\d{2}-\d{2}$/,'')
  return (Object.keys(speechModels) as AudioMode[]).find(k=>speechModels[k].includes(base))
}
export const voices=['marin','cedar','alloy','ash','ballad','coral','echo','sage','shimmer','verse']
export const fileVoices=['alloy','echo','fable','onyx','nova','shimmer']
export const audioFormats:Record<string,string>={
  wav:'audio/wav',mp3:'audio/mpeg',m4a:'audio/mp4',webm:'audio/webm',ogg:'audio/ogg',flac:'audio/flac',mp4:'audio/mp4',mpeg:'audio/mpeg',mpga:'audio/mpeg'
}
export function extensions(model:string){
  if(audioMode(model)==='transcribe')return Object.keys(audioFormats)
  return model.startsWith('gpt-6.3-astra')?['wav','mp3','m4a','webm','ogg']:['wav','mp3']
}
export const liveBackend='gpt-6-luna'
export type AudioRequest=
 | {mode:'realtime',model:string,voice:string,sdp:string,instructions:string,tools?:import('./types.ts').Capability[],history?:import('./media.ts').HistoryMessage[]}
 | {mode:'speech',model:string,voice:string,text:string,speed:number}
 | {mode:'transcribe'|'analyze',model:string,data:string,ext:string,text:string}
export type AudioResult=({text:string}|{sdp:string}|{mp3:string}) & {usage?:import('./media.ts').Usage}
export const maxRecording=25_000_000
