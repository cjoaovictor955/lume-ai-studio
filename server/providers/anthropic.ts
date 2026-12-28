import { resolveModel } from '../../shared/models.ts'
import type { Adapter, Attachment, ChatEvent } from '../../shared/types.ts'
import { cacheRead, isRecord, PublicError, requestCache, streamJSON } from '../transport.ts'

// Enabling adaptive thinking on older models can change cost. Only opt in where
// it is the default: https://platform.claude.com/docs/en/build-with-claude/thinking/reference/configuration
const adaptiveByDefault = new Set([
  'claude-opus-5-6', 'claude-sonnet-5-6',
  'claude-opus-5', 'claude-sonnet-5', 'claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5',
  'claude-fable-5', 'claude-fable-5-1', 'claude-fable-5-2', 'claude-mythos-5', 'claude-mythos-5-1', 'claude-mythos-5-2',
])

function blockForFile({ name, mime, data }: Attachment) {
  if (mime === 'text/plain') return { type: 'text', text: `Arquivo ${name}\n${data}` }
  return {
    type: mime === 'application/pdf' ? 'document' : 'image',
    source: { type: 'base64', media_type: mime, data },
  }
}

type Source = Extract<ChatEvent, { type: 'source' }>

function addSource(sources: Map<string, Source>, value: unknown, cited: boolean) {
  if (!isRecord(value) || typeof value.url !== 'string' || !URL.canParse(value.url)) return
  const url = new URL(value.url)
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return
  if (sources.has(value.url) && !cited) return
  const title = typeof value.title === 'string' && value.title ? value.title : url.hostname
  sources.set(value.url, { type: 'source', title, url: value.url, cited })
}

interface ToolCall {
  name: string
  id: string
  partial: string
  input: unknown
}

function* toolRequest(tool: ToolCall, commands: Map<string, string>): Generator<ChatEvent> {
  let input = tool.input
  if (tool.partial) {
    try {
      input = JSON.parse(tool.partial)
    } catch {
      yield { type: 'warning', message: 'O Claude enviou dados incompletos de uma ferramenta.' }
      return
    }
  }
  if (!isRecord(input)) return
  if (tool.name === 'web_search') {
    if (typeof input.query === 'string') yield { type: 'search', query: input.query }
  } else if (tool.name === 'bash_code_execution' && typeof input.command === 'string') {
    commands.set(tool.id, input.command)
  } else if (tool.name === 'text_editor_code_execution') {
    commands.set(tool.id, JSON.stringify(input, null, 2))
  }
}

function* codeResult(block: Record<string, unknown>, commands: Map<string, string>): Generator<ChatEvent> {
  if (!isRecord(block.content) || typeof block.tool_use_id !== 'string') return
  const result = block.content
  const code = commands.get(block.tool_use_id)
  commands.delete(block.tool_use_id)
  if (code) {
    const output = [result.stdout, result.stderr, result.content]
      .filter(value => typeof value === 'string' && value)
      .join('\n')
    yield { type: 'code', code, output }
  }
  if (result.error_code || (typeof result.return_code === 'number' && result.return_code !== 0)) {
    yield { type: 'warning', message: 'Uma execução de código do Claude retornou um erro.' }
  }
}

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

export const anthropic: Adapter = async function* (request, key, signal) {
  const model = resolveModel(request.model)
  const apiId = model?.apiId ?? request.model
  // Direct search keeps code opt-in. Dynamic filtering would run code automatically.
  const tools = []
  for(const fn of request.capabilities??[]) tools.push({name:fn.name,description:fn.description,input_schema:fn.parameters})
  if (request.web) tools.push({ type: 'web_search_20250305', name: 'web_search', max_uses: 5 })
  if (request.code) tools.push({ type: 'code_execution_20250825', name: 'code_execution' })
  const cache = requestCache(request)
  const control = cache?.provider === 'anthropic' ? {type:'ephemeral',ttl:cache.ttl} : undefined
  const explicit = cache?.provider === 'anthropic' && cache.mode === 'explicit'
  const messages = request.messages.map(({role,text,files}) => ({
    role, content:[...(files ?? []).map(blockForFile), ...(text ? [{type:'text',text}] : [])],
  }))
  if (explicit && !request.system) {
    const block = messages[0]?.content.at(-1)
    if (!block) throw new PublicError('Não há conteúdo para marcar no cache de prompt.')
    Object.assign(block, {cache_control:control})
  }
  const body = {
    model: apiId,
    stream: true,
    cache_control:explicit ? undefined : control,
    system:explicit && request.system ? [{type:'text',text:request.system,cache_control:control}] : request.system || undefined,
    max_tokens: request.maxTokens ?? Math.min(16384, model?.maxOutput ?? 16384),
    thinking: adaptiveByDefault.has(apiId) ? { type: 'adaptive', display: 'summarized' } : undefined,
    output_config: request.effort === 'auto' ? undefined : { effort: request.effort },
    tools: tools.length ? tools : undefined,
    messages,
  }
  const headers = { 'x-api-key': key, 'anthropic-version': '2026-10-21',
    ...(typeof window !== 'undefined' && { 'anthropic-dangerous-direct-browser-access': 'true' }) }
  const pending = new Map<number, ToolCall>()
  const commands = new Map<string, string>()
  const sources = new Map<string, Source>()
  let usage: Record<string, unknown> = {}
  let stop: string | undefined
  let hasAnswer = false
  let afterTool = false,hasCall=false
  for await (const event of streamJSON('https://api.anthropic.com/v1/messages', headers, body, signal)) {
    if (!isRecord(event) || event.type === 'error') throw new PublicError('O Claude interrompeu a resposta.')
    const { type, index, content_block: block, delta } = event
    if (type === 'message_start' && isRecord(event.message) && isRecord(event.message.usage)) {
      usage = event.message.usage
    } else if (type === 'content_block_start' && isRecord(block)) {
      if (block.type === 'thinking') {
        yield { type: 'status', stage: 'reasoning' }
        if (typeof block.thinking === 'string' && block.thinking) yield { type: 'summary', delta: block.thinking }
      }
      if (block.type === 'text') yield { type: 'status', stage: 'answer' }
      if ((block.type === 'server_tool_use' || block.type==='tool_use') && typeof index === 'number' &&
          typeof block.name === 'string' && typeof block.id === 'string') {
        pending.set(index, { name: block.name, id: block.id, partial: '', input: block.input })
        afterTool = true
        yield { type: 'status', stage: block.name === 'web_search' ? 'web' : 'code' }
      }
      if (block.type === 'web_search_tool_result') {
        if (Array.isArray(block.content)) {
          for (const item of block.content) addSource(sources, item, false)
        } else {
          yield { type: 'warning', message: 'O Claude não conseguiu concluir uma pesquisa.' }
        }
      }
      if (block.type === 'bash_code_execution_tool_result' || block.type === 'text_editor_code_execution_tool_result') {
        yield* codeResult(block, commands)
      }
    } else if (type === 'content_block_delta' && isRecord(delta)) {
      if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
        yield { type: 'text', delta: (afterTool && hasAnswer ? '\n\n' : '') + delta.text }
        hasAnswer ||= !!delta.text.trim()
        afterTool = false
      } else if (delta.type === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
        yield { type: 'summary', delta: delta.thinking }
      } else if (delta.type === 'citations_delta') {
        addSource(sources, delta.citation, true)
      } else if (delta.type === 'input_json_delta' && typeof index === 'number' && typeof delta.partial_json === 'string') {
        const call = pending.get(index)
        if (call) call.partial += delta.partial_json
      }
    } else if (type === 'content_block_stop' && typeof index === 'number') {
      const call = pending.get(index)
      if(call && call.name.startsWith('lume_')) {
        hasCall=true
        yield {type:'invoke',name:call.name,args:call.partial || JSON.stringify(call.input??{})}
      } else if (call) yield* toolRequest(call, commands)
      pending.delete(index)
    } else if (type === 'message_delta') {
      // The final counts are cumulative and can include additional tool inputs.
      if (isRecord(event.usage)) {
        const deltaUsage=event.usage
        for (const key of ['input_tokens','output_tokens','cache_read_input_tokens','cache_creation_input_tokens']) {
          if(count(deltaUsage[key])!==undefined) usage[key]=deltaUsage[key]
        }
        const details=deltaUsage.output_tokens_details
        const tools=deltaUsage.server_tool_use
        if(isRecord(details) && count(details.thinking_tokens)!==undefined) usage.output_tokens_details=details
        if(isRecord(tools) && count(tools.web_search_requests)!==undefined) usage.server_tool_use=tools
      }
      if (isRecord(delta) && typeof delta.stop_reason === 'string') stop = delta.stop_reason
    } else if (type === 'message_stop') {
      yield* sources.values()
      const prompt = count(usage.input_tokens)
      const output = count(usage.output_tokens)
      if (prompt !== undefined && output !== undefined) {
        const input = prompt + (count(usage.cache_creation_input_tokens) ?? 0) + (count(usage.cache_read_input_tokens) ?? 0)
        const details = usage.output_tokens_details
        const reasoning = isRecord(details) ? count(details.thinking_tokens) : undefined
        const webCalls = isRecord(usage.server_tool_use) ? count(usage.server_tool_use.web_search_requests) : undefined
        if (Number.isSafeInteger(input)) yield {
          type:'usage',input,...cacheRead(usage.cache_read_input_tokens,input),output,
          reasoning:reasoning!==undefined && reasoning<=output ? reasoning : undefined,
          ...(webCalls!==undefined && {webCalls}),
        }
      }
      for (const code of commands.values()) yield { type: 'code', code }
      if (stop === 'max_tokens' || stop === 'model_context_window_exceeded') {
        const message = stop === 'max_tokens'
          ? 'O Claude atingiu o limite de saída. Aumente o limite ou reduza o raciocínio.'
          : 'A janela de contexto do Claude está cheia. Inicie outra conversa.'
        if (!hasAnswer) throw new PublicError(message)
        yield { type: 'warning', message }
      } else if (stop==='tool_use' && hasCall) {
        yield {type:'done'}
        return
      } else if (stop === 'pause_turn') {
        throw new PublicError('O Claude pausou o uso de ferramentas. Tente um pedido mais curto.')
      } else if (stop === 'refusal') {
        throw new PublicError('O Claude recusou este pedido.')
      } else if ((stop !== 'end_turn' && stop !== 'stop_sequence') || !hasAnswer) {
        throw new PublicError('O Claude não concluiu a resposta.')
      }
      yield { type: 'done' }
      return
    }
  }
}
