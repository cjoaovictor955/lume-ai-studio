import { runConnection } from './connections.ts'
import { speedStats } from './native.ts'
import type { Attachment, ChatEvent, ChatRequest, Message, Provider, Settings } from '../shared/types.ts'
import { catalogModel, getModel, modelEfforts, models, engines as providers, rememberModels, resolveModel, withModel } from '../shared/models.ts'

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
  servedModel?: string
  usage?: Extract<ChatEvent, { type: 'usage' }>
  priorUsage?: Extract<ChatEvent, { type: 'usage' }>[]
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
  elapsed: number
  reasoningMs: number
}
export interface Turn {
  prompt: Message
  answer: Answer
  pinned?: boolean
  favoritePrompt?: boolean
  favoriteAnswer?: boolean
  edited?: boolean
}
// Provider usage is per request. Keep the last request separate for the context gauge.
export function sessionUsage(turns:Turn[]) {
  let input=0,output=0,reasoning=0,measured=0,known=0,requests=0,lastInput:number|undefined
  for(const {answer} of turns){
    lastInput=undefined
    if(!answer.usage)continue
    measured++
    for(const item of [...answer.priorUsage??[],answer.usage]){
      requests++
      lastInput=(lastInput??0)+item.input
      input+=item.input
      output+=item.output
      if(item.reasoning!==undefined){reasoning+=item.reasoning;known++}
    }
  }
  return {input:measured?input:undefined,output:measured?output:undefined,
    reasoning:known?reasoning:undefined,lastInput,partial:measured<turns.length,partialReasoning:known>0 && known<requests}
}

export const pageSize = 12
export function visibleTurns(turns: Turn[], page: number) {
  const end = Math.max(0, turns.length - page * pageSize)
  return turns.slice(Math.max(0, end - pageSize), end)
}
export interface Conversation {
  id: string
  updated: number
  settings: Settings
  turns: Turn[]
  usageValid?: boolean
  draftTitle?: string
  name?: string
  folder?: string
  branch?: { parent: string, root: string, at: number, kind: string }
  temporary: boolean
}
export function conversation(settings: Settings, temporary = false): Conversation {
  return { id: crypto.randomUUID(), updated: Date.now(), settings, turns: [], temporary }
}
export type ListedMessage = { text: string, files?: Pick<Attachment,'name'>[] }
export type HistoryEntry = Omit<Conversation,'settings' | 'turns'> & {
  turns: (Pick<Turn,'favoritePrompt' | 'favoriteAnswer'> & { prompt: ListedMessage, answer: ListedMessage })[]
}

export function title(chat: HistoryEntry) {
  if (chat.name) return chat.name
  const first = chat.turns[0]?.prompt
  return first?.text.trim().slice(0, 80) || first?.files?.[0]?.name || chat.draftTitle || 'Nova conversa'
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
  if (m?.apiId && m.provider!=='studio' && !m.picture && (m.estimated || models.includes(m)) && !m.unavailable && limits && valid(limits.maxOutput) &&
    (limits.context === undefined || valid(limits.context))) {
    const levels = limits.efforts
    const efforts = m.provider === 'openrouter' || m.provider === 'deepseek'
      ? modelEfforts(m.provider,levels,Array.isArray(levels) && levels.includes('none')) : undefined
    rememberModels([catalogModel(m.provider,m.apiId,limits.context,limits.maxOutput,false,efforts)])
  }
  return withModel(getModel(value.model), value)
}
export function readDefaults(suffix=''): Settings {
  try {
    const value: Settings | null = JSON.parse(localStorage.getItem('lume.defaults.1'+suffix) ?? 'null')
    if (value && typeof value.system === 'string') return restoreSettings(value)
  } catch { /* Storage may be disabled. Use the built-in defaults. */ }
  return withModel(getModel())
}

export function forApi(turns: Turn[]): Message[] {
  return turns.flatMap(({ prompt, answer }): Message[] =>
    [{ role: 'user', text: prompt.text, files: prompt.files }, { role: 'assistant', text: answer.text, files: answer.files }])
}

export const number = (n: number) => n.toLocaleString('pt-BR')
export const short = (n: number) => n >= 1e6 ? number(Number((n / 1e6).toFixed(2))) + 'M' :
  n >= 1000 ? number(Number((n / 1000).toFixed(1))) + 'k' : String(n)

// Deliberately an estimate until a provider returns usage. Reasoning is not
// included in future messages and previous tool calls are never replayed.
export function estimate(text: string, files: Attachment[] = []) {
  const chars = text.length + files.reduce((n, f) => n + (f.mime === 'text/plain' ? f.data.length : 0), 0)
  return Math.ceil(chars / 3.5) + files.reduce((n, f) =>
    n + (f.mime === 'application/pdf' ? Math.max(1000, Math.ceil(f.data.length / 140)) :
      f.mime.startsWith('image/') ? 1024 : 0), 0)
}

export function contextCount(chat: Conversation) {
  return estimate(chat.settings.system) + forApi(chat.turns).reduce((n, m) => n + estimate(m.text, m.files) + 4, 0)
}

// Sample visible text only. Usage totals can include hidden reasoning.
// Keep one counter per second, never the full stream or per-chunk timestamps.
export function textMeter() {
  let firstTextMs: number | undefined
  let lastMs = 0
  const bins: number[] = []
  return {
    add(delta: string, ms: number) {
      if (!delta) return
      firstTextMs ??= ms
      lastMs = ms
      const index = Math.min(3600,Math.max(0,Math.floor((ms-firstTextMs)/1000)))
      while (bins.length <= index) bins.push(0)
      bins[index] += delta.length
    },
    finish() {
      const finishedAt = Date.now()
      if (firstTextMs === undefined || lastMs === firstTextMs) return { finishedAt, firstTextMs }
      return { finishedAt, firstTextMs, speed:speedStats(bins) }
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
    case 'activity': a.activities=[...a.activities??[],e.label]; break
    case 'invoke': throw Error('O modelo pediu uma ferramenta fora da Oficina.')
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
    case 'image': a.files = [...(a.files ?? []), e.file]; break
    case 'usage':
      if(a.usage)a.priorUsage=[...a.priorUsage??[],a.usage]
      a.usage=e
      break
    case 'warning': a.warnings = [...a.warnings, e.message]; break
    case 'error': throw new Error(e.message)
    case 'done': a.stage = undefined; break
  }
  return a
}

export const pages = import.meta.env?.MODE === 'pages'
const headers = { 'Content-Type': 'application/json', 'X-Lume': '1' }
export async function keys(provider?: Provider, key?: string, remember = false): Promise<Keys> {
  if (pages) return (await import('./direct.ts')).manageKeys(provider, key, remember)
  const response = await fetch('/api/keys', {
    headers, method: provider ? key === undefined ? 'DELETE' : 'PUT' : 'GET',
    body: provider && JSON.stringify({ provider, key }),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.message)
  return result
}

export async function* reply(request: ChatRequest, signal: AbortSignal): AsyncGenerator<ChatEvent> {
  if (request.provider==='studio') {
    const timeout = AbortSignal.timeout(900000)
    try {
      yield* runConnection(request,AbortSignal.any([signal,timeout]))
    } catch (error) {
      if (timeout.aborted) throw new Error('O servidor não respondeu em 15 minutos.')
      throw error
    }
    return
  }
  if (pages) {
    yield* (await import('./direct.ts')).direct(request, signal)
    return
  }
  const response = await fetch('/api/chat', { method: 'POST', headers, body: JSON.stringify(request), signal })
  if (!response.ok) {
    const result = await response.json().catch(() => undefined)
    signal.throwIfAborted()
    throw new Error(typeof result?.message === 'string' && result.message ? result.message :
      'Falha no servidor local (HTTP ' + response.status + ').')
  }
  if (!response.body) throw new Error('O navegador não recebeu a resposta.')
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let pending = ''
  try {
    for (;;) {
      const part = await reader.read()
      signal.throwIfAborted()
      const lines = part.done ? [pending] : part.value.split('\n')
      if (!part.done) {
        lines[0] = pending + lines[0]
        pending = lines.pop() ?? ''
      }
      for (const line of lines) {
        signal.throwIfAborted()
        if (!line.trim()) continue
        let event:ChatEvent
        try { event = JSON.parse(line) }
        catch { throw new Error('O servidor enviou uma resposta inválida ou incompleta.') }
        if (!event || typeof event.type !== 'string') throw new Error('Evento do servidor inválido.')
        yield event
        if (event.type === 'done') return
      }
      if (part.done) throw new Error('A resposta foi interrompida. Tente novamente.')
    }
  } finally {
    await reader.cancel()
  }
}

export const acceptFiles = 'image/png,image/jpeg,image/webp,application/pdf,text/plain,.txt,.md,.csv,.tsv,.json,.js,.ts,.jsx,.tsx,.html,.css,.sql,.py,.xml,.yaml,.yml,.log,.toml,.java,.cpp,.c,.rs,.go,.lua,.luau,.mjs,.cjs,.kt,.hpp,.cs,.swift,.vue,.svelte,.sh,.ps1,.ini,.graphql,.rb,.php,.dart,.tex,.rst,.jsonl,.ndjson'
export async function readFile(file: File): Promise<Attachment> {
  if (!file.size) throw new Error('O arquivo ' + file.name + ' está vazio.')
  const name = file.name
  const mime = file.type
  if (mime === 'image/png' || mime === 'image/webp' || mime === 'image/jpeg' || mime === 'application/pdf') {
    const data = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result).split(',')[1])
      reader.onerror = () => reject(new Error('Falha ao ler ' + name))
      reader.readAsDataURL(file)
    })
    return { name, data, mime }
  }
  if (mime.startsWith('text/') || acceptFiles.split(',').some(ext => ext.startsWith('.') && name.toLowerCase().endsWith(ext))) {
    const bytes = await file.arrayBuffer()
    let data: string
    try { data = new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
    catch { throw new Error('Salve ' + name + ' como texto em UTF-8 antes de anexar.') }
    if (data.includes('\0')) throw new Error(name + ' parece ser binário. Anexe um arquivo de texto em UTF-8.')
    if (!data.trim()) throw new Error('O arquivo ' + name + ' está vazio.')
    return { name, data, mime: 'text/plain' }
  }
  throw new Error('Use PNG, JPEG, WebP, PDF ou um arquivo de texto em UTF-8.')
}

export const exportFields = {
  prompts: 'Perguntas', replies: 'Respostas', queries: 'Pesquisas', sources: 'Fontes e links',
  thinking: 'Resumo do raciocínio', scripts: 'Código executado', outputs: 'Saídas do código',
  attachments: 'Nomes dos anexos', system: 'Prompt do sistema',
}

export type ExportOptions = Partial<Record<keyof typeof exportFields, boolean>>
export const plainOptions: ExportOptions = { prompts: true, replies: true }

export function exportParts(chat: Conversation, options: ExportOptions = plainOptions, markdown = false) {
  const parts: string[] = []
  function add(label: string, text?: string) {
    if (!text?.trim()) return
    if (parts.length) parts.push('\n\n')
    parts.push(markdown ? '## ' + label + '\n\n' : label + ': ', text)
  }
  if (options.system) add('Sistema', chat.settings.system)
  for (const { prompt, answer } of chat.turns) {
    if (options.prompts) add('Você', prompt.text)
    if (options.attachments) for (const f of prompt.files ?? []) add('Anexo', f.name)
    if (options.thinking) add('Resumo do raciocínio', answer.summary)
    if (options.queries) for (const q of answer.queries) add('Pesquisa', q)
    if (options.sources) for (const source of answer.sources) add('Fonte', source.title + ' — ' + source.url)
    if (options.scripts || options.outputs) for (const s of answer.scripts) {
      if (options.scripts) add('Código executado', s.code)
      if (options.outputs) add('Saída', s.output)
    }
    if (options.replies) add(markdown ? getModel(answer.model).label : 'Assistente', answer.text)
    if (options.attachments) for (const f of answer.files ?? []) add('Imagem gerada', f.name)
  }
  return parts
}

export function download(chat: Conversation, parts: string[], markdown: boolean) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob(parts, { type: markdown ? 'text/markdown' : 'text/plain;charset=utf-8' }))
  link.download = 'lume-' + chat.id.slice(0, 8) + (markdown ? '.md' : '.txt')
  link.hidden = true
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
