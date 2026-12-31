import {textSize} from './textSize.ts'
import {estimate} from './budget.ts'
export {estimate,estimateMeasured,textFileSize} from './budget.ts'
export {textSize}
import {nativeSessionUsage} from './sessionUsage.ts'
import {topic} from './topic.ts'
import {locale,t} from '../ui/i18n.ts'
import { runConnection } from '../models/connections.ts'
import {bindings,ensureLogic} from '../platform/logic.ts'
import type { Attachment, ChatEvent, ChatRequest, Message, Provider, Settings } from '../../shared/types.ts'
import { catalogModel, getModel, modelEfforts, models, outputLimit, engines as providers, rememberModels, resolveModel, withModel } from '../../shared/models.ts'

export function modelTitle(id: string) {
  const m = resolveModel(id)
  if (!m) return id
  const provider = providers[m.provider]
  return m.label.startsWith(provider + ' ') ? m.label : provider + ' · ' + m.label
}

export type Keys = Record<Provider, boolean> & {studio?:boolean}
export type Source = Extract<ChatEvent, { type: 'source' }>
export interface Answer extends Message {
  role: 'assistant'
  model: string
  expenses?:import('../../shared/media.ts').Expense[]
  servedModel?: string
  usage?: Extract<ChatEvent, { type: 'usage' }>
  priorUsage?: Extract<ChatEvent, { type: 'usage' }>[]
  partialUsage?: boolean
  stage?: Extract<ChatEvent, { type: 'status' }>['stage']
  summary: string
  activities?:string[]
  queries: string[]
  sources: Source[]
  scripts: Extract<ChatEvent, { type: 'code' }>[]
  warnings: string[]
  finishedAt?: number
  firstTextMs?: number
  speed?: { median: number, peak: number }
  delivery?: { average:number, duration:number, measured:boolean }
  inputBasis?: { units:number, signature:string }
  elapsed: number
  reasoningMs: number
}
export function contextWindow(tokens:number,limit:number) {
  const percent=tokens>=limit ? 100 : Math.min(99.99,Math.round(tokens*10000/limit)/100)
  return {remaining:Math.max(0,limit-tokens),percent}
}

export type Generation=Pick<Answer,'model'|'usage'|'priorUsage'|'partialUsage'|'finishedAt'> & {unpricedTools?:boolean}
export function generation(answer:Answer):Generation {
  const {model,usage,priorUsage,partialUsage,finishedAt}=answer
  const hasSearchCount=validTokens(usage?.webCalls) &&
    (!Array.isArray(priorUsage) || priorUsage.every(item=>validTokens(item?.webCalls)))
  const unpricedTools=!!((answer.files?.length && usage?.media?.kind!=='image' && answer.files.length!==(answer.expenses?.length??0) && usage?.costUsd===undefined) || answer.scripts?.length ||
    ((answer.queries?.length || answer.sources?.length) && !hasSearchCount))
  return {model:typeof model==='string'?model:'',usage,priorUsage,partialUsage,finishedAt,unpricedTools}
}
function editedGenerations(turn:Turn) {
  return turn.edited && Array.isArray(turn.generations) && turn.generations.length &&
    turn.generations.every(g=>typeof g?.model==='string') ? turn.generations : undefined
}
export function generations(turn:Turn):Generation[] {
  return editedGenerations(turn) ?? [generation(turn.answer)]
}

export interface Turn {
  voiceSession?:string
  // Edited answers keep accounting separate from the replacement's metadata.
  generations?: Generation[]
  quoteSize?: number
  prompt: Message
  answer: Answer
  pinned?: boolean
  favoritePrompt?: boolean
  favoriteAnswer?: boolean
  edited?: boolean
}
function validTokens(n: number | undefined, maximum = Number.MAX_SAFE_INTEGER): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= maximum
}

export function validUsage(item: Answer['usage']): item is NonNullable<Answer['usage']> {
  return !!item && validTokens(item.input) && validTokens(item.output)
}

// Aggregate one snapshot per request. Old or synced histories can lack some rounds.
export function sessionUsage(turns:Turn[]) {
  return nativeSessionUsage(turns,generations) ?? sessionUsageTypeScript(turns)
}

export function sessionUsageTypeScript(turns:Turn[]) {
  let input=0,output=0,reasoning=0,partial=false,known=0,requests=0,lastInput:number|undefined
  let cached=0,reported=0,lastCached:number|undefined
  for(const turn of turns){
    lastCached=undefined
    lastInput=undefined
    let turnCache=0,complete=true
    // Usage needs neither the pricing metadata nor copies of prior requests.
    const edited=editedGenerations(turn)
    for(let i=0;i<(edited?.length??1);i++){
      const answer=edited?edited[i]:turn.answer
      if(answer.partialUsage){partial=true;complete=false}
      const prior=answer.priorUsage
      const count=Array.isArray(prior)?prior.length:0
      for(let j=0;j<=count;j++){
        const item=j===count?answer.usage:prior?.[j]
        if(!validUsage(item) || !Number.isSafeInteger(input+item.input) || !Number.isSafeInteger(output+item.output)){
          complete=false
          partial=true
          continue
        }
        if(!validTokens(item.cached,item.input))complete=false
        else {turnCache+=item.cached;cached+=item.cached;reported++}
        requests++
        lastInput=(lastInput??0)+item.input
        input+=item.input
        output+=item.output
        if(validTokens(item.reasoning,item.output)){reasoning+=item.reasoning;known++}
      }
    }
    if(complete)lastCached=turnCache
  }
  return {...(lastCached!==undefined && {lastCached}),...(reported && {cached}),
    ...(reported>0 && reported<requests && {partialCache:true}),input:requests?input:undefined,output:requests?output:undefined,
    reasoning:known?reasoning:undefined,lastInput,partial,partialReasoning:known>0 && known<requests}
}

export const pageSize = 12
export function visibleTurns(turns: Turn[], page: number): Turn[] {
  ensureLogic()
  return bindings.visible_turns(turns,page,pageSize)
}
type UsageColumn=Record<'input'|'output'|'cached'|'reasoning',string>
export function usageTable(turns:Turn[]):{last:UsageColumn,total:UsageColumn,partial:boolean} {
  ensureLogic()
  const format=numberFormatter().format
  let partial=false
  // Rust packs two bits per cell. Keep locale formatting in the caller.
  function value(n:number|undefined,mark:number) {
    if(n===undefined)return '—'
    if(mark===2)return '—*'
    return mark===1?format(n)+'*':format(n)
  }
  function column(u:ReturnType<typeof sessionUsage>):UsageColumn {
    const marks=bindings.chat_usage_marks(u.input??NaN,u.output??NaN,u.cached??NaN,u.reasoning??NaN,
      u.partial,!!u.partialCache,u.partialReasoning)
    if(marks)partial=true
    return {input:value(u.input,marks&3),output:value(u.output,(marks>>2)&3),
      cached:value(u.cached,(marks>>4)&3),reasoning:value(u.reasoning,marks>>6)}
  }
  const total=column(sessionUsage(turns))
  const last=turns.length<2?{...total}:column(sessionUsage(turns.slice(-1)))
  return {last,total,partial}
}

export interface Conversation {
  id: string
  updated: number
  settings: Settings
  // Stored with the conversation only, never part of a provider request.
  beforeVcs?: StoredSettings
  turns: Turn[]
  expenses?:import('../../shared/media.ts').Expense[]
  starred?:boolean
  usageValid?: boolean
  draftTitle?: string
  autoTitle?:string
  organizedAt?:number
  name?: string
  folder?: string
  branch?: { parent: string, root: string, at: number, kind: string, manual?:boolean, thread?:string,
    change?:'prompt'|'answer'|'context', fresh?:boolean, created?:number }
  temporary: boolean
}
export function conversation(settings: Settings, temporary = false): Conversation {
  return { id: crypto.randomUUID(), updated: Date.now(), settings:{...settings}, turns: [], temporary }
}
// A VCS can also grant access to documents and tools. Keep it scoped to its chat.
export function chatDefaults({vcs: _vcs, ...settings}:Settings):Settings {
  // An existing Gemini cache can include documents and system instructions.
  if (settings.promptCache?.provider === 'gemini') delete settings.promptCache
  return {...settings,system:''}
}
export type ListedMessage = { text: string, files?: Pick<Attachment,'name'>[] }
export type HistoryEntry = Omit<Conversation,'settings' | 'beforeVcs' | 'turns'> & {
  turns: (Pick<Turn,'favoritePrompt' | 'favoriteAnswer'> & { prompt: ListedMessage, answer: ListedMessage })[]
}

export function opening(chat:HistoryEntry){
  const first=chat.turns[0]?.prompt
  if(!first)return ''
  ensureLogic()
  return bindings.opening_text(first.text) || first.files?.[0]?.name || ''
}
export function isPlaceholder(label:string|undefined){
  return label==='Nova conversa' || label==='New chat' || label==='Nuevo chat' ||
    (!!label && /^(?:oi|ol[áa]|bom dia|boa tarde|boa noite|hey|hi|hello|hola|tudo bem|continue)[!?.…\s]*$/iu.test(label))
}
export function automaticTitle(chat:HistoryEntry){
  const saved=chat.autoTitle
  if(saved && !isPlaceholder(saved)){
    if(saved!==chat.name || !chat.branch)return saved
    ensureLogic()
    if(!bindings.automatic_version(chat))return saved
  }
  return topic(chat.turns) || chat.turns[0]?.prompt.files?.[0]?.name
}
export function stableTopic(chat:Conversation):Conversation{
  if(chat.name || (chat.autoTitle && !isPlaceholder(chat.autoTitle)) || !chat.turns.length)return chat
  const autoTitle=automaticTitle(chat)
  return autoTitle?{...chat,autoTitle}:chat
}
export function title(chat: HistoryEntry) {
  return chat.name || automaticTitle(chat) || chat.draftTitle || t('Nova conversa','New chat','Nuevo chat')
}
interface StoredSettings extends Settings {
  limits?: { context?: number, maxOutput: number, efforts?: unknown }
}
export function storedSettings(settings: Settings): StoredSettings {
  const m = getModel(settings.model)
  return m.apiId ? { ...settings, limits:{
    context:m.estimated ? undefined : m.context, maxOutput:m.maxOutput,
    efforts:m.provider === 'openrouter' || m.provider === 'deepseek' ? m.efforts : undefined,
  } } : settings
}
export function restoreSettings(value: StoredSettings) {
  const m = resolveModel(value.model)
  const limits = value.limits
  const valid = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 100_000_000
  if (m && (m.apiId || limits?.context!==undefined) && m.provider!=='studio' && !m.picture && (m.estimated || models.includes(m)) && !m.unavailable && limits && valid(limits.maxOutput) &&
    (limits.context === undefined || valid(limits.context))) {
    const levels = limits.efforts
    const efforts = m.provider === 'openrouter' || m.provider === 'deepseek'
      ? modelEfforts(m.provider,levels,Array.isArray(levels) && levels.includes('none')) : undefined
    rememberModels([catalogModel(m.provider,m.apiId??m.id,limits.context,limits.maxOutput,false,efforts)])
  }
  const model=getModel(value.model)
  const settings=withModel(model,value)
  // Older versions allowed reserving the entire context for output.
  if(settings.maxTokens!==undefined && settings.maxTokens>outputLimit(model))settings.maxTokens=undefined
  return settings
}
export function readDefaults(suffix=''): Settings {
  try {
    const value: Settings | null = JSON.parse(localStorage.getItem('lume.defaults.1'+suffix) ?? 'null')
    if (value && typeof value.system === 'string') return chatDefaults(restoreSettings(value))
  } catch { /* Storage may be disabled. Use the built-in defaults. */ }
  return withModel(getModel())
}

export function forApi(turns: Turn[]): Message[] {
  const messages: Message[] = []
  turns.forEach(({ prompt, answer }) => {
    messages.push({ role: 'user', text: prompt.text, files: prompt.files },
      { role: 'assistant', text: answer.text, files: answer.files })
  })
  return messages
}

const numberFormats=new Map<ReturnType<typeof locale>,Intl.NumberFormat>()
function numberFormatter() {
  const language=locale()
  let formatter=numberFormats.get(language)
  if(!formatter){
    formatter=new Intl.NumberFormat(language)
    numberFormats.set(language,formatter)
  }
  return formatter
}
export const number = (n: number) => numberFormatter().format(n)
export function short(n: number) {
  if (n < 1000) return String(n)
  const thousands = Math.round(n / 100) / 10
  return thousands >= 1000 ? number(Math.round(n / 10000) / 100) + 'M' : number(thousands) + 'k'
}

export function contextCount(chat: Conversation) {
  // Count the two message envelopes without allocating the API payload.
  return estimate(chat.settings.system) + chat.turns.reduce((n, {prompt,answer}) =>
    n + estimate(prompt.text,prompt.files) + 4 + estimate(answer.text,answer.files) + 4, 0)
}

// A usage total can include non-text output or multiple requests.
export function visibleOutput(a:Answer) {
  const u=a.usage
  if(!validUsage(u) || !validTokens(u.reasoning,u.output) || u.reasoning===u.output ||
    u.media || u.webCalls || a.partialUsage || a.priorUsage?.length || a.scripts.length ||
    a.sources.length || a.queries.length || a.files?.length || a.activities?.length) return
  return u.output-u.reasoning
}

let deltaWeights:Uint8Array|undefined
// Weigh each delta once, including split UTF-16 pairs. Rust returns the
// counter with each update, so a frame can read it without another call.
export function textMeter() {
  ensureLogic()
  const weights=deltaWeights??=bindings.delivery_weights()
  let state:bindings.DeliveryMeter|undefined=new bindings.DeliveryMeter()
  let count=0
  return {
    average:(now:number)=>state?.average(now),
    tokens:()=>count,
    add(delta:string,ms:number) {
      if(!state || !delta)return
      // The bulk estimator avoids a JS loop for large Latin-only chunks.
      if(delta.length>128){
        count=state.add(textSize(delta).chars,ms)
        return
      }
      let quarters=0
      for(let i=0;i<delta.length;i++)quarters+=weights[delta.charCodeAt(i)>>>4]
      count=state.add(quarters/4,ms)
    },
    finish(answer?:Answer) {
      const finishedAt=Date.now(),firstTextMs=state?.first_ms
      const measured=answer&&visibleOutput(answer)
      const sample=state?.sample(measured)
      if(!sample)return {finishedAt,firstTextMs}
      const [duration,average,median,peak]=sample
      return {finishedAt,firstTextMs,speed:{median,peak},delivery:{average,duration,measured:measured!==undefined}}
    },
    dispose(){
      count=0
      state?.free()
      state=undefined
    },
  }
}

export function newAnswer(model: string): Answer {
  return { role: 'assistant', model, text: '', summary: '', sources: [], queries: [],
    scripts: [], warnings: [], elapsed: 0, reasoningMs: 0 }
}

export function applyEvent(answer: Answer, e: ChatEvent, elapsed: number): Answer {
  const a = { ...answer, elapsed }
  if (answer.stage === 'reasoning') a.reasoningMs += elapsed - answer.elapsed
  switch (e.type) {
    case 'activity':
      // VCS consumes each intermediate 'done' before running tools locally.
      a.stage = undefined
      a.activities = [...a.activities ?? [], e.label]
      break
    case 'invoke': throw Error(t('O modelo pediu uma ferramenta fora da Oficina.','The model requested a tool outside the Workshop.','El modelo solicitó una herramienta fuera del Taller.'))
    case 'model': a.servedModel = e.id; break
    case 'status': a.stage = e.stage; break
    case 'text': a.text += e.delta; a.stage = 'answer'; break
    case 'summary':
      if (e.delta && !a.text && !a.stage) a.stage = 'reasoning'
      a.summary += e.delta
      break
    case 'search': a.queries = [...a.queries, e.query]; break
    case 'source': a.sources = [...a.sources, e]; break
    case 'code': a.scripts = [...a.scripts, e]; break
    case 'image': if(e.expense)a.expenses=[...a.expenses??[],e.expense]; a.files = [...(a.files ?? []), e.file]; break
    case 'usage':
      if(!validUsage(e)){a.partialUsage=true;break}
      if(a.usage)a.priorUsage=[...a.priorUsage??[],a.usage]
      a.usage=e
      break
    case 'warning': a.warnings = [...a.warnings, e.message]; break
    case 'error': throw new Error(e.message)
    case 'done':
      if(e.partialUsage)a.partialUsage=true
      a.stage = undefined
      break
  }
  return a
}

export const pages = import.meta.env?.MODE === 'pages'
const headers = { 'Content-Type': 'application/json', 'X-Lume': '1' }
export async function keys(provider?: Provider, key?: string, remember = false): Promise<Keys> {
  if (pages) return (await import('../models/direct.ts')).manageKeys(provider, key, remember)
  const response = await fetch('/api/keys', {
    headers, method: provider ? key === undefined ? 'DELETE' : 'PUT' : 'GET',
    body: provider && JSON.stringify({ provider, key }),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.message)
  return result
}

// server/api.ts writes these two frequent events with JSON.stringify. Only
// accept complete, unescaped strings here. All other lines use JSON.parse.
const plainDelta = /^\{"type":"(text|summary)","delta":"([^"\\\x00-\x1f]*)"\}$/

export async function* reply(request: ChatRequest, signal: AbortSignal): AsyncGenerator<ChatEvent> {
  if (request.provider==='studio') {
    const timeout = AbortSignal.timeout(900000)
    try {
      yield* runConnection(request,AbortSignal.any([signal,timeout]))
    } catch (error) {
      if (timeout.aborted) throw new Error(t('O servidor não respondeu em 15 minutos.','The server did not respond within 15 minutes.','El servidor no respondió en 15 minutos.'))
      throw error
    }
    return
  }
  if (pages) {
    yield* (await import('../models/direct.ts')).direct(request, signal)
    return
  }
  const response = await fetch('/api/chat', { method: 'POST', headers, body: JSON.stringify(request), signal })
  if (!response.ok) {
    const result = await response.json().catch(() => undefined)
    signal.throwIfAborted()
    throw new Error(typeof result?.message === 'string' && result.message ? result.message :
      t('Falha no servidor local (HTTP ','Local server error (HTTP ','Error del servidor local (HTTP ') + response.status + ').')
  }
  if (!response.body) throw new Error(t('O navegador não recebeu a resposta.','The browser did not receive the response.','El navegador no recibió la respuesta.'))
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  try {
    for (;;) {
      signal.throwIfAborted()
      const {done, value} = await reader.read()
      signal.throwIfAborted()
      const chunk = done ? decoder.decode() + '\n' : decoder.decode(value, {stream:true})
      // Search only the new text, even when a large JSON line spans many reads.
      let start = 0
      for (let end = chunk.indexOf('\n'); end !== -1; end = chunk.indexOf('\n', start)) {
        const line = pending + chunk.slice(start, end)
        pending = ''
        start = end + 1
        signal.throwIfAborted()
        if (!line.trim()) continue
        let event:ChatEvent
        const match = line.length <= 1024 && plainDelta.exec(line)
        try { event = match ? {type:match[1],delta:match[2]} : JSON.parse(line) }
        catch { throw new Error(t('O servidor enviou uma resposta inválida ou incompleta.','The server returned an incomplete or invalid response.','El servidor envió una respuesta incompleta o no válida.')) }
        if (!event || typeof event.type !== 'string') throw new Error(t('Evento do servidor inválido.','Invalid server event.','Evento del servidor no válido.'))
        yield event
        if (event.type === 'done') return
      }
      if (done) throw new Error(t('A resposta foi interrompida. Tente novamente.','Response interrupted. Try again.','Respuesta interrumpida. Inténtalo de nuevo.'))
      pending += chunk.slice(start)
    }
  } finally {
    await reader.cancel()
  }
}

export const acceptFiles = 'image/png,image/jpeg,image/webp,application/pdf,text/plain,.txt,.md,.csv,.tsv,.json,.js,.ts,.jsx,.tsx,.html,.css,.sql,.py,.xml,.yaml,.yml,.log,.toml,.java,.cpp,.c,.rs,.go,.lua,.luau,.mjs,.cjs,.kt,.hpp,.cs,.swift,.vue,.svelte,.sh,.ps1,.ini,.graphql,.rb,.php,.dart,.tex,.rst,.jsonl,.ndjson'
export async function readFile(file: File): Promise<Attachment> {
  if (!file.size) throw new Error(t('O arquivo ','The file ','El archivo ') + file.name + t(' está vazio.',' is empty.',' está vacío.'))
  const name = file.name
  const mime = file.type
  if (mime === 'image/png' || mime === 'image/webp' || mime === 'image/jpeg' || mime === 'application/pdf') {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1])
      reader.onerror = () => reject(new Error(t('Falha ao ler ','Failed to read ','Error al leer ') + name))
      reader.readAsDataURL(file)
    })
    return { name, data, mime }
  }
  if (mime.startsWith('text/') || acceptFiles.split(',').some(ext => ext.startsWith('.') && name.toLowerCase().endsWith(ext))) {
    const bytes = await file.arrayBuffer()
    let data: string
    try { data = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
    catch { throw new Error(t('Salve ','Save ','Guarda ') + name + t(' como texto em UTF-8 antes de anexar.',' as UTF-8 text before attaching.',' como texto UTF-8 antes de adjuntarlo.')) }
    if (data.includes('\0')) throw new Error(name + t(' parece ser binário. Anexe um arquivo de texto em UTF-8.',' appears to be binary. Attach a UTF-8 text file.',' parece ser binario. Adjunta un archivo de texto UTF-8.'))
    if (!data.trim()) throw new Error(t('O arquivo ','The file ','El archivo ') + name + t(' está vazio.',' is empty.',' está vacío.'))
    return { name, data, mime: 'text/plain' }
  }
  throw new Error(t('Use PNG, JPEG, WebP, PDF ou um arquivo de texto em UTF-8.','Use PNG, JPEG, WebP, PDF or UTF-8 text.','Usa PNG, JPEG, WebP, PDF o texto UTF-8.'))
}

export const exportFields = {
  prompts: 'Perguntas', replies: 'Respostas', queries: 'Pesquisas', sources: 'Fontes e links',
  thinking: 'Resumo do raciocínio', scripts: 'Código executado', outputs: 'Saídas do código',
  attachments: 'Nomes dos anexos', system: 'Prompt do sistema',
}

export type ExportOptions = Partial<Record<keyof typeof exportFields, boolean>>
export const plainOptions: ExportOptions = { prompts: true, replies: true }

interface ExportPlan {
  system?: string
  prompts?: string
  extra?: Partial<Record<'attachments'|'thinking'|'queries'|'sources'|'scripts'|'outputs',string>>
  replies?: string
  model?: {prefix:string, suffix:string}
  generated?: string
  separator: string
  sourceSeparator: string
}

export function exportParts(chat: Conversation, options: ExportOptions = plainOptions, markdown = false): string[] {
  ensureLogic()
  const plan: ExportPlan = bindings.chat_export_plan(options,markdown,{
    system:t('Sistema','System','Sistema'),
    prompts:t('Você','You','Tú'),
    attachments:t('Anexo','Attachment','Adjunto'),
    thinking:t('Resumo do raciocínio','Reasoning summary','Resumen del razonamiento'),
    queries:t('Pesquisa','Search','Búsqueda'),
    sources:t('Fonte','Source','Fuente'),
    scripts:t('Código executado','Executed code','Código ejecutado'),
    outputs:t('Saída','Output','Salida'),
    replies:t('Assistente','Assistant','Asistente'),
    generated:t('Imagem gerada','Generated image','Imagen generada'),
  })
  // The plan selects and formats headings once. Keep JS references for the
  // Blob and avoid a Wasm round trip for each text, file or script.
  const {system,prompts,extra,replies,model,generated,separator,sourceSeparator} = plan
  const parts:string[] = []
  function add(header:string, text?:string) {
    if (!text?.trim()) return
    if (parts.length) parts.push(separator)
    parts.push(header,text)
  }
  if (system) add(system,chat.settings.system)
  for (const {prompt,answer} of chat.turns) {
    if (prompts) add(prompts,prompt.text)
    if (extra) {
      if (extra.attachments) for (const file of prompt.files ?? []) add(extra.attachments,file.name)
      if (extra.thinking) add(extra.thinking,answer.summary)
      if (extra.queries) for (const query of answer.queries) add(extra.queries,query)
      if (extra.sources) for (const source of answer.sources) add(extra.sources,source.title + sourceSeparator + source.url)
      if (extra.scripts || extra.outputs) for (const script of answer.scripts) {
        if (extra.scripts) add(extra.scripts,script.code)
        if (extra.outputs) add(extra.outputs,script.output)
      }
    }
    if (replies) add(replies,answer.text)
    if (model) add(model.prefix + (resolveModel(answer.model)?.label ?? answer.model) + model.suffix,answer.text)
    if (generated) for (const file of answer.files ?? []) add(generated,file.name)
  }
  return parts
}

export function download(chat: Conversation, parts: string[], markdown: boolean) {
  ensureLogic()
  const [filename,type] = bindings.chat_export_file(chat.id,markdown)
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(parts, { type }))
  link.download = filename
  link.hidden = true
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
