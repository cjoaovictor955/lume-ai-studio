import {specialMode,type SpecialRequest,type SpecialResult} from '../../shared/special.ts'
import {isRecord,PublicError,upstreamError} from '../transport.ts'

export function validSpecial(r:unknown):r is SpecialRequest{
  if(!isRecord(r)||typeof r.model!=='string'||typeof r.text!=='string'||r.text.length>60000)return false
  const mode=specialMode(r.model)
  if(mode==='moderate')return !!(r.text.trim()||r.image) && (r.image===undefined||
    typeof r.image==='string' && r.image.length<=14_000_000 && /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(r.image))
  return mode==='embed' && !!r.text.trim() && r.image===undefined &&
    (r.second===undefined||typeof r.second==='string'&&r.second.length<=60000) &&
    (r.dimensions===undefined || r.model.startsWith('text-embedding-3-') && typeof r.dimensions==='number' &&
      Number.isInteger(r.dimensions) && r.dimensions>0 && r.dimensions<=(r.model.endsWith('large')?3072:1536))
}
export async function runSpecial(r:SpecialRequest,key:string,signal:AbortSignal):Promise<SpecialResult>{
  if(!validSpecial(r))throw new PublicError('Confira o modelo, o conteúdo e as dimensões.')
  const mod=specialMode(r.model)==='moderate'
  const input=mod?[...(r.text.trim()?[{type:'text',text:r.text}]:[]),...(r.image?[{type:'image_url',image_url:{url:r.image}}]:[])]:
    [r.text,...(r.second?.trim()?[r.second]:[])]
  const res=await fetch('https://api.openai.com/v1/'+(mod?'moderations':'embeddings'),{
    method:'POST',signal,credentials:'omit',redirect:'error',cache:'no-store',referrerPolicy:'no-referrer',
    headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
    body:JSON.stringify({model:r.model,input,...(!mod && {dimensions:r.dimensions,encoding_format:'float'})})})
  if(!res.ok)throw new PublicError(upstreamError(res.status,res.headers.get('retry-after')))
  const data=await res.json()
  const invalid=new PublicError('Resposta inválida da OpenAI.')
  if(mod){
    const first=data?.results?.[0]
    if(typeof first?.flagged!=='boolean'||!isRecord(first.category_scores))throw invalid
    const scores=Object.entries(first.category_scores).filter((e):e is [string,number]=>typeof e[1]==='number' && e[1]>=0 && e[1]<=1)
    if(!scores.length)throw invalid
    return {flagged:first.flagged,scores:scores.sort((a,b)=>b[1]-a[1])}
  }
  if(!Array.isArray(data?.data)||data.data.length!==input.length)throw invalid
  function vectorAt(i:number):number[]{
    const v=data.data.find((row:{index:number})=>row?.index===i)?.embedding
    if(!Array.isArray(v)||!v.length||v.length>3072||!v.every(Number.isFinite)||r.dimensions&&r.dimensions!==v.length)throw invalid
    return v
  }
  const vector=vectorAt(0)
  const tokens=data.usage?.prompt_tokens
  let similarity:number|undefined
  if(input.length===2){
    const other=vectorAt(1)
    if(other.length!==vector.length)throw invalid
    const norm=Math.hypot(...vector)*Math.hypot(...other)
    const value=vector.reduce((n,v,j)=>n+v*other[j],0)/norm
    if(!Number.isFinite(value))throw invalid
    similarity=Math.max(-1,Math.min(1,value))
  }
  return {vector,similarity,...(Number.isSafeInteger(tokens)&&tokens>=0 && {usage:{type:'usage',input:tokens,output:0,cached:0}})}
}
