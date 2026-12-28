import {imageEstimate,measured} from '../../shared/media.ts'
import { acceptsWav, resolveModel, supportsPro } from '../../shared/models.ts'
import type { Adapter, Attachment, ChatEvent, ChatRequest, Message } from '../../shared/types.ts'
import { cacheRead, isRecord, PublicError, requestCache, streamJSON, upstreamError } from '../transport.ts'

type InputPart =
  | { type: 'input_text', text: string }
  | { type:'input_audio', audio_url:string }
  | { type: 'input_file', filename: string, file_data: string }
  | { type: 'input_image', image_url: string, detail: 'auto' }

type InputMessage =
  | { role: 'assistant', content: string }
  | { role: 'user'|'developer', content: (InputPart & { prompt_cache_breakpoint?: { mode:'explicit' } })[] }

function attachment(file: Attachment): InputPart {
  if (file.mime === 'text/plain') return { type: 'input_text', text: `Arquivo ${file.name}\n${file.data}` }
  const data = `data:${file.mime};base64,${file.data}`
  return file.mime === 'application/pdf'
    ? { type: 'input_file', filename: file.name, file_data: data }
    : { type: 'input_image', image_url: data, detail: 'auto' }
}

function input(messages: Message[]) {
  // Resend generated images as references, without persisting a provider response ID.
  return messages.flatMap((message, index): InputMessage[] => {
    if (message.role === 'assistant') return message.text ? [{ role: 'assistant', content: message.text }] : []
    const previous = messages[index - 1]
    const images = previous?.role === 'assistant' ? previous.files : undefined
    const content: InputPart[] = []
    if (images?.length) {
      content.push({ type: 'input_text', text: 'Imagens da resposta anterior do assistente' }, ...images.map(attachment))
    }
    if (message.text) content.push({ type: 'input_text', text: message.text })
    if (message.files) content.push(...message.files.map(attachment))
    return [{ role: 'user', content }]
  })
}

function requestBody(request: ChatRequest) {
  const { model, system, messages, effort, maxTokens, temperature, web, code, image } = request
  const apiId = resolveModel(model)?.apiId ?? model
  // Only request summaries for known reasoning models and their dated snapshots.
  const base = apiId.replace(/-\d{4}-\d{2}-\d{2}$/, '')
  const preset = resolveModel(base)
  // Dedicated Pro models start at medium, so 'low' alone misses them.
  const supportsSummary = preset?.provider === 'openai' &&
    preset.efforts.some(level => level !== 'auto' && level !== 'none')
  const selected=resolveModel(model)
  const mode=request.pro===true && selected && supportsPro(selected) ? 'pro' : undefined
  const entries=input(messages)
  if(request.audioWav!==undefined){
    const last=entries.at(-1)
    if(!selected || !acceptsWav(selected) || last?.role!=='user' || !request.lab)
      throw new PublicError('Modelo incompatível com áudio.')
    last.content.unshift({type:'input_audio',audio_url:'data:audio/wav;base64,'+request.audioWav})
  }
  const cache = requestCache(request)
  const policy = cache?.provider === 'openai' ? cache : undefined
  const explicit = policy?.mode === 'explicit'
  if (explicit) {
    // Top-level instructions cannot be marked. Keep the instruction role and
    // literal content, without sending a second copy after the input.
    if (system) entries.unshift({role:'developer',content:[{type:'input_text',text:system}]})
    const first = entries[0]
    const block = first?.role !== 'assistant' && first?.content.at(-1)
    if (!block) throw new PublicError('Não há conteúdo para marcar no cache de prompt.')
    block.prompt_cache_breakpoint = {mode:'explicit'}
  }
  const tools = []
  for(const fn of request.capabilities??[])tools.push({type:'function',name:fn.name,description:fn.description,parameters:fn.parameters,strict:false})
  const include = []
  if (web) {
    tools.push({ type: 'web_search' })
    include.push('web_search_call.action.sources')
  }
  if (code) {
    tools.push({ type: 'code_interpreter', container: { type: 'auto', memory_limit: request.memory } })
    include.push('code_interpreter_call.outputs')
  }
  if (image) tools.push({ type: 'image_generation', output_format: 'png' })

  return {
    model: apiId, input: entries, instructions: explicit ? undefined : system || undefined, stream: !/^(?:gpt-5(?:\.\d+)?-pro|o[13]-pro)$/.test(base), store: false,
    prompt_cache_key:policy?.key, prompt_cache_retention:policy?.retention,
    prompt_cache_options:policy?.mode ? {mode:policy.mode,ttl:policy.ttl} : undefined,
    tools, include, max_output_tokens: maxTokens,
    max_tool_calls: tools.length ? request.toolLimit : undefined,
    top_p: effort==='none' ? request.topP : undefined,
    temperature: effort === 'none' ? temperature : undefined,
    reasoning: effort === 'auto'
      ? (supportsSummary || mode ? { mode, summary: supportsSummary ? 'auto' : undefined } : undefined)
      : { effort, mode, summary: effort === 'none' ? undefined : 'auto' },
  }
}

type Item = Record<string, unknown>
type Source = Extract<ChatEvent, { type: 'source' }>

function records(value: unknown): Item[] {
  return Array.isArray(value) ? value.filter(isRecord) : []
}

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

function stage(type: unknown) {
  switch (type) {
    case 'reasoning': return 'reasoning'
    case 'web_search_call': return 'web'
    case 'code_interpreter_call': return 'code'
    case 'image_generation_call': return 'image'
    case 'message': return 'answer'
  }
}

function* searches(action: Item, seen:Set<string>): Generator<ChatEvent> {
  const queries = Array.isArray(action.queries) && action.queries.length ? action.queries : [action.query]
  for (const query of action.type==='find_in_page' ? [action.pattern] : queries) {
    if (typeof query !== 'string' || !query.trim() || seen.has(query)) continue
    seen.add(query)
    yield { type: 'search', query }
  }
}

async function* responses(request:ChatRequest,key:string,signal:AbortSignal){
  const url='https://api.openai.com/v1/responses'
  const headers={Authorization:'Bearer '+key}
  const body=requestBody(request)
  if(body.stream)return yield* streamJSON(url,headers,body,signal)
  // Dedicated Pro IDs may only return a complete Response, not an SSE stream.
  const result=await fetch(url,{method:'POST',headers:{...headers,'Content-Type':'application/json'},
    body:JSON.stringify(body),signal,redirect:'error',credentials:'omit',referrerPolicy:'no-referrer'})
  if(!result.ok)throw new PublicError(upstreamError(result.status,result.headers.get('retry-after')))
  const response=await result.json()
  if(!isRecord(response) || !['completed','incomplete'].includes(String(response.status)))throw new PublicError('A OpenAI não concluiu o pedido.')
  yield {type:'response.'+response.status,response}
}

export const openai: Adapter = async function* (request, key, signal) {
  const stream=responses(request,key,signal)
  const sources = new Map<string, Source>()
  const finished = new Set<string>()
  const web = new Map<string,{queries:Set<string>,search?:boolean}>()
  const streamed = { text: new Map<string, string>(), summary: new Map<string, string>() }
  const itemIds = new Map<number, string>()
  const aliases = new Map<string, string>()
  let hasAnswer = false, hasCall=false
  let imageCount = 0

  // A delta can identify its item by position before a later event supplies the id.
  function itemKey(id: unknown, index: unknown) {
    let name = typeof id === 'string' ? id : ''
    if (typeof index === 'number') {
      const previous = itemIds.get(index)
      const position = 'index:' + index
      // Only bind an anonymous position. Distinct ids can never be merged.
      if (name && previous === '' && !aliases.has(name)) aliases.set(name, position)
      name ||= previous ?? ''
      itemIds.set(index, name)
      if (!name) return position
    }
    return aliases.get(name) ?? 'id:' + name
  }

  function source({ url, title }: Item, cited = false) {
    if (typeof url !== 'string' || !URL.canParse(url)) return
    const link = new URL(url)
    if (!['https:', 'http:'].includes(link.protocol) || link.username || link.password) return
    if (sources.has(url) && !cited) return
    sources.set(url, { type: 'source', url, title: typeof title === 'string' && title ? title : link.hostname, cited })
  }

  function* write(type: 'text' | 'summary', part: string, value: unknown, final = false): Generator<ChatEvent> {
    if (typeof value !== 'string' || !value) return
    const channel = streamed[type]
    const previous = channel.get(part) ?? ''
    // Final snapshots can repeat several times or complete a partial delta.
    const delta = final ? (value.startsWith(previous) ? value.slice(previous.length) : '') : value
    if (!delta) return
    const separate = channel.size > 0 && !previous
    if (type === 'text' && delta.trim()) hasAnswer = true
    channel.set(part, previous + delta)
    yield { type, delta: separate ? '\n\n' + delta : delta }
  }

  // The final response repeats output_item.done, which in turn repeats streamed text.
  function* finish(item: Item, index: unknown): Generator<ChatEvent> {
    const id = itemKey(item.id, index)
    // Merge sources even when the provider adds them only at completion.
    if (item.type === 'web_search_call') {
      // One search action may carry several queries, or none. Page visits are separate.
      const call = web.get(id) ?? {queries:new Set<string>()}
      web.set(id,call)
      if (isRecord(item.action)) {
        const {action}=item
        if(action.type==='search') call.search=true
        if(action.type==='open_page' || action.type==='find_in_page') call.search=false
        source(action)
        for (const entry of records(action.sources)) source(entry)
        yield* searches(action,call.queries)
      }
      if(item.status!=null && item.status!=='completed') call.search=undefined
    }
    if (item.type === 'message') {
      for (const part of records(item.content)) {
        for (const a of records(part.annotations)) if (a.type === 'url_citation') source(a, true)
      }
    }
    if (item.type === 'message' || item.type === 'reasoning') {
      const summary = item.type === 'reasoning'
      for (const [i, part] of records(summary ? item.summary : item.content).entries()) {
        const partId = id + ':' + i
        if (summary && part.type === 'summary_text') yield* write('summary', partId, part.text, true)
        if (!summary && part.type === 'output_text') yield* write('text', partId, part.text, true)
        if (!summary && part.type === 'refusal') yield* write('text', partId, part.refusal, true)
      }
      return
    }
    if (finished.has(id)) return
    if(item.type==='function_call' && typeof item.name==='string' && typeof item.arguments==='string') {
      finished.add(id)
      hasCall=true
      yield {type:'invoke',name:item.name,args:item.arguments}
      return
    }
    if (item.type === 'web_search_call') {
      finished.add(id)
    } else if (item.type === 'code_interpreter_call' && typeof item.code === 'string') {
      finished.add(id)
      const logs = records(item.outputs).flatMap(o => o.type === 'logs' && typeof o.logs === 'string' ? [o.logs] : [])
      yield { type: 'code', code: item.code, output: logs.join('\n') || undefined }
    } else if (item.type === 'image_generation_call' && typeof item.result === 'string' && item.result) {
      finished.add(id)
      const model=typeof item.model==='string'?item.model:'gpt-image-2'
      const usage=measured('image',item.usage)??(item.model?imageEstimate(model,item.size,item.quality):undefined)
      const name = `imagem-${++imageCount}.png`
      yield { type: 'image', file: { name, mime: 'image/png', data: item.result }, ...(usage && {expense:{model,usage,finishedAt:Date.now()}}) }
    }
    if (item.status === 'failed') yield { type: 'warning', message: 'A OpenAI não conseguiu concluir uma das ferramentas.' }
  }

  for await (const event of stream) {
    if (!isRecord(event)) continue
    if (event.type === 'error' || event.type === 'response.failed') {
      throw new PublicError('A OpenAI interrompeu a resposta. Confira o modelo e as ferramentas ativadas.')
    }
    if (event.type === 'response.output_item.added' && isRecord(event.item)) {
      itemKey(event.item.id, event.output_index)
      const active = stage(event.item.type)
      if (active) yield { type: 'status', stage: active }
    } else if (event.type === 'response.output_item.done' && isRecord(event.item)) {
      yield* finish(event.item, event.output_index)
    } else if (event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta' ||
               event.type === 'response.reasoning_summary_text.delta') {
      const summary = event.type === 'response.reasoning_summary_text.delta'
      const index = summary ? event.summary_index : event.content_index
      const part = itemKey(event.item_id, event.output_index) + ':' + String(index ?? 0)
      yield* write(summary ? 'summary' : 'text', part, event.delta)
    } else if (event.type === 'response.reasoning_summary_part.done' && isRecord(event.part) &&
               event.part.type === 'summary_text') {
      const part = itemKey(event.item_id, event.output_index) + ':' + String(event.summary_index ?? 0)
      yield* write('summary', part, event.part.text, true)
    } else if (event.type === 'response.output_text.done' || event.type === 'response.refusal.done' ||
               event.type === 'response.reasoning_summary_text.done' || event.type === 'response.content_part.done') {
      const summary = event.type === 'response.reasoning_summary_text.done'
      const index = summary ? event.summary_index : event.content_index
      const part = itemKey(event.item_id, event.output_index) + ':' + String(index ?? 0)
      if (event.type === 'response.content_part.done') {
        if (!isRecord(event.part)) continue
        if (event.part.type === 'output_text') yield* write('text', part, event.part.text, true)
        if (event.part.type === 'refusal') yield* write('text', part, event.part.refusal, true)
      } else {
        yield* write(summary ? 'summary' : 'text', part,
          event.type === 'response.refusal.done' ? event.refusal : event.text, true)
      }
    } else if (event.type === 'response.completed' || event.type === 'response.incomplete') {
      if (!isRecord(event.response)) throw new PublicError('Formato de resposta inesperado da OpenAI.')
      const { output, usage, incomplete_details: details } = event.response
      for (const [i, item] of records(output).entries()) yield* finish(item, i)
      // Only a single part can be matched unambiguously to aggregate text.
      if (streamed.text.size <= 1) {
        const part = streamed.text.keys().next().value ?? 'aggregate'
        yield* write('text', part, event.response.output_text, true)
      }
      yield* sources.values()
      if (isRecord(usage)) {
        const input = count(usage.input_tokens)
        const output = count(usage.output_tokens)
        const breakdown = usage.output_tokens_details
        const reasoning = isRecord(breakdown) ? count(breakdown.reasoning_tokens) : undefined
        const actions=[...web.values()]
        const known=(web.size>0 || (request.web && Array.isArray(event.response.output))) && actions.every(a=>a.search!==undefined)
        if (input !== undefined && output !== undefined) yield {
          type: 'usage', input, ...cacheRead(isRecord(usage.input_tokens_details) ? usage.input_tokens_details.cached_tokens : undefined,input),
          output, reasoning:reasoning!==undefined && reasoning<=output ? reasoning : undefined,
          ...(known && {webCalls:actions.filter(a=>a.search).length}),
        }
      }
      if (event.type === 'response.incomplete') {
        const message = isRecord(details) && details.reason === 'max_output_tokens'
          ? 'O limite de saída foi atingido. Aumente o limite de tokens ou reduza o raciocínio.'
          : 'A OpenAI encerrou a resposta antes de concluir.'
        if (!hasAnswer && !imageCount) throw new PublicError(message)
        yield { type: 'warning', message }
      }
      if (!hasAnswer && !imageCount && !hasCall) {
        const items = records(output)
        if (items.some(item => stage(item.type) && String(item.type).endsWith('_call'))) {
          throw new PublicError('A OpenAI tentou usar ferramentas sem concluir a resposta. Confira o limite de chamadas ou desative as ferramentas.')
        }
        if (streamed.summary.size || items.some(item => item.type === 'reasoning')) {
          throw new PublicError('A OpenAI encerrou após o raciocínio. Reduza o esforço ou aumente os tokens de saída.')
        }
        throw new PublicError('A OpenAI concluiu sem conteúdo visível. Tente outro modelo. O pedido não foi reenviado.')
      }
      yield { type: 'done' }
      return
    }
  }
}
