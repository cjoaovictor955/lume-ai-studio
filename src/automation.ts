import type {Attachment,Capability,ChatEvent,ChatRequest,Settings} from '../shared/types.ts'
import {estimate,readFile,reply} from './chat.ts'
import {maxBytes,messageBytes} from './context.ts'
import {fold} from './versions.ts'
import {getModel} from '../shared/models.ts'
import {vision} from '../server/compatible.ts'
import {connectMcp,documentFile,list,passages,tool,type McpTool,type Doc,type Extension} from './extensions.ts'

export const actionBounds={
  actionLimit:{label:'Ações por pergunta',initial:6,max:100},
  roundLimit:{label:'Rodadas extras',initial:3,max:50}
}
type Agent={id:string,deep?:boolean,automatic?:boolean,retrieve?:boolean,actionLimit?:number,roundLimit?:number,docs:Doc[],skills?:string[],plugins?:string[],automate?:boolean}
type Action={spec:Capability,label:string,run:(args:Record<string,unknown>)=>Promise<string|Attachment[]>}
function bound(agent:Agent|undefined,k:keyof typeof actionBounds) {
  const rule=actionBounds[k]
  const n=agent?.[k]??rule.initial
  if(!Number.isInteger(n)||n<0||n>rule.max)throw Error('Revise os limites de ações na Oficina.')
  return n
}
type Call=Extract<ChatEvent,{type:'invoke'}>
export const readOnly=(t:McpTool)=>t.annotations?.readOnlyHint===true && t.annotations.destructiveHint!==true
export const permissionKey=(serverKey:string)=>serverKey+'.allowed'
export function permission(url:string,t:McpTool) {
  return JSON.stringify([url,t.name,t.description,t.inputSchema,t.annotations])
}
function agentFor(suffix:string,id:string) {
  return list<Agent>('lume.vcs.1'+suffix).find(a=>a.id===id)
}
async function imageReference(file:File,name:string):Promise<Attachment> {
  const type=/^image\/(png|webp|jpeg)$/.test(file.type)?file.type:
    /\.png$/i.test(name)?'image/png':/\.webp$/i.test(name)?'image/webp':'image/jpeg'
  if(file.size<=512*1024)return readFile(new File([file],name,{type}))
  const bitmap=await createImageBitmap(file)
  try {
    const canvas=document.createElement('canvas')
    const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height))
    canvas.width=Math.max(1,Math.round(bitmap.width*scale))
    canvas.height=Math.max(1,Math.round(bitmap.height*scale))
    const ctx=canvas.getContext('2d')!
    ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height)
    ctx.drawImage(bitmap,0,0,canvas.width,canvas.height)
    return {name:name+'.jpg',mime:'image/jpeg',data:canvas.toDataURL('image/jpeg',.84).split(',')[1]}
  } finally {bitmap.close()}
}

export async function references(suffix:string,s:Settings,query:string,signal:AbortSignal,
  remaining=getModel(s.model).context,space=maxBytes,only?:number,block?:number) {
  const target=agentFor(suffix,s.vcs!.id)
  if(!target) throw Error('VCS ausente. Confira a Oficina e sincronize a conta.')
  const model=getModel(s.model)
  const images=['openai','anthropic','gemini','studio'].includes(s.provider) || vision(model.apiId??model.id,s.provider)
  const terms=[...new Set(fold(query.slice(0,2000)).match(/[\p{L}\d_-]{3,}/gu)??[])].slice(0,24)
  const rank=(text:string)=>{const key=fold(text);return terms.reduce((n,t)=>n+Number(key.includes(t)),0)}
  const notes:string[]=[]
  const candidates:{file:Attachment,score:number,cost:number,bytes:number}[]=[]
  // Keep the highest-ranked passages across files, independent of library size.
  const budget=Math.max(0,Math.floor(remaining*.4))
  let used=0,totalBytes=0
  function offer(file:Attachment,score:number) {
    const cost=estimate(file.name,[file])+8
    const bytes=messageBytes({role:'user',text:'',files:[file]})
    totalBytes+=bytes
    candidates.push({file,score,cost,bytes})
    candidates.sort((a,b)=>b.score-a.score)
    used+=cost
    while((used>budget || totalBytes>space) && candidates.length){
      const removed=candidates.pop()!
      totalBytes-=removed.bytes
      used-=removed.cost
      notes.push(removed.file.name+' · fora da seleção de contexto')
    }
  }
  for(const [index,doc] of target.docs.entries()) {
    signal.throwIfAborted()
    if(only!==undefined && index!==only)continue
    const file=await documentFile(suffix,doc.id)
    if(!file) {notes.push(doc.name+' · sincronização pendente');continue}
    try {
      const isPDF=file.type==='application/pdf'||/\.pdf$/i.test(doc.name)
      const isImage=file.type.startsWith('image/')||/\.(png|jpe?g|webp)$/i.test(doc.name)
      const score=rank(doc.name)*5
      if(isImage) {
        if(!images)notes.push(doc.name+' · requer modelo com visão')
        else offer(await imageReference(file,doc.name),score+1)
        continue
      }
      if(!isPDF && block!==undefined){
        const start=(block-1)*8192
        // Keep UTF-8 code points crossing the boundary in the preceding block.
        const raw=new Uint8Array(await file.slice(start,start+8195).arrayBuffer())
        let left=0,right=Math.min(raw.length,8192)
        while((raw[left]&192)===128)left++
        while((raw[right]&192)===128)right++
        const data=new TextDecoder('utf-8',{fatal:true}).decode(raw.subarray(left,right))
        if(data)offer({mime:'text/plain',name:doc.name+' · bloco '+block,data},score)
        else notes.push(doc.name+' · fim do arquivo')
        continue
      }
      const found=isPDF?await (await import('./pdf.ts')).pdfPassages(file,query,signal,images):await passages(file,query,signal)
      if(!found.length){
        notes.push(doc.name+' · sem trechos correspondentes')
        if(!isPDF && only===undefined){
          const preview=await file.slice(0,2400).text()
          if(preview)offer({mime:'text/plain',name:doc.name+' · início',data:preview},score)
        }
        continue
      }
      for(const part of found) {
        if(typeof part==='string') offer({mime:'text/plain',name:doc.name,data:part},score+rank(part))
        else offer(part,score+1)
      }
    } catch(e) {
      signal.throwIfAborted()
      notes.push(doc.name+' · '+(e instanceof Error && e.message.startsWith('PDF ')?e.message:'não foi possível ler o arquivo'))
    }
  }
  signal.throwIfAborted()
  return {files:candidates.map(c=>c.file),notes:[...new Set(notes)]}
}
async function actions(suffix:string,input:ChatRequest,signal:AbortSignal,agent?:Agent) {
  const id=input.vcs!.id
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
  if(agent.deep===true && agent.retrieve && agent.automatic && input.vcs?.automatic && input.vcs.retrieve && agent.docs.length) {
    add('document','Biblioteca do VCS','Busque trechos com termos diferentes. Informe o número do arquivo e, opcionalmente, página do PDF ou bloco de texto (8192 bytes), iniciando em 1. Arquivos: '+agent.docs.map((d,i)=>(i+1)+' '+d.name).join(', '),
      {type:'object',properties:{arquivo:{type:'integer',minimum:1,maximum:agent.docs.length},busca:{type:'string'},
        pagina:{type:'integer',minimum:1},bloco:{type:'integer',minimum:1}},required:['arquivo','busca']},async args=>{
        const index=Number(args.arquivo)-1
        if(!Number.isInteger(index)||index<0||index>=agent.docs.length || typeof args.busca!=='string' ||
          [args.pagina,args.bloco].some(v=>v!==undefined && (typeof v!=='number'||!Number.isSafeInteger(v)||v<1)))
          throw Error('Consulta inválida na biblioteca do VCS.')
        const current=agentFor(suffix,id)
        if(!current?.deep || !current.automatic || !current.retrieve || current.docs[index]?.id!==agent.docs[index].id)
          throw Error('Biblioteca alterada. Repita a pergunta.')
        const query=(args.pagina?'página '+args.pagina+' ':'')+args.busca
        const result=await references(suffix,input,query,signal,getModel(input.model).context,maxBytes,index,Number(args.bloco)||undefined)
        return result.files.length?result.files:result.notes.join(', ')
      })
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
  const agent=agentFor(suffix,vcs.id)
  const limit=bound(agent,'actionLimit')
  const rounds=bound(agent,'roundLimit')
  const enabled=limit && rounds?await actions(suffix,input,signal,agent):new Map<string,Action>()
  const results:Attachment[]=[]
  const seen=new Set<string>()
  let used=0,prior=0
  for(let round=0;round<=rounds;round++) {
    signal.throwIfAborted()
    const available=round<rounds && used<limit?[...enabled.values()].map(t=>t.spec):[]
    if(available.length && input.provider==='gemini' && input.code)
      throw Error('Desative Código no Gemini para usar as ações do VCS.')
    const last=input.messages.at(-1)!
    const base=estimate(input.system)+input.messages.reduce((n,m)=>n+estimate(m.text,m.files)+4,0)+estimate(JSON.stringify(available))
    const room=getModel(input.model).context-(input.maxTokens??0)-base
    const bytes=maxBytes-input.system.length*2-input.messages.reduce((n,m)=>n+messageBytes(m),0)
    // Roll over tool results only. The original prompt and history are immutable.
    const excess=()=>estimate('',results)>room || messageBytes({role:'user',text:'',files:results})>bytes
    let dropped=0
    while(results.length>1 && excess()){results.shift();dropped++}
    if((available.length || results.length) && excess())throw Error('Limite de contexto das ferramentas. Reduza os anexos.')
    if(dropped)yield {type:'activity',label:'Resultados anteriores fora do contexto · '+dropped}
    const messages=results.length?[...input.messages.slice(0,-1),{...last,files:[...last.files??[],...results]}]:input.messages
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
      if(used>=limit)break
      if(!enabled.has(name))continue
      const signature=JSON.stringify([name,args])
      if(seen.has(signature)){enabled.delete(name);continue}
      seen.add(signature)
      if(!/^lume_(document|mcp)_/.test(name))enabled.delete(name)
      signal.throwIfAborted()
      used++
      yield {type:'activity',label:'Consulta · '+action.label}
      signal.throwIfAborted()
      const value=await action.run(args)
      signal.throwIfAborted()
      if(typeof value!=='string'){
        results.push(...value)
        for(const f of value)yield {type:'activity',label:'Referência · '+f.name}
        continue
      }
      if(value.length>32000)throw Error('Resultado extenso demais. Use uma consulta menor.')
      results.push({mime:'text/plain',name:action.label+'.txt',data:value||'(vazio)'})
    }
    if(!results.length)throw Error('A ferramenta não retornou conteúdo.')
    yield {type:'activity',label:'Rodada '+(round+1)+' · '+prior+' tokens de saída acumulados'}
  }
}
