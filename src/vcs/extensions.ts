import {address} from '../models/connections.ts'
import {version} from '../platform/updates.ts'
import {logic} from '../platform/logic.ts'
import {useTemplate} from '../chat/drafts.ts'
export {passages} from './documentSearch.ts'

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
export function tool(text:string,draft:string):{name:string,output:string} {
  return logic().vcs_tool(JSON.parse(text),draft,useTemplate)
}
export function artifacts(answers:string[]):{name:string,text:string}[] {
  return logic().vcs_artifacts(answers)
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

export type McpTool={name:string,description?:string,inputSchema:object,annotations?:{readOnlyHint?:boolean,destructiveHint?:boolean}}
export async function connectMcp(input:string,signal:AbortSignal) {
  const url=address(input)
  let sequence=0,session='',protocol='',catalogBytes=0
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
        const count=value?.length??0
        bytes+=count
        if(method==='tools/list')catalogBytes+=count
        logic().vcs_mcp_budget(bytes,catalogBytes)
        buffer+=decoder.decode(value,{stream:!done})
        const events=sse?buffer.split(/\r?\n\r?\n/):[buffer]
        buffer=done?'':events.pop()!
        for(const event of events) {
          const text=sse?event.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5)).join('\n'):event
          if(!text.trim()) continue
          const result=logic().vcs_mcp_response(JSON.parse(text),id)
          if(result!==undefined)return result
        }
        if(done) throw Error('Sem resposta correspondente ao pedido MCP.')
      }
    } finally {await reader.cancel()}
  }
  const init=await rpc('initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'Lume',version}})
  protocol=logic().vcs_mcp_protocol(init)
  await rpc('notifications/initialized',{},true)
  const tools:McpTool[]=[]
  const names=new Set<string>(),cursors=new Set<string>()
  const deadline=AbortSignal.timeout(30000)
  let cursor:string|undefined
  while(true){
    const page=await rpc('tools/list',{cursor},false,deadline)
    cursor=logic().vcs_mcp_page(page,tools,names,cursors)
    if(cursor===undefined)break
  }
  return {tools,call:async(name:string,args:string,operation?:AbortSignal)=>{
    const params=logic().vcs_mcp_call(names,name,args,JSON.parse)
    const result=await rpc('tools/call',params,false,operation)
    return JSON.stringify(logic().vcs_mcp_content(result),null,2)
  }}
}
