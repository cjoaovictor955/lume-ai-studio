import { isModelId, providers, resolveModel, sampling } from '../../shared/models.ts'
import type { Adapter, ChatEvent, ChatRequest, Message } from '../../shared/types.ts'
import { cacheRead, isRecord, PublicError, streamJSON } from '../transport.ts'

const endpoints = {
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  openrouter: 'https://openrouter.ai/api/v1/chat/completions',
  deepseek: 'https://api.deepseek.com/chat/completions',
}
type Provider = keyof typeof endpoints

export function vision(model:string,provider:string) {
  return provider==='openrouter' || (provider==='groq' && /^(qwen\/qwen3\.8-27b|meta-llama\/llama-4-|moonshotai\/kimi-k2\.5)/.test(model))
}

function message({ role, text, files = [] }: Message,images:boolean) {
  if(images && role==='user' && files.some(f=>f.mime.startsWith('image/')) && files.every(f=>f.mime!=='application/pdf')) {
    const content=[...(text?[{type:'text',text}]:[]),...files.map(f=>f.mime==='text/plain'
      ? {type:'text',text:f.name+'\n'+f.data}
      : {type:'image_url',image_url:{url:'data:'+f.mime+';base64,'+f.data}})]
    return {role,content}
  }
  const parts = files.map(file => {
    if (file.mime !== 'text/plain') {
      throw new PublicError('Este modelo no Lume aceita apenas texto. Remova imagens ou PDFs do contexto ou abra outra conversa.')
    }
    return 'Arquivo ' + file.name + '\n' + file.data
  })
  return { role, content: [text, ...parts].filter(Boolean).join('\n\n') }
}

function tokens(value: unknown): value is number {
  return typeof value === 'number' && value >= 0 && Number.isSafeInteger(value)
}

// A stream reports snapshots of one request, sometimes split across events.
// Keep a breakdown only while its corresponding total is unchanged.
type Usage = Extract<ChatEvent, { type: 'usage' }>
function updateUsage(state: Partial<Usage>, value: unknown, router=false) {
  if (!isRecord(value)) return
  const { prompt_tokens: input, completion_tokens: output } = value
  if ((input != null && !tokens(input)) || (output != null && !tokens(output))) return
  if (router) {
    // usage.cost already covers router tools. Upstream cost is not a second charge.
    if ((tokens(input) && state.input!==undefined && input!==state.input) ||
        (tokens(output) && state.output!==undefined && output!==state.output)) delete state.costUsd
    if (typeof value.cost==='number' && value.cost>=0 && value.cost<=Number.MAX_SAFE_INTEGER) state.costUsd=value.cost
    if (typeof value.is_byok==='boolean') state.byok=value.is_byok
  }
  if (tokens(input) && input !== state.input) {
    state.input = input
    delete state.cached
  }
  if (tokens(output) && output !== state.output) {
    state.output = output
    state.reasoning = undefined
  }
  const prompt = value.prompt_tokens_details
  const details = value.completion_tokens_details
  const cached = (isRecord(prompt) ? prompt.cached_tokens : undefined) ?? value.prompt_cache_hit_tokens
  if (state.input !== undefined) Object.assign(state, cacheRead(cached, state.input))
  const reasoning = isRecord(details) && details.reasoning_tokens
  if (tokens(reasoning) && state.output !== undefined && reasoning <= state.output) state.reasoning = reasoning
}

function visible(value: unknown) {
  return typeof value === 'string' && value.trim() !== '[REDACTED]' ? value : ''
}

function reasoningDelta(provider: Provider | 'studio', delta: Record<string, unknown>) {
  if (provider === 'deepseek') return visible(delta.reasoning_content)
  if (provider === 'groq') return visible(delta.reasoning)

  // Structured details can mirror the flat field. Never fall back from a protected block.
  const details = delta.reasoning_details
  if (Array.isArray(details) && details.length) {
    return details.map(part => {
      if (!isRecord(part)) return ''
      if (part.type === 'reasoning.summary') return visible(part.summary)
      if (part.type === 'reasoning.text') return visible(part.text)
      return ''
    }).join('')
  }
  return visible(delta.reasoning) || (provider === 'studio' ? visible(delta.reasoning_content) : '')
}

export async function* completion(
  stream: AsyncIterable<unknown>, provider: Provider | 'studio', model: string, key: string,
): AsyncGenerator<ChatEvent> {
  const service = provider==='studio' ? 'O modelo' : (provider === 'groq' ? 'A ' : 'O ') + providers[provider]
  const calls=new Map<number,{name:string,args:string}>()
  let text = false
  let reasoningActive = false
  let finish: string | undefined
  const usage: Partial<Usage> = {}
  let reportedModel = false
  for await (const chunk of stream) {
    if (!isRecord(chunk)) continue
    const first = Array.isArray(chunk.choices) && chunk.choices[0]
    const choice = isRecord(first) ? first : undefined
    // OpenRouter may repeat the same finish reason on the accounting chunk.
    const reason = choice?.finish_reason
    if (chunk.error || choice?.error || reason === 'error' || (finish && reason && reason !== finish)) {
      throw new PublicError(service + ' interrompeu a geração.')
    }
    if (typeof reason === 'string') finish = reason
    const delta = isRecord(choice?.delta) ? choice.delta : undefined
    if (provider === 'openrouter' && !reportedModel) {
      const id = [chunk.model, delta?.model].find(value => isModelId(value) && value !== model && !value.includes(key))
      if (typeof id === 'string') {
        reportedModel = true
        yield { type: 'model', id }
      }
    }
    if(Array.isArray(delta?.tool_calls)) for(const [pos,call] of delta.tool_calls.entries()) {
      if(!isRecord(call) || !isRecord(call.function)) throw new PublicError('Chamada inválida.')
      const i=typeof call.index==='number'?call.index:pos
      const entry=calls.get(i)??{name:'',args:''}
      if(typeof call.function.name==='string')entry.name+=call.function.name
      if(typeof call.function.arguments==='string')entry.args+=call.function.arguments
      if(entry.args.length>65536 || entry.name.length>128 || i<0 || i>=8) throw new PublicError('Chamada de ferramenta extensa demais.')
      calls.set(i,entry)
    }
    const summary = delta && reasoningDelta(provider, delta)
    if (summary && (reasoningActive || summary.trim())) {
      if (!reasoningActive) yield { type: 'status', stage: 'reasoning' }
      reasoningActive = true
      yield { type: 'summary', delta: summary }
    }
    if (typeof delta?.content === 'string' && delta.content) {
      if (reasoningActive) yield { type: 'status', stage: 'answer' }
      reasoningActive = false
      text ||= !!delta.content.trim()
      yield { type: 'text', delta: delta.content }
    }
    if (provider === 'groq' && isRecord(chunk.x_groq)) updateUsage(usage, chunk.x_groq.usage)
    updateUsage(usage, chunk.usage,provider==='openrouter')
  }
  if (!finish) throw new PublicError('A transmissão foi interrompida antes da conclusão.')
  if (usage.input !== undefined && usage.output !== undefined) {
    yield { ...usage, type: 'usage', input: usage.input, output: usage.output }
  }
  if(finish==='tool_calls' && calls.size) {
    for(const call of calls.values()) yield {type:'invoke',...call}
    yield {type:'done'}
    return
  }
  if (finish === 'length') {
    const limit = 'Limite de saída atingido. Aumente os tokens de saída ou reduza o raciocínio.'
    if (!text) throw new PublicError(limit)
    yield { type: 'warning', message: limit }
  } else if (finish !== 'stop' || !text) {
    throw new PublicError(service + ' não concluiu a resposta. Verifique o modelo e o pedido.')
  }
  yield { type: 'done' }
}

export function chatCompletions(provider: Provider, options: (request: ChatRequest, model: string) => object): Adapter {
  return async function* (request, key, signal) {
    signal.throwIfAborted()
    const selected = resolveModel(request.model)
    if (request.provider !== provider || selected?.provider !== provider || selected.unavailable) {
      throw new PublicError('Selecione outro modelo para o provedor escolhido.')
    }
    if (request.code || request.web || request.image) {
      throw new PublicError('Este modelo no Lume aceita apenas texto. Desative as ferramentas.')
    }
    const model = selected.apiId ?? selected.id
    const messages = request.messages.map(m=>message(m,(!!request.vcs || !!request.lab) && vision(model,provider)))
    const body = {
      model, stream: true,
      messages: request.system ? [{ role: 'system', content: request.system }, ...messages] : messages,
      tools:request.capabilities?.map(fn=>({type:'function',function:fn})),
      top_p:sampling(selected,request.effort).topP ? request.topP : undefined,
      temperature:request.temperature,
      ...(provider==='openrouter' && {repetition_penalty:request.repetition}),
      ...options(request, model),
    }
    let quota:Extract<ChatEvent,{type:'quota'}>|undefined
    const stream = streamJSON(endpoints[provider], { Authorization: 'Bearer ' + key }, body, signal,headers=>{
      if(provider!=='groq')return
      const remaining=(name:string)=>{
        const raw=headers.get('x-ratelimit-remaining-'+name)
        return raw && /^\d+$/.test(raw) && Number.isSafeInteger(Number(raw))?Number(raw):undefined
      }
      const requests=remaining('requests'),tokens=remaining('tokens')
      if(requests!==undefined || tokens!==undefined)quota={type:'quota',requests,tokens}
    })
    try {
      for await (const event of completion(stream, provider, model, key)) {
        signal.throwIfAborted()
        if(quota){yield quota;quota=undefined}
        yield event
      }
    } catch (error) {
      signal.throwIfAborted()
      throw error
    }
  }
}

export const openrouter: Adapter = chatCompletions('openrouter', ({ effort, maxTokens }) => ({
  stream_options: { include_usage: true },
  max_tokens: maxTokens,
  reasoning: effort === 'auto' ? undefined : { effort },
}))

export const deepseek: Adapter = chatCompletions('deepseek', ({ effort, maxTokens, temperature }) => ({
  stream_options: { include_usage: true },
  max_tokens: maxTokens,
  reasoning_effort: effort === 'auto' ? undefined : effort,
  temperature: effort === 'none' ? temperature : undefined,
}))
