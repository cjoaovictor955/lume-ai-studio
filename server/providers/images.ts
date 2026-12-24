import {imageEstimate,measured} from '../../shared/media.ts'
import { imageDefaults, resolveModel } from '../../shared/models.ts'
import type { Adapter, Attachment, ChatEvent, ChatRequest, ImageOptions } from '../../shared/types.ts'
import { isRecord, PublicError, upstreamError } from '../transport.ts'

export function validPicture(value:unknown):value is ImageOptions {
  if(!isRecord(value)) return false
  function range(n:unknown,min:number,max:number,integer=true) {
    return n===undefined || (typeof n==='number' && (!integer || Number.isInteger(n)) && n>=min && n<=max)
  }
  return ['auto','1:1','3:2','2:3','16:9','9:16'].some(r=>r===value.ratio) &&
    ['auto','low','medium','high'].some(q=>q===value.quality) &&
    (value.resolution===undefined || ['1K','2K','4K'].some(size=>size===value.resolution)) &&
    (value.complexity===undefined || ['low','medium','high'].some(level=>level===value.complexity)) &&
    range(value.variants,1,4) && range(value.compression,0,100) &&
    range(value.steps,1,150) && range(value.strength,0,1,false) && range(value.seed,0,4294967295) &&
    (value.width===undefined && value.height===undefined ||
      typeof value.width==='number' && typeof value.height==='number' && range(value.width,64,8192) &&
      range(value.height,64,8192) && value.width*value.height<=33554432) &&
    (value.format===undefined || ['png','webp','jpeg'].some(format=>format===value.format)) &&
    (value.transparent===undefined || typeof value.transparent==='boolean') &&
    (value.preserve===undefined || typeof value.preserve==='boolean') &&
    (value.negative===undefined || typeof value.negative==='string')
}
type Engine = 'openai'|'gemini'|'openrouter'|'images'|'sd'
function input(request:ChatRequest) {
  const last=request.messages.at(-1)
  if(!last?.text.trim()) throw new PublicError('Descreva a imagem ou a alteração desejada.')
  const options=request.picture ?? imageDefaults
  if(!validPicture(options)) throw new PublicError('Confira as opções de imagem.')
  const files=last.files ?? []
  if(files.some(f=>!['image/png','image/jpeg','image/webp'].includes(f.mime)))
    throw new PublicError('Para editar, anexe somente PNG, JPEG ou WebP.')
  return {files, options, prompt:[request.system,last.text].filter(Boolean).join('\n\n')}
}
const shapes = {'1:1':[1024,1024],'3:2':[1536,1024],'2:3':[1024,1536],'16:9':[1536,864],'9:16':[864,1536],auto:[1024,1024]}
export function dataPart(f:Attachment) {
  return {type:'image_url',image_url:{url:'data:'+f.mime+';base64,'+f.data}}
}
export function allowedImageSize(width:number,height:number){
  const area=width*height
  return width%16===0 && height%16===0 && Math.max(width,height)<=3840 && area>=655360 && area<=8294400 &&
    Math.max(width,height)<=3*Math.min(width,height)
}
function build(request:ChatRequest,engine:Engine,model:string) {
  const {files,options:o,prompt}=input(request)
  const ratio=o.ratio==='auto'?undefined:o.ratio
  const quality=o.quality==='auto'?undefined:o.quality
  const [w,h]=shapes[o.ratio]
  const mask=files[0]?.mask
  if(files.some(f=>f.mask) && (!mask || files.length!==1 || engine==='openrouter' || engine==='gemini'))
    throw new PublicError('Para usar a máscara, escolha uma única imagem e um modelo com edição localizada.')
  if(o.width && o.height && engine==='openai') {
    if(!allowedImageSize(o.width,o.height)) throw new PublicError('Use múltiplos de 16 até 3840 px, entre 655.360 e 8.294.400 pixels e proporção máxima 3:1.')
  }
  if(engine==='sd') {
    if(o.width && o.height && (o.width%8 || o.height%8)) throw new PublicError('Use dimensões múltiplas de 8 para o WebUI.')
    if(files.length>1) throw new PublicError('O WebUI usa uma imagem de referência por edição.')
    const scale=quality==='low'?.5:quality==='high'?1:.75
    const pixels=(n:number)=>Math.round(n*scale/8)*8
    const body={prompt,width:o.width ?? pixels(w),height:o.height ?? pixels(h),
      ...(mask && {mask,mask_blur:4,inpainting_fill:1,inpaint_full_res:true}),negative_prompt:o.negative,seed:o.seed ?? -1,
      steps:o.steps ?? (quality==='high'?36:quality==='low'?14:24),
      ...(model && {override_settings:{sd_model_checkpoint:model},override_settings_restore_afterwards:true}),
      ...(files.length && {init_images:[files[0].data],denoising_strength:o.strength ?? .55})}
    return {path:'/sdapi/v1/'+(files.length?'img2img':'txt2img'),body}
  }
  if(engine==='gemini') {
    const parts=[...files.map(f=>({inlineData:{mimeType:f.mime,data:f.data}})),{text:prompt}]
    return {path:'/models/'+encodeURIComponent(model)+':generateContent',body:{contents:[{role:'user',parts}],
      generationConfig:{responseModalities:['TEXT','IMAGE'],imageConfig:{aspectRatio:ratio,
        imageSize:o.resolution}}}}
  }
  if(engine==='openrouter') {
    return {path:'/images',body:{model,prompt,response_format:'b64_json',aspect_ratio:ratio,quality,
      input_references:files.length?files.map(dataPart):undefined}}
  }
  const size=o.width && o.height ? o.width+'x'+o.height : ratio?w+'x'+h:undefined
  const complexity=engine==='openai' && /^gpt-image-2\.[56]-/.test(model)?o.complexity:undefined
  const output_format=o.format
  const n=engine==='openai' && o.variants && o.variants>1?o.variants:undefined
  const output_compression=engine==='openai' && (output_format==='jpeg'||output_format==='webp')?o.compression:undefined
  const background=o.transparent?'transparent':undefined
  if(o.transparent && output_format==='jpeg') throw new PublicError('Use PNG ou WebP para transparência.')
  if(!files.length) return {path:'/images/generations',body:{model,prompt,size,quality,complexity,output_format,background,n,output_compression,
    response_format:engine==='images' && !model.startsWith('gpt-image-')?'b64_json':undefined}}
  const form=new FormData()
  form.set('model',model)
  form.set('prompt',prompt)
  if(n)form.set('n',String(n))
  if(output_compression!==undefined)form.set('output_compression',String(output_compression))
  if(size) form.set('size',size)
  if(complexity) form.set('complexity',complexity)
  if(engine==='images' && !model.startsWith('gpt-image-')) form.set('response_format','b64_json')
  if(quality) form.set('quality',quality)
  if(output_format) form.set('output_format',output_format)
  if(background) form.set('background',background)
  if(mask) form.append('mask',new Blob([Uint8Array.from(atob(mask),c=>c.charCodeAt(0))],{type:'image/png'}),'mask.png')
  for(const f of files) {
    const bytes=Uint8Array.from(atob(f.data),c=>c.charCodeAt(0))
    form.append(files.length===1?'image':'image[]',new Blob([bytes],{type:f.mime}),f.name)
  }
  return {path:'/images/edits',body:form}
}
function* parse(result:unknown,engine:Engine,model:string):Generator<ChatEvent> {
  if(!isRecord(result)) throw new PublicError('Resposta de imagem inválida.')
  const images:unknown[]=[]
  if(Array.isArray(result.images)) images.push(...result.images)
  if(Array.isArray(result.data)) for(const item of result.data) images.push(item?.b64_json)
  const parts=Array.isArray(result.candidates) && result.candidates[0]?.content?.parts
  if(Array.isArray(parts)) for(const part of parts) {
    if(part?.thought) continue
    if(part?.inlineData) images.push(part.inlineData.data)
    if(typeof part?.text==='string') yield {type:'text',delta:part.text}
  }
  let count=0
  for(const raw of images) {
    if(typeof raw!=='string') continue
    const data=raw.replace(/^data:image\/(?:png|webp|jpeg);base64,/,'').replace(/\s/g,'')
    const ext=data.startsWith('iVBORw0KGgo')?'png':data.startsWith('/9j/')?'jpeg':
      data.startsWith('UklGR') && atob(data.slice(0,16)).slice(8)==='WEBP'?'webp':undefined
    if(!ext || !/^[a-zA-Z0-9+/]+={0,2}$/.test(data)) throw new PublicError('Formato de imagem inválido.')
    yield {type:'image',file:{name:'Lume-'+Date.now()+'-'+(++count)+'.'+ext,mime:'image/'+ext as Attachment['mime'],data}}
  }
  if(!count) throw new PublicError('O modelo não devolveu uma imagem. Confira o pedido, o modelo e o suporte a base64.')
  const usage=measured('image',result.usage)??imageEstimate(model,result.size,result.quality,count)
  if(engine==='openai' && usage)yield usage
  if(engine==='openrouter' && isRecord(result.usage) && typeof result.usage.cost==='number')
    yield {type:'usage',input:usage?.input??0,output:usage?.output??0,costUsd:result.usage.cost}
  yield {type:'done'}
}
export async function* generate(request:ChatRequest,engine:Engine,base:string,model:string,key:string,signal:AbortSignal):AsyncGenerator<ChatEvent> {
  const {path,body}=build(request,engine,model)
  const headers=new Headers()
  if(key) headers.set(engine==='gemini'?'x-goog-api-key':'Authorization',engine==='gemini'?key:'Bearer '+key)
  if(!(body instanceof FormData)) headers.set('Content-Type','application/json')
  yield {type:'status',stage:'image'}
  const response=await fetch(base+path,{signal,method:'POST',headers,credentials:'omit',redirect:'error',
    referrerPolicy:'no-referrer',body:body instanceof FormData?body:JSON.stringify(body)})
  if(!response.ok) throw new PublicError(upstreamError(response.status,response.headers.get('retry-after')))
  const result:unknown=await response.json()
  signal.throwIfAborted()
  yield* parse(result,engine,model)
}
export const images:Adapter=async function*(request,key,signal) {
  const m=resolveModel(request.model)
  const p=request.provider
  if(!m?.picture || !m.apiId || m.provider!==p || (p!=='openai' && p!=='gemini' && p!=='openrouter'))
    throw new PublicError('Selecione um modelo de imagem.')
  const base={openai:'https://api.openai.com/v1',gemini:'https://generativelanguage.googleapis.com/v1beta',openrouter:'https://openrouter.ai/api/v1'}
  yield* generate(request,p,base[p],m.apiId,key,signal)
}
