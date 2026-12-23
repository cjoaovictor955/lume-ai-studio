import type {Attachment,Capability,ChatEvent,ChatRequest,Settings} from '../shared/types.ts'
import {estimate,readFile,reply} from './chat.ts'
import {getModel} from '../shared/models.ts'
import {vision} from '../server/compatible.ts'
import {connectMcp,documentFile,list,passages,tool,type McpTool,type Doc,type Extension} from './extensions.ts'

type Agent={id:string,docs:Doc[],skills?:string[],plugins?:string[],automate?:boolean}
type Action={spec:Capability,label:string,run:(args:Record<string,unknown>)=>Promise<string>}
type Call=Extract<ChatEvent,{type:'invoke'}>
export const readOnly=(t:McpTool)=>t.annotations?.readOnlyHint===true && t.annotations.destructiveHint!==true
export const permissionKey=(serverKey:string)=>serverKey+'.allowed'
export function permission(url:string,t:McpTool) {
  return JSON.stringify([url,t.name,t.description,t.inputSchema,t.annotations])
}
function agentFor(suffix:string,id:string) {
  return list<Agent>('lume.vcs.1'+suffix).find(a=>a.id===id)
}
export async function references(suffix:string,s:Settings,query:string,signal:AbortSignal) {
  const target=agentFor(suffix,s.vcs!.id)
  if(!target) throw Error('VCS ausente. Confira a Oficina e sincronize a conta.')
  const model=getModel(s.model)
  const pdf=['openai','anthropic','gemini'].includes(s.provider)
  const images=pdf || s.provider==='studio' || vision(model.apiId??model.id,s.provider)
  const files:Attachment[]=[],notes:string[]=[]
  let bytes=0
  for(const doc of target.docs) {
    signal.throwIfAborted()
    const file=await documentFile(suffix,doc.id)
    if(!file) {notes.push(doc.name+' · sincronização pendente');continue}
    try {
      const isPDF=file.type==='application/pdf'||/\.pdf$/i.test(doc.name)
      const isImage=file.type.startsWith('image/')||/\.(png|jpe?g|webp)$/i.test(doc.name)
      if(isImage && !images){notes.push(doc.name+' · requer modelo com visão');continue}
      if(isImage || (isPDF && pdf && file.size<=8*1024*1024)) {
        if(bytes+file.size>12*1024*1024) {notes.push(doc.name+' · sem espaço para o anexo');continue}
        const mime=isPDF?'application/pdf':/^image\/(png|webp|jpeg)$/.test(file.type)?file.type:
          /\.png$/i.test(doc.name)?'image/png':/\.webp$/i.test(doc.name)?'image/webp':'image/jpeg'
        const attachment=await readFile(file.type===mime?file:new File([file],doc.name,{type:mime}))
        files.push(attachment)
        bytes+=file.size
        continue
      }
      const found=isPDF?await (await import('./pdf.ts')).pdfPassages(file,query,signal,images):
        await passages(file,query,signal)
      if(!found.length){notes.push(doc.name+' · sem trechos correspondentes');continue}
      if(typeof found[0]==='string') {
        const data=found.join('\n\n…\n\n')
        if(bytes+data.length*2>12*1024*1024){notes.push(doc.name+' · sem espaço para o texto');continue}
        bytes+=data.length*2
        files.push({mime:'text/plain',name:doc.name,data})
      } else for(const part of found as Attachment[]) {
        if(bytes+part.data.length>12*1024*1024){notes.push(doc.name+' · páginas restantes sem espaço');break}
        bytes+=part.data.length
        files.push(part)
      }
    } catch(e) {
      signal.throwIfAborted()
      notes.push(doc.name+' · '+(e instanceof Error && e.message.startsWith('PDF ')?e.message:'não foi possível ler o arquivo'))
    }
  }
  signal.throwIfAborted()
  return {files,notes}
}
async function actions(suffix:string,id:string,signal:AbortSignal) {
  const agent=agentFor(suffix,id)
  const enabled=new Map<string,Action>()
  if(!agent)return enabled
  function add(kind:string,label:string,description:string,parameters:Record<string,unknown>,run:Action['run']) {
    const name='lume_'+kind+'_'+enabled.size
    if(enabled.size>=64) throw Error('Selecione no máximo 64 ferramentas por VCS.')
    enabled.set(name,{spec:{name,description:(label+' · '+description).slice(0,800),parameters},label,run})
  }
  if(agent.automate===true) for(const kind of ['skills','plugins'] as const) {
    for(const item of list<Extension>('lume.'+kind+'.1'+suffix)) {
      if(!agent[kind]?.includes(item.id))continue
      if(kind==='skills') add('skill','Skill · '+item.name,
        item.text.match(/^description:\s*(.+)$/m)?.[1] || 'Consultar estas instruções quando forem relevantes.',
        {type:'object',properties:{}},async()=>item.text)
      else add('plugin','Plugin · '+item.name,'Aplicar a transformação local ao texto informado.',
        {type:'object',properties:{text:{type:'string'}},required:['text']},async args=>{
          if(typeof args.text!=='string')throw Error('O plugin precisa de texto.')
          return tool(item.text,args.text).output
        })
    }
  }
  const key='lume.mcp.1'+suffix+'.'+id
  const url=localStorage.getItem(key)
  const allowed=()=>list<string>(permissionKey(key))
  if(url && allowed().some(v=>JSON.parse(v)[0]===url)) {
    const client=await connectMcp(url,signal)
    for(const entry of client.tools) {
      const grant=permission(url,entry)
      if(!readOnly(entry)||!allowed().includes(grant)) continue
      if(!entry.inputSchema || !('type' in entry.inputSchema) || entry.inputSchema.type!=='object')
        throw Error('A ferramenta MCP precisa de um esquema de entrada do tipo objeto.')
      if(client.tools.filter(t=>t.name===entry.name).length!==1)throw Error('Nome MCP duplicado.')
      add('mcp','MCP · '+entry.name,entry.description??'',entry.inputSchema as Record<string,unknown>,async args=>{
        if(localStorage.getItem(key)!==url || !allowed().includes(grant)) throw Error('Permissão MCP revogada.')
        return client.call(entry.name,JSON.stringify(args))
      })
    }
  }
  return enabled
}

// A tool may run only after a complete, validated turn. Results are ephemeral
// user attachments. No system edits, private provider state or automatic retries.
export async function* runVcs(input:ChatRequest,suffix:string,signal:AbortSignal,send=reply):AsyncGenerator<ChatEvent> {
  const vcs=input.vcs
  if(!vcs || input.picture){yield* send(input,signal);return}
  const enabled=await actions(suffix,vcs.id,signal)
  const results:Attachment[]=[]
  const limit=Math.min(6,input.toolLimit??6)
  let used=0,prior=0
  for(let round=0;round<=3;round++) {
    signal.throwIfAborted()
    const available=round<3 && used<limit?[...enabled.values()].map(t=>t.spec):[]
    if(available.length && input.provider==='gemini' && input.code)
      throw Error('Desative Código no Gemini para usar as ações do VCS.')
    const last=input.messages.at(-1)!
    const messages=results.length?[...input.messages.slice(0,-1),{...last,files:[...last.files??[],...results]}]:input.messages
    const model=getModel(input.model)
    const size=estimate(input.system)+messages.reduce((n,m)=>n+estimate(m.text,m.files)+4,0)+estimate(JSON.stringify(available))
    if((available.length || results.length) && size+(input.maxTokens??0)>model.context)throw Error('Limite de contexto das ferramentas. Reduza os anexos.')
    const calls:Call[]=[]
    let finished=false,warning=false
    for await(const event of send({...input,messages,capabilities:available.length?available:undefined},signal)) {
      signal.throwIfAborted()
      if(event.type==='invoke') {
        if(!enabled.has(event.name) || !available.length || typeof event.args!=='string' || event.args.length>65536 || calls.length>=8)
          throw Error('Chamada não autorizada ou extensa demais.')
        calls.push(event)
      } else if(event.type==='done') {finished=true;break}
      else if(event.type==='error') throw Error(event.message)
      else {
        if(event.type==='warning')warning=true
        if(event.type==='usage') prior+=event.output
        yield event
      }
    }
    if(!finished || (warning && calls.length))throw Error('A transmissão da ferramenta foi interrompida.')
    if(!calls.length){yield {type:'done'};return}
    const validated=calls.map(call=>{
      let args
      try {args=JSON.parse(call.args)} catch {throw Error('Argumentos incompletos da ferramenta.')}
      if(!args || Array.isArray(args) || typeof args!=='object')throw Error('Argumentos inválidos da ferramenta.')
      return {name:call.name,action:enabled.get(call.name)!,args}
    })
    for(const {name,action,args} of validated) {
      if(used>=limit || !enabled.delete(name))continue
      signal.throwIfAborted()
      used++
      yield {type:'activity',label:'Consulta · '+action.label}
      signal.throwIfAborted()
      const value=await action.run(args)
      signal.throwIfAborted()
      if(value.length>32000)throw Error('Resultado extenso demais. Use uma consulta menor.')
      results.push({mime:'text/plain',name:action.label+'.txt',data:value||'(vazio)'})
    }
    yield {type:'activity',label:'Rodada '+(round+1)+' · '+prior+' tokens de saída acumulados'}
  }
}
