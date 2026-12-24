import {address} from '../models/connections.ts'
import {version} from '../platform/updates.ts'
import {joinDraft,useTemplate} from '../chat/drafts.ts'
import {fold} from '../history/versions.ts'

export type Extension={id:string,name:string,text:string}
export type Doc={id:string,name:string,size?:number}
export const documentMark=(suffix:string,id:string)=>'lume.doc.1'+suffix+'.'+id
export function list<T>(key:string):T[] {
  const raw=localStorage.getItem(key)
  if(!raw) return []
  const items=JSON.parse(raw)
  if(!Array.isArray(items)) throw Error('Biblioteca inválida.')
  return items
}
export function replace<T>(key:string,old:T[],items:T[]) {
  if(JSON.stringify(list(key))!==JSON.stringify(old)) throw Error('Outra aba alterou a lista. Reabra o painel.')
  localStorage.setItem(key,JSON.stringify(items))
  window.dispatchEvent(new Event('lume-profile'))
}
export function tool(text:string,draft:string) {
  const manifest=JSON.parse(text)
  if(typeof manifest?.name!=='string' || !manifest.name.trim() || !Array.isArray(manifest.steps) || !manifest.steps.length)
    throw Error('Informe name e steps no JSON.')
  let output=draft
  for(const step of manifest.steps) {
    if(step==='trim') output=output.trim()
    else if(step==='compact') output=output.split(/\r\n?|\n/).map(line=>line.trim()).filter(Boolean).join('\n')
    else if(step==='number') output=output.split(/\r\n?|\n/).map((line,i)=>(i+1)+'. '+line).join('\n')
    else if(step==='sort') output=output.split('\n').sort().join('\n')
    else if(step==='unique') output=[...new Set(output.split('\n'))].join('\n')
    else if(step==='uppercase') output=output.toUpperCase()
    else if(step==='lowercase') output=output.toLowerCase()
    else if(typeof step?.template==='string' && step.template.split('{{rascunho}}').length<=2) output=useTemplate(step.template,output)
    else throw Error('Etapa de plugin desconhecida.')
  }
  return {name:manifest.name as string,output}
}
export function artifacts(answers:string[]) {
  return answers.flatMap((answer,i)=>[
    {name:'Resposta '+(i+1),text:answer},
    ...Array.from(answer.matchAll(/^```([^\n]*)\n([\s\S]*?)^```[ \t]*\r?$/gm),
      ([,lang,text],j)=>({name:(lang.trim()||'Código')+' · '+(i+1)+'.'+(j+1),text}))
  ]).reverse()
}

// Store files separately from the profile. Drive sync transfers immutable parts.
export async function documentFile(suffix:string,id:string,write?:File|null):Promise<File|undefined> {
  const db=await new Promise<IDBDatabase>((ok,fail)=>{
    const req=indexedDB.open('lume.references.1'+suffix,1)
    req.onupgradeneeded=()=>req.result.createObjectStore('files')
    req.onsuccess=()=>ok(req.result)
    req.onerror=()=>fail(req.error)
  })
  try {
    return await new Promise<File|undefined>((ok,fail)=>{
      const tx=db.transaction('files',write===undefined?'readonly':'readwrite')
      const files=tx.objectStore('files')
      const read=write===undefined?files.get(id):undefined
      if(write===null) files.delete(id)
      else if(write) files.put(write,id)
      tx.oncomplete=()=>ok(read?.result)
      tx.onabort=()=>fail(tx.error)
    })
  } finally {db.close()}
}
export async function passages(file:Blob,query:string,signal:AbortSignal) {
  const terms=[...new Set(fold(query.slice(0,2000)).match(/[\p{L}\d_-]{2,}/gu)??[])].slice(0,24)
  const top:{text:string,score:number}[]=[]
  const reader=file.stream().getReader()
  const decoder=new TextDecoder('utf-8',{fatal:true})
  let rest=''
  try {
    while(true) {
      signal.throwIfAborted()
      const {value,done}=await reader.read()
      rest+=decoder.decode(value,{stream:!done})
      if(rest.includes('\0')) throw Error('Use um arquivo de texto UTF-8.')
      while(rest.length>=2400 || (done && rest.length)) {
        const text=rest.slice(0,2400)
        const normalized=fold(text)
        const score=terms.reduce((s,t)=>s+Number(normalized.includes(t)),0)
        if(!terms.length || score) {
          top.push({score,text})
          top.sort((a,b)=>b.score-a.score)
          top.length=Math.min(4,top.length)
        }
        rest=rest.length<=2400?'':rest.slice(2150)
      }
      if(done || (!terms.length && top.length===4)) break
    }
  } finally {await reader.cancel()}
  return top.map(t=>t.text)
}

export type McpTool={name:string,description?:string,inputSchema:object,annotations?:{readOnlyHint?:boolean,destructiveHint?:boolean}}
export async function connectMcp(input:string,signal:AbortSignal) {
  const url=address(input)
  let sequence=0,session='',protocol=''
  async function rpc(method:string,params:object,notify=false,operation=signal) {
    const id=notify?undefined:++sequence
    const response=await fetch(url,{method:'POST',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',
      signal:AbortSignal.any([signal,operation,AbortSignal.timeout(30000)]),
      headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream',
        ...(session && {'Mcp-Session-Id':session}),...(protocol && {'MCP-Protocol-Version':protocol})},
      body:JSON.stringify({jsonrpc:'2.0',id,method,params})})
    if(!response.ok) throw Error('MCP indisponível · HTTP '+response.status)
    if(method==='initialize') session=response.headers.get('Mcp-Session-Id') || ''
    if(notify) {await response.body?.cancel(); return}
    if(!response.body) throw Error('Resposta MCP vazia.')
    const sse=response.headers.get('content-type')?.includes('text/event-stream')
    const reader=response.body.getReader(), decoder=new TextDecoder()
    let buffer='',bytes=0
    try {
      while(true) {
        const {done,value}=await reader.read()
        bytes+=value?.length??0
        if(bytes>4194304) throw Error('Resposta MCP acima de 4 MiB.')
        buffer+=decoder.decode(value,{stream:!done})
        const events=sse?buffer.split(/\r?\n\r?\n/):[buffer]
        buffer=done?'':events.pop()!
        for(const event of events) {
          const text=sse?event.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5)).join('\n'):event
          if(!text.trim()) continue
          const data=JSON.parse(text)
          if(data?.id!==id || data.jsonrpc!=='2.0') continue
          if(data.error || !data.result) throw Error('O servidor MCP rejeitou a solicitação.')
          return data.result
        }
        if(done) throw Error('Sem resposta correspondente ao pedido MCP.')
      }
    } finally {await reader.cancel()}
  }
  const init=await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'Lume',version}})
  if(!['2025-11-25','2025-06-18','2025-03-26'].includes(init.protocolVersion)) throw Error('Versão MCP incompatível.')
  protocol=init.protocolVersion
  await rpc('notifications/initialized',{},true)
  const {tools}=await rpc('tools/list',{})
  if(!Array.isArray(tools) || tools.some(t=>typeof t?.name!=='string' || !t.inputSchema || typeof t.inputSchema!=='object' || Array.isArray(t.inputSchema) || (t.description!=null && typeof t.description!=='string'))) throw Error('Lista MCP inválida.')
  return {tools:tools as McpTool[],call:async(name:string,args:string,operation?:AbortSignal)=>{
    const input=JSON.parse(args)
    if(!input || Array.isArray(input) || typeof input!=='object') throw Error('Use um objeto JSON.')
    const result=await rpc('tools/call',{name,arguments:input},false,operation)
    if(result.isError) throw Error('A ferramenta reportou erro.')
    return joinDraft('',JSON.stringify(result.structuredContent??result.content??result,null,2))
  }}
}
