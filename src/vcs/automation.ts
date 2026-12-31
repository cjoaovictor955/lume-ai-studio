import {t} from '../ui/i18n.ts'
import {logic,type bindings} from '../platform/logic.ts'
import type {Attachment,Capability,ChatEvent,ChatRequest,Settings} from '../../shared/types.ts'
import {estimate,readFile,reply,textFileSize,validUsage} from '../chat/chat.ts'
import {maxBytes,messageBytes,messageSize,outputReserve} from '../chat/context.ts'
import {fold} from '../history/versions.ts'
import {passageRanker} from './relevance.ts'
import {getModel} from '../../shared/models.ts'
import {vision} from '../../server/providers/compatible.ts'
import {connectMcp,documentFile,list,passages,tool,type McpTool,type Extension} from './extensions.ts'
import type {Agent} from './vcsHistory.ts'

export const actionBounds={
  actionLimit:{label:'Ações por pergunta',initial:6,max:100},
  roundLimit:{label:'Rodadas extras',initial:3,max:50}
}
// Share one storage snapshot across synchronous checks, never across an await.
type Access={agent:Agent|undefined,skills?:Extension[],plugins?:Extension[],grants?:Set<string>}
export type Action={spec:Capability,label:string,check?:(access?:Access)=>void,run:(args:Record<string,unknown>,operation?:AbortSignal)=>Promise<string|Attachment[]>}
function bound(agent:Agent|undefined,k:keyof typeof actionBounds) {
  const rule=actionBounds[k]
  const n=agent?.[k]??rule.initial
  if(!Number.isInteger(n)||n<0||n>rule.max)throw Error(t('Revise os limites de ações na Oficina.','Check action limits in the Workshop.','Revisa los límites de acciones en el Taller.'))
  return n
}
function actionLimits(agent:Agent|undefined) {
  return {limit:bound(agent,'actionLimit'),rounds:bound(agent,'roundLimit')}
}
type ValidatedCall={name:string,args:Record<string,unknown>}
export const readOnly=(t:McpTool)=>t.annotations?.readOnlyHint===true &&
  (t.annotations.destructiveHint===undefined || t.annotations.destructiveHint===false)
export const permissionKey=(serverKey:string)=>serverKey+'.allowed'
export function permission(url:string,t:McpTool) {
  return JSON.stringify([url,t.name,t.description,t.inputSchema,t.annotations])
}
function agentFor(suffix:string,id:string) {
  return list<Agent>('lume.vcs.1'+suffix).find(a=>a.id===id)
}
function selectedExtension(agent:Agent|undefined,kind:'skills'|'plugins',id:string) {
  const ids=agent?.[kind]
  return agent?.automate===true && Array.isArray(ids) && ids.includes(id)
}
function checkAutomaticAccess(current:Agent|undefined,opened:Agent|undefined,deep:boolean) {
  if(!opened || current?.retrieve!==true || current.automatic!==true || (deep && current.deep!==true) || current.matchesOnly!==opened.matchesOnly ||
     current.docs.length!==opened.docs.length || current.docs.some((doc,i)=>doc.id!==opened.docs[i].id || doc.name!==opened.docs[i].name)) {
    throw Error(t('A consulta do VCS mudou. Reaplique o VCS na Oficina antes de enviar.',
      'VCS lookup changed. Reapply the VCS in the Workshop before sending.',
      'La consulta del VCS cambió. Vuelve a aplicar el VCS en el Taller antes de enviar.'))
  }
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
  remaining=getModel(s.model).context,space=maxBytes,only?:number,block?:number,includeImages=true) {
  const target=agentFor(suffix,s.vcs!.id)
  if(!target) throw Error(t('VCS ausente. Confira a Oficina e sincronize a conta.','VCS missing. Check the Workshop and sync your account.','Falta el VCS. Revisa el Taller y sincroniza tu cuenta.'))
  const automatic=s.vcs?.automatic && s.vcs.retrieve
  if(automatic)checkAutomaticAccess(target,target,only!==undefined)
  const model=getModel(s.model)
  const images=includeImages && (['openai','anthropic','gemini','studio'].includes(s.provider) || vision(model.apiId??model.id,s.provider))
  // This switch controls the initial selection. Deep tool calls have an explicit target.
  const selective=only===undefined && target.matchesOnly===true
  const {rank}=passageRanker(query,selective)
  const notes:string[]=[]
  const files:Attachment[]=[]
  const plan=new (logic().VcsReferencePlan)(remaining,space,selective)
  function offer(file:Attachment,rank:number) {
    const cost=estimate(file.name,[file])
    const bytes=messageBytes({role:'user',text:'',files:[file]})
    const skip=(name:string)=>notes.push(name+t(' · fora da seleção de contexto',' · outside selected context',' · fuera del contexto seleccionado'))
    const index=plan.offer(rank,cost,bytes)
    if(index===undefined){skip(file.name);return}
    // The plan already counts the incoming file. Keep only the surviving prefix.
    for(const removed of files.splice(plan.count()-1))skip(removed.name)
    files.splice(index,0,file)
  }
  try {
    for(const [index,doc] of target.docs.entries()) {
      signal.throwIfAborted()
      if(only!==undefined && index!==only)continue
      const file=await documentFile(suffix,doc.id)
      if(!file) {notes.push(doc.name+t(' · sincronização pendente',' · sync pending',' · sincronización pendiente'));continue}
      try {
        const isPDF=file.type==='application/pdf'||/\.pdf$/i.test(doc.name)
        const isImage=file.type.startsWith('image/')||/\.(png|jpe?g|webp)$/i.test(doc.name)
        const needMatch=plan.document(rank(doc.name))
        if(isImage) {
          if(needMatch)continue
          if(!images)notes.push(doc.name+t(' · requer modelo com visão',' · requires a vision model',' · requiere un modelo con visión'))
          else offer(await imageReference(file,doc.name),1)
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
          if(data)offer({mime:'text/plain',name:doc.name+' · bloco '+block,data},0)
          else notes.push(doc.name+t(' · fim do arquivo',' · end of file',' · fin del archivo'))
          continue
        }
        const found=isPDF?await (await import('./pdf.ts')).pdfPassages(file,query,signal,images,needMatch):await passages(file,query,signal,needMatch)
        if(!found.length){
          if(needMatch)continue
          notes.push(doc.name+t(' · sem trechos correspondentes',' · no matching passages',' · sin fragmentos coincidentes'))
          if(!isPDF && only===undefined){
            const preview=await file.slice(0,2400).text()
            if(preview.trim())offer({mime:'text/plain',name:doc.name+' · início',data:preview},0)
          }
          continue
        }
        for(const part of found) {
          if(typeof part==='string') offer({mime:'text/plain',name:doc.name,data:part},rank(part))
          else offer(part,1)
        }
      } catch(e) {
        signal.throwIfAborted()
        notes.push(doc.name+' · '+(e instanceof Error && e.message.startsWith('PDF ')?e.message:t('não foi possível ler o arquivo','could not read file','no se pudo leer el archivo')))
      }
    }
    signal.throwIfAborted()
    if(automatic)checkAutomaticAccess(agentFor(suffix,target.id),target,only!==undefined)
    return {files,notes:[...new Set(notes)]}
  } finally {plan.free()}
}
async function actions(suffix:string,input:Settings,signal:AbortSignal,agent?:Agent) {
  const id=input.vcs!.id
  const enabled=new Map<string,Action>()
  if(!agent)return enabled
  function add(kind:string,label:string,description:string,parameters:Record<string,unknown>,run:Action['run'],check:(access?:Access)=>void) {
    const name='lume_'+kind+'_'+enabled.size
    if(enabled.size>=64) throw Error(t('Selecione no máximo 64 ferramentas por VCS.','Select up to 64 tools per VCS.','Selecciona hasta 64 herramientas por VCS.'))
    enabled.set(name,{spec:{name,description:(label+' · '+description).slice(0,800),parameters},label,run,check})
  }
  if(agent.automate===true) for(const kind of ['skills','plugins'] as const) {
    const library='lume.'+kind+'.1'+suffix
    for(const item of list<Extension>(library)) {
      if(!selectedExtension(agent,kind,item.id))continue
      function authorizedText(access:Access={agent:agentFor(suffix,id)}) {
        const current=access.agent
        if(!selectedExtension(current,kind,item.id) ||
           !(access[kind]??=list<Extension>(library)).some(x=>x.id===item.id && x.name===item.name && x.text===item.text))
          throw Error(t('Permissão revogada ou item alterado. Confira a Oficina.','Permission revoked or item changed. Check the Workshop.','Permiso revocado o elemento modificado. Revisa el Taller.'))
        return item.text
      }
      if(kind==='skills') add('skill','Skill · '+item.name,
        item.text.match(/^description:\s*(.+)$/m)?.[1] || 'Consultar estas instruções quando forem relevantes.',
        {type:'object',properties:{}},async()=>authorizedText(),authorizedText)
      else add('plugin','Plugin · '+item.name,'Aplicar a transformação local ao texto informado.',
        {type:'object',properties:{text:{type:'string'}},required:['text']},async args=>{
          if(typeof args.text!=='string')throw Error(t('O plugin precisa de texto.','The plugin requires text.','El plugin necesita texto.'))
          return tool(authorizedText(),args.text).output
        },authorizedText)
    }
  }
  if(agent.deep===true && agent.retrieve===true && agent.automatic===true && input.vcs?.automatic && input.vcs.retrieve && agent.docs.length) {
    const check=(access:Access={agent:agentFor(suffix,id)})=>checkAutomaticAccess(access.agent,agent,true)
    const invalidQuery=()=>Error(t('Consulta inválida na biblioteca do VCS.','Invalid VCS library query.','Consulta no válida en la biblioteca del VCS.'))
    const validIndex=(value:unknown):value is number=>typeof value==='number' && Number.isSafeInteger(value) && value>=1
    if(agent.docs.map(d=>d.name).join(', ').length+agent.docs.length*6>590){
      add('catalog','Índice do VCS','Localize até 50 arquivos pelo nome. Para continuar, use inicio igual ao último número listado mais 1.',
        {type:'object',properties:{inicio:{type:'integer',minimum:1},busca:{type:'string'}}},async args=>{
          check()
          const {inicio:start=1,busca=''}=args
          if(!validIndex(start) || typeof busca!=='string')throw invalidQuery()
          const query=fold(busca)
          return agent.docs.flatMap((d,i)=>i>=start-1 && fold(d.name).includes(query)?[(i+1)+' '+d.name]:[]).slice(0,50).join('\n')
        },check)
    }
    add('document','Biblioteca do VCS','Consulte imagens, texto e PDF. Use arquivo, busca e opcionalmente pagina do PDF ou bloco de 8192 bytes. Índices começam em 1. Arquivos: '+agent.docs.map((d,i)=>(i+1)+' '+d.name).join(', '),
      {type:'object',properties:{arquivo:{type:'integer',minimum:1,maximum:agent.docs.length},busca:{type:'string'},
        pagina:{type:'integer',minimum:1},bloco:{type:'integer',minimum:1}},required:['arquivo','busca']},async (args,operation=signal)=>{
        const {arquivo,busca,pagina,bloco}=args
        if(!validIndex(arquivo) || arquivo>agent.docs.length || typeof busca!=='string' ||
           (pagina!==undefined && !validIndex(pagina)) || (bloco!==undefined && !validIndex(bloco)))throw invalidQuery()
        check()
        const query=(pagina?'página '+pagina+' ':'')+busca
        const result=await references(suffix,input,query,operation,getModel(input.model).context,maxBytes,arquivo-1,bloco)
        return result.files.length?result.files:result.notes.join(', ')
      },check)
  }
  const key='lume.mcp.1'+suffix+'.'+id
  const url=localStorage.getItem(key)
  const allowed=()=>list<string>(permissionKey(key))
  const initial=new Set(url?allowed():[])
  if(url && [...initial].some(value=>{
    // Discovery requires the same serialized contract used by the grant lookup.
    if(typeof value!=='string')return false
    try {
      const grant=JSON.parse(value)
      return Array.isArray(grant) && grant.length===5 && grant[0]===url && JSON.stringify(grant)===value &&
        typeof grant[1]==='string' && grant[1].trim() &&
        (grant[2]===null || typeof grant[2]==='string') && grant[3]?.type==='object' &&
        readOnly({name:grant[1],inputSchema:grant[3],annotations:grant[4]})
    } catch {return false}
  })) {
    const client=await connectMcp(url,signal)
    const current=new Set(allowed())
    if(localStorage.getItem(key)!==url || !agentFor(suffix,id))return enabled
    for(const entry of client.tools) {
      const grant=permission(url,entry)
      if(!readOnly(entry)||!initial.has(grant)||!current.has(grant)) continue
      if(!entry.inputSchema || !('type' in entry.inputSchema) || entry.inputSchema.type!=='object')
        throw Error(t('A ferramenta MCP precisa de um esquema de entrada do tipo objeto.','The MCP tool requires an object input schema.','La herramienta MCP necesita un esquema de entrada de tipo objeto.'))
      const check=(access:Access={agent:agentFor(suffix,id)})=>{
        if(!access.agent || localStorage.getItem(key)!==url || !(access.grants??=new Set(allowed())).has(grant))
          throw Error(t('Permissão MCP revogada.','MCP permission revoked.','Permiso MCP revocado.'))
      }
      add('mcp','MCP · '+entry.name,entry.description??'',entry.inputSchema as Record<string,unknown>,async (args,operation)=>{
        check()
        const result=await client.call(entry.name,JSON.stringify(args),operation)
        check()
        return result
      },check)
    }
  }
  return enabled
}

export async function voiceActions(suffix:string,settings:Settings,signal:AbortSignal){
  const id=settings.vcs?.id
  const agent=id?agentFor(suffix,id):undefined
  const {limit,rounds}=actionLimits(agent)
  const enabled=agent && limit && rounds?await actions(suffix,settings,signal,agent):new Map<string,Action>()
  const limits=()=>{
    const current=id?agentFor(suffix,id):undefined
    if(id&&!current)return {limit:0,rounds:0}
    return {limit:Math.min(limit,bound(current,'actionLimit')),rounds:Math.min(rounds,bound(current,'roundLimit'))}
  }
  return {enabled,limits}
}

// Check the combined message first. Under pressure stop at the first excluded file.
function compactResults(plan:bindings.VcsActionPlan,files:Attachment[]) {
  if(!files.length)return plan.fits(0,0)?0:undefined
  const all=messageSize({text:'',files})
  if(plan.fits(all.cost,all.bytes))return 0
  if(files.length===1)return undefined
  for(let i=files.length-1;i>=0;i--){
    const file=files[i]
    const size=messageSize({text:'',files:[file]})
    if(!plan.retain(size.cost,size.bytes,file.mime==='text/plain'?textFileSize(file).chars:0))break
  }
  return plan.dropped(files.length)
}

// A tool may run only after a complete, validated turn. Results are ephemeral
// user attachments. No system edits, private provider state or automatic retries.
export async function* runVcs(input:ChatRequest,suffix:string,signal:AbortSignal,send=reply):AsyncGenerator<ChatEvent> {
  const vcs=input.vcs
  if(!vcs || input.picture){yield* send(input,signal);return}
  const agent=agentFor(suffix,vcs.id)
  const {limit,rounds}=actionLimits(agent)
  const enabled=limit && rounds?await actions(suffix,input,signal,agent):new Map<string,Action>()
  const results:Attachment[]=[]
  const checks=new WeakMap<Attachment,Action['check']>()
  const system=messageSize({text:input.system})
  const {VcsActionPlan,VcsExecution,VcsRound}=logic()
  const plan=new VcsActionPlan(system.cost,system.bytes,!!input.system,limit,rounds)
  try {
    for(const message of input.messages){
      const size=messageSize(message)
      plan.message(size.cost,size.bytes)
    }
    const checkLimits=(current=agentFor(suffix,vcs.id))=>{
      if(!current || plan.used>bound(current,'actionLimit') || plan.round>bound(current,'roundLimit'))
        throw Error(t('Os limites de ações do VCS mudaram. Repita a pergunta.',
          'VCS action limits changed. Ask again.','Los límites de acciones del VCS cambiaron. Repite la pregunta.'))
    }
    while(plan.round<=rounds) {
      signal.throwIfAborted()
      let current=agentFor(suffix,vcs.id)
      const canOffer=()=>current && plan.can_offer_round(bound(current,'roundLimit')) && plan.can_act(bound(current,'actionLimit'))
      const available=canOffer()?[...enabled.values()].map(t=>t.spec):[]
      if(available.length && input.provider==='gemini' && input.code)
        throw Error(t('Desative Código no Gemini para usar as ações do VCS.','Disable Code in Gemini to use VCS actions.','Desactiva Código en Gemini para usar las acciones del VCS.'))
      const last=input.messages.at(-1)!
      const schema=messageSize({text:available.length ? JSON.stringify(available) : ''})
      // Roll over tool results only. The original prompt and history are immutable.
      plan.start_round(getModel(input.model).context,outputReserve(input),maxBytes,
        schema.cost,schema.bytes,!!results.length)
      const dropped=compactResults(plan,results)
      if(dropped===undefined)throw Error(t('Limite de contexto das ferramentas. Reduza os anexos.','Tool context limit reached. Reduce attachments.','Se alcanzó el límite de contexto de las herramientas. Reduce los adjuntos.'))
      if(dropped){
        results.splice(0,dropped)
        yield {type:'activity',label:t('Resultados anteriores fora do contexto · ','Earlier results outside context · ','Resultados anteriores fuera del contexto · ')+dropped}
        signal.throwIfAborted()
        current=agentFor(suffix,vcs.id)
        if(!canOffer())available.length=0
      }
      const messages=results.length?[...input.messages.slice(0,-1),{...last,files:[...last.files??[],...results]}]:input.messages
      let next:bindings.VcsRound=VcsRound.Interrupted
      // Discovery or another action can outlive permission to share files, descriptions or results.
      const access:Access={agent:current}
      if(vcs.automatic && vcs.retrieve)checkAutomaticAccess(access.agent,agent,false)
      if(plan.used)checkLimits(access.agent)
      const pending=new Set(results.map(file=>checks.get(file)))
      for(const spec of available)pending.add(enabled.get(spec.name)?.check)
      for(const check of pending)check?.(access)
      for await(const event of send({...input,messages,capabilities:available.length?available:undefined},signal)) {
        signal.throwIfAborted()
        if(event.type==='invoke') {
          if(!enabled.has(event.name) || !available.length || !plan.invoke(event))
            throw Error(t('Chamada não autorizada ou extensa demais.','Unauthorized or oversized call.','Llamada no autorizada o demasiado extensa.'))
        } else if(event.type==='done') {next=plan.finish_round(!!event.partialUsage);break}
        else if(event.type==='error') throw Error(event.message)
        else {
          if(event.type==='warning')plan.warning()
          if(event.type==='usage' && validUsage(event))plan.usage(event.output)
          yield event
        }
      }
      if(next===VcsRound.Interrupted)throw Error(t('A transmissão da ferramenta foi interrompida.','Tool stream interrupted.','Se interrumpió la transmisión de la herramienta.'))
      if(next===VcsRound.Done){
        yield plan.partial?{type:'done',partialUsage:true}:{type:'done'}
        return
      }
      const validated:ValidatedCall[]|null|undefined=plan.begin_batch()
      if(validated===undefined)throw Error(t('Argumentos incompletos da ferramenta.','Incomplete tool arguments.','Argumentos de herramienta incompletos.'))
      if(validated===null)throw Error(t('Argumentos inválidos da ferramenta.','Invalid tool arguments.','Argumentos de herramienta no válidos.'))
      for(const {name,args} of validated) {
        if(!plan.can_act())break
        const action=enabled.get(name)
        if(!action)continue
        const execution=plan.take(name,JSON.stringify([name,args]))
        if(execution===VcsExecution.Skip)continue
        if(execution===VcsExecution.Once)enabled.delete(name)
        signal.throwIfAborted()
        yield {type:'activity',label:t('Consulta · ','Query · ','Consulta · ')+action.label}
        signal.throwIfAborted()
        checkLimits()
        const value=await action.run(args)
        signal.throwIfAborted()
        checkLimits()
        if(typeof value!=='string'){
          results.push(...value)
          for(const f of value){
            checks.set(f,action.check)
            yield {type:'activity',label:t('Referência · ','Reference · ','Referencia · ')+f.name}
          }
          continue
        }
        if(value.length>32000)throw Error(t('Resultado extenso demais. Use uma consulta menor.','Result too large. Use a shorter query.','Resultado demasiado extenso. Usa una consulta más corta.'))
        const file:Attachment={mime:'text/plain',name:action.label+'.txt',data:value||'(vazio)'}
        checks.set(file,action.check)
        results.push(file)
      }
      for(const name of plan.repeated())enabled.delete(name)
      if(!results.length)throw Error(t('A ferramenta não retornou conteúdo.','The tool returned no content.','La herramienta no devolvió contenido.'))
      const count=plan.measured?' · '+plan.prior+(plan.partial?'*':'')+t(' tokens de saída acumulados',' output tokens so far',' tokens de salida acumulados'):''
      yield {type:'activity',label:t('Rodada ','Round ','Ronda ')+plan.round+count}
    }
  } finally {plan.free()}
}
