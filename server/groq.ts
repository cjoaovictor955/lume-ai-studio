import { resolveModel } from '../shared/models.ts'
import type { Adapter, Message } from '../shared/types.ts'
import { isRecord, PublicError, streamJSON } from './transport.ts'

function message({ role, text, files = [] }: Message) {
  const parts = files.map(file => {
    if (file.mime !== 'text/plain') {
      throw new PublicError('Os modelos da Groq no Lume aceitam apenas texto. Remova imagens ou PDFs do contexto ou abra outra conversa.')
    }
    return 'Arquivo ' + file.name + '\n' + file.data
  })
  return { role, content: [text, ...parts].filter(Boolean).join('\n\n') }
}

export const groq: Adapter = async function* (request, key, signal) {
  const messages = request.messages.map(message)
  const body = {
    model: resolveModel(request.model)?.apiId ?? request.model, stream: true,
    messages: request.system ? [{ role: 'system', content: request.system }, ...messages] : messages,
    max_completion_tokens: request.maxTokens,
    include_reasoning: request.model.startsWith('openai/gpt-oss-') ? false : undefined,
    reasoning_effort: request.effort === 'auto' ? undefined : request.effort,
  }
  const stream = streamJSON('https://api.groq.com/openai/v1/chat/completions',
    { Authorization: 'Bearer ' + key }, body, signal)
  let text = false
  let finish: string | undefined
  let reported = false
  for await (const chunk of stream) {
    if (!isRecord(chunk)) continue
    if (chunk.error) throw new PublicError('A Groq interrompeu a geração.')
    const choice = Array.isArray(chunk.choices) && chunk.choices[0]
    if (isRecord(choice)) {
      const delta = isRecord(choice.delta) && choice.delta.content
      if (typeof delta === 'string' && delta) {
        text ||= !!delta.trim()
        yield { type: 'text', delta }
      }
      if (typeof choice.finish_reason === 'string') finish = choice.finish_reason
    }
    const usage = chunk.usage ?? (isRecord(chunk.x_groq) && chunk.x_groq.usage)
    if (!reported && isRecord(usage)) {
      const { prompt_tokens: input, completion_tokens: output, completion_tokens_details: details } = usage
      const reasoning = isRecord(details) && details.reasoning_tokens
      if (typeof input === 'number' && input >= 0 && Number.isSafeInteger(input) &&
          typeof output === 'number' && output >= 0 && Number.isSafeInteger(output)) {
        reported = true
        yield { type: 'usage', input, output, reasoning:
          typeof reasoning === 'number' && reasoning >= 0 && Number.isSafeInteger(reasoning) ? reasoning : undefined }
      }
    }
  }
  if (!finish) throw new PublicError('A transmissão da Groq foi interrompida.')
  if (finish === 'length') {
    const limit = 'Limite de saída atingido. Aumente os tokens de saída ou reduza o raciocínio.'
    if (!text) throw new PublicError(limit)
    yield { type: 'warning', message: limit }
  } else if (finish !== 'stop' || !text) {
    throw new PublicError('A Groq não concluiu a resposta. Verifique o modelo e o pedido.')
  }
  yield { type: 'done' }
}
