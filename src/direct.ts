import type { ChatEvent, ChatRequest, Provider } from '../shared/types.ts'
import { models } from '../shared/models.ts'
import { openai } from '../server/openai.ts'
import { gemini } from '../server/gemini.ts'
import { anthropic } from '../server/anthropic.ts'
import { PublicError } from '../server/transport.ts'

const adapters = { openai, gemini, anthropic }
const credentials = new Map<Provider, string>()

export function session(provider?: Provider, key?: string) {
  if (provider) {
    if (key === undefined) credentials.delete(provider)
    else {
      if (!/^[!-~]{12,4096}$/.test(key)) throw new Error('Confira a chave e remova os espaços.')
      credentials.set(provider, key)
    }
  }
  return { openai: credentials.has('openai'), gemini: credentials.has('gemini'), anthropic: credentials.has('anthropic') }
}

export async function* direct(input: ChatRequest, signal: AbortSignal): AsyncGenerator<ChatEvent> {
  const key = credentials.get(input.provider)
  if (!key) throw new Error('Adicione a chave do provedor escolhido.')
  if (!models.some(m => m.provider === input.provider && m.id === input.model)) throw new Error('Selecione outro modelo.')
  const timeout = AbortSignal.timeout(600000)
  const requestSignal = AbortSignal.any([signal, timeout])
  try {
    for await (const event of adapters[input.provider](input, key, requestSignal)) {
      yield event
      if (event.type === 'done') return
    }
    throw new PublicError('Transmissão interrompida antes da conclusão.')
  } catch (error) {
    if (error instanceof PublicError || signal.aborted) throw error
    if (timeout.aborted) throw new Error('Tempo de resposta esgotado.')
    throw new Error('Falha ao acessar o provedor. Verifique a rede ou use a versão local se o navegador bloquear a conexão.')
  }
}
