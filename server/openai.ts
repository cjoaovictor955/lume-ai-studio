import type { Adapter, Attachment, ChatEvent, ChatRequest, Message } from '../shared/types.ts'
import { isRecord, PublicError, streamJSON } from './transport.ts'

type InputPart =
  | { type: 'input_text', text: string }
  | { type: 'input_file', filename: string, file_data: string }
  | { type: 'input_image', image_url: string, detail: 'auto' }

type InputMessage =
  | { role: 'assistant', content: string }
  | { role: 'user', content: InputPart[] }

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
  const tools = []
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
    model, input: input(messages), instructions: system || undefined, stream: true, store: false,
    tools, include, max_output_tokens: maxTokens,
    max_tool_calls: tools.length ? request.toolLimit : undefined,
    temperature: effort === 'none' ? temperature : undefined,
    reasoning: effort === 'auto' ? undefined : { effort, summary: effort === 'none' ? undefined : 'auto' },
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

function* searches(action: Item): Generator<ChatEvent> {
  const queries = Array.isArray(action.queries) && action.queries.length ? action.queries : [action.query]
  for (const query of queries) {
    if (typeof query === 'string' && query) yield { type: 'search', query }
  }
  if (action.type === 'find_in_page' && typeof action.pattern === 'string') {
    yield { type: 'search', query: action.pattern }
  }
}

export const openai: Adapter = async function* (request, key, signal) {
  const headers = { Authorization: `Bearer ${key}` }
  const stream = streamJSON('https://api.openai.com/v1/responses', headers, requestBody(request), signal)
  const sources = new Map<string, Source>()
  const finished = new Set<string>()
  const streamed = new Set<string>()
  const channels = new Set<'text' | 'summary'>()
  let imageCount = 0

  function source({ url, title }: Item, cited = false) {
    if (typeof url !== 'string' || !URL.canParse(url)) return
    const link = new URL(url)
    if (!['https:', 'http:'].includes(link.protocol) || link.username || link.password) return
    if (sources.has(url) && !cited) return
    sources.set(url, { type: 'source', url, title: typeof title === 'string' && title ? title : link.hostname, cited })
  }

  function* write(type: 'text' | 'summary', part: string, value: unknown): Generator<ChatEvent> {
    if (typeof value !== 'string' || !value) return
    const separate = channels.has(type) && !streamed.has(part)
    channels.add(type)
    streamed.add(part)
    yield { type, delta: separate ? '\n\n' + value : value }
  }

  // The final response repeats output_item.done, which in turn repeats streamed text.
  function* finish(item: Item, index: unknown): Generator<ChatEvent> {
    // Merge sources even when the provider adds them only at completion.
    if (item.type === 'web_search_call' && isRecord(item.action)) {
      source(item.action)
      for (const entry of records(item.action.sources)) source(entry)
    }
    if (item.type === 'message') {
      for (const part of records(item.content)) {
        for (const a of records(part.annotations)) if (a.type === 'url_citation') source(a, true)
      }
    }
    const id = String(item.id ?? index)
    if (finished.has(id)) return
    finished.add(id)
    if (item.type === 'web_search_call' && isRecord(item.action)) {
      yield* searches(item.action)
    } else if (item.type === 'code_interpreter_call' && typeof item.code === 'string') {
      const logs = records(item.outputs).flatMap(o => o.type === 'logs' && typeof o.logs === 'string' ? [o.logs] : [])
      yield { type: 'code', code: item.code, output: logs.join('\n') || undefined }
    } else if (item.type === 'image_generation_call' && typeof item.result === 'string' && item.result) {
      const name = `imagem-${++imageCount}.png`
      yield { type: 'image', file: { name, mime: 'image/png', data: item.result } }
    } else if (item.type === 'reasoning' || item.type === 'message') {
      const summary = item.type === 'reasoning'
      for (const [i, part] of records(summary ? item.summary : item.content).entries()) {
        const partId = id + ':' + i
        if (!streamed.has(partId)) {
          if (summary && part.type === 'summary_text') yield* write('summary', partId, part.text)
          if (!summary && part.type === 'output_text') yield* write('text', partId, part.text)
          if (!summary && part.type === 'refusal') yield* write('text', partId, part.refusal)
        }
      }
    }
    if (item.status === 'failed') yield { type: 'warning', message: 'A OpenAI não conseguiu concluir uma das ferramentas.' }
  }

  for await (const event of stream) {
    if (!isRecord(event)) continue
    if (event.type === 'error' || event.type === 'response.failed') {
      throw new PublicError('A OpenAI interrompeu a resposta. Confira o modelo e as ferramentas ativadas.')
    }
    if (event.type === 'response.output_item.added' && isRecord(event.item)) {
      const active = stage(event.item.type)
      if (active) yield { type: 'status', stage: active }
    } else if (event.type === 'response.output_item.done' && isRecord(event.item)) {
      yield* finish(event.item, event.output_index)
    } else if (event.type === 'response.output_text.delta' || event.type === 'response.refusal.delta' ||
               event.type === 'response.reasoning_summary_text.delta') {
      const summary = event.type === 'response.reasoning_summary_text.delta'
      const index = summary ? event.summary_index : event.content_index
      const part = String(event.item_id ?? event.output_index) + ':' + String(index ?? 0)
      yield* write(summary ? 'summary' : 'text', part, event.delta)
    } else if (event.type === 'response.completed' || event.type === 'response.incomplete') {
      if (!isRecord(event.response)) throw new PublicError('Formato de resposta inesperado da OpenAI.')
      const { output, usage, incomplete_details: details } = event.response
      for (const [i, item] of records(output).entries()) yield* finish(item, i)
      yield* sources.values()
      if (isRecord(usage)) {
        const input = count(usage.input_tokens)
        const output = count(usage.output_tokens)
        const breakdown = usage.output_tokens_details
        const reasoning = isRecord(breakdown) ? count(breakdown.reasoning_tokens) : undefined
        if (input !== undefined && output !== undefined) yield { type: 'usage', input, output, reasoning }
      }
      if (event.type === 'response.incomplete') {
        const message = isRecord(details) && details.reason === 'max_output_tokens'
          ? 'O limite de saída foi atingido. Aumente o limite de tokens ou reduza o raciocínio.'
          : 'A OpenAI encerrou a resposta antes de concluir.'
        if (!channels.has('text') && !imageCount) throw new PublicError(message)
        yield { type: 'warning', message }
      }
      if (!channels.has('text') && !imageCount) throw new PublicError('A OpenAI não retornou texto nem imagens.')
      yield { type: 'done' }
      return
    }
  }
}
