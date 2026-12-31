import type {Attachment,Message} from '../../shared/types.ts'
import {textSize} from './textSize.ts'

// Reuse the scan of a long attachment across draft edits and context previews.
const measuredFiles=new WeakMap<Attachment,{data:string,chars:number,bytes:number}>()
export function textFileSize(file:Attachment) {
  const saved=measuredFiles.get(file)
  if(saved && saved.data===file.data)return saved
  const value={data:file.data,...textSize(file.data)}
  measuredFiles.set(file,value)
  return value
}

function binaryTokens(file:Attachment){
  if(file.mime==='application/pdf')return Math.max(1000,Math.ceil(file.data.length/140))
  return file.mime.startsWith('image/')?1024:0
}

export function estimate(text:string,files?:Attachment[]){
  return estimateMeasured(textSize(text).chars,files)
}

export function estimateMeasured(chars:number,files?:Attachment[]){
  let binary=0
  if(files)for(const file of files){
    if(file.mime==='text/plain')chars+=textFileSize(file).chars
    else binary+=binaryTokens(file)
  }
  return Math.ceil(chars/3.5)+binary
}

// Providers add "Arquivo " + name + LF to every text attachment.
function headerTokens(nameChars:number){
  return estimateMeasured(nameChars+9)
}

type Content=Pick<Message,'text'|'files'>

// A text filename is framed as "Arquivo " + name + LF and rounded separately.
// Measure each name and each file once, including masks only in the byte budget.
export function measuredBudget({files}:Content,{chars,bytes}:ReturnType<typeof textSize>){
  let fixed=0
  if(files)for(const f of files){
    const name=textSize(f.name)
    bytes+=name.bytes+(f.mask?.length??0)
    if(f.mime==='text/plain'){
      const body=textFileSize(f)
      fixed+=headerTokens(name.chars)
      chars+=body.chars
      bytes+=body.bytes
    }else{
      fixed+=binaryTokens(f)
      bytes+=f.data.length
    }
  }
  return {chars,bytes,cost:estimateMeasured(chars)+fixed}
}

export function messageSize(message:Content){
  const size=textSize(message.text)
  if(!message.files?.length)return {cost:estimateMeasured(size.chars),bytes:size.bytes}
  const {cost,bytes}=measuredBudget(message,size)
  return {cost,bytes}
}

export function messageBytes(message:Message){
  return messageSize(message).bytes
}

export function messageTokens(message:Message){
  // Token-only callers can pass an image whose bytes have not been loaded.
  let cost=estimate(message.text,message.files)
  if(message.files)for(const file of message.files){
    if(file.mime==='text/plain')cost+=headerTokens(textSize(file.name).chars)
  }
  return cost
}
