import type {ChatEvent} from './types.ts'
export type Meter={kind:'audio'|'image',audio:number,image:number,outAudio:number,outImage:number,cachedAudio:number,cachedImage:number,seconds?:number,paused?:number,characters?:number,partial?:boolean}
export type Usage=Extract<ChatEvent,{type:'usage'}>
export type Expense={session?:string,model:string,usage?:Usage,finishedAt:number}
export type HistoryMessage={role:'assistant'|'user',text:string}
export const inputPart=(m:HistoryMessage)=>({type:'message',role:m.role,content:[{type:m.role==='assistant'?'output_text':'input_text',text:m.text}]})
const record=(v:unknown):Record<string,unknown>=>v && typeof v==='object'?v as Record<string,unknown>:{}
const n=(v:unknown)=>typeof v==='number' && Number.isSafeInteger(v) && v>=0?v:0

// Provider totals already include all modalities. Preserve that invariant for context accounting.
export function measured(kind:Meter['kind'],raw:unknown):Usage|undefined {
  const r=record(raw)
  const i=record(r.input_token_details??r.input_tokens_details??r.prompt_tokens_details)
  const o=record(r.output_token_details??r.output_tokens_details??r.completion_tokens_details)
  const c=record(i.cached_tokens_details??i.cached_token_details)
  const input=r.input_tokens??r.prompt_tokens,output=r.output_tokens??r.completion_tokens
  const seconds=typeof r.seconds==='number' && Number.isFinite(r.seconds) && r.seconds>=0?r.seconds:undefined
  if(seconds===undefined && (input!==n(input)||output!==n(output)))return
  const audio=n(i.audio_tokens),image=n(i.image_tokens),cachedAudio=n(c.audio_tokens),cachedImage=n(c.image_tokens)
  const outAudio=n(o.audio_tokens),outImage=kind==='image'?n(o.image_tokens??output):n(o.image_tokens)
  const cached=n(i.cached_tokens??r.cached_tokens)
  if(audio+image>n(input)||cachedAudio>audio||cachedImage>image||outAudio+outImage>n(output)||cached>n(input)||cachedAudio+cachedImage>cached)return
  const partial=cached>0 && !Object.keys(c).length && (audio+image>0) ||
    n(input)>0 && !Object.keys(i).length || kind==='audio' && n(output)>0 && !Object.keys(o).length && audio===0
  return {type:'usage',input:n(input),output:n(output),cached,media:{kind,audio,image,outAudio,outImage,cachedAudio,cachedImage,
    ...(seconds!==undefined && {seconds,paused:n(r.paused_seconds)}),
    ...(partial && {partial:true})}}
}
export function timed(seconds:number,partial=false):Usage {
  const u=measured('audio',{seconds})!
  if(partial)u.media!.partial=true
  return u
}

// Official standard image output estimates, only when size and quality are known.
// https://developers.openai.com/api/docs/guides/image-generation#calculating-costs
const outputs:Record<string,Record<string,[number,number]>>={
  '2':{low:[196,158],medium:[1756,1372],high:[7024,5488]},
  '2.5':{low:[196,158],medium:[439,343],high:[1756,1372],xhigh:[3122,2459],max:[7024,5488]},
  '2.6':{low:[824,664],medium:[1449,1132],high:[1756,1372],xhigh:[3122,2459],max:[7024,5488]}
}
export function imageEstimate(model:string,size:unknown,quality:unknown,count=1){
  const family=/^gpt-image-(2(?:\.[56])?)(?:-|$)/.exec(model)?.[1]
  const column=size==='1024x1024'?0:size==='1536x1024'||size==='1024x1536'?1:undefined
  if(!family || column===undefined || typeof quality!=='string')return
  const tokens=outputs[family]?.[quality]?.[column]
  if(typeof tokens!=='number')return
  const usage=measured('image',{input_tokens:0,output_tokens:tokens*count})!
  usage.media!.partial=true
  return usage
}
