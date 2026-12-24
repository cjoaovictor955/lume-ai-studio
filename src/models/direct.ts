import type { ChatEvent, ChatRequest, Provider } from '../../shared/types.ts'
import type {AudioRequest} from '../../shared/audio.ts'
import {queryBalance} from '../../server/providers/balance.ts'
import { catalog } from '../../shared/catalog.ts'
import { resolveModel } from '../../shared/models.ts'
import { images } from '../../server/providers/images.ts'
import { openai } from '../../server/providers/openai.ts'
import { gemini } from '../../server/providers/gemini.ts'
import { deepseek, openrouter } from '../../server/providers/compatible.ts'
import { groq } from '../../server/providers/groq.ts'
import { anthropic } from '../../server/providers/anthropic.ts'
import { PublicError } from '../../server/transport.ts'

import { persist, savedProviders, unlock } from '../account/vault.ts'

const adapters = { openai, gemini, anthropic, groq, openrouter, deepseek }
const credentials = new Map<Provider, string>()

function validate(key: string) {
  if (!/^[!-~]{12,4096}$/.test(key)) throw new Error('Confira a chave e remova os espaços.')
}

export function session(provider?: Provider, key?: string) {
  if (provider) {
    if (key === undefined) credentials.delete(provider)
    else {
      validate(key)
      credentials.set(provider, key)
    }
  }
  return {
    openai: credentials.has('openai'), gemini: credentials.has('gemini'), anthropic: credentials.has('anthropic'),
    groq: credentials.has('groq'), openrouter: credentials.has('openrouter'), deepseek: credentials.has('deepseek'),
  }
}

export async function manageKeys(provider?: Provider, key?: string, remember = false) {
  let saved: IDBValidKey[]
  try { saved = await savedProviders() }
  catch {
    if (provider && (remember || key === undefined)) throw new Error('Armazenamento de chaves indisponível. Verifique as permissões do site.')
    saved = []
  }
  if (provider) {
    if (key !== undefined) validate(key)
    if (remember && key) {
      await persist(provider, key)
      session(provider)
      saved.push(provider)
    } else {
      if (saved.includes(provider)) await persist(provider)
      saved = saved.filter(p => p !== provider)
      session(provider, key)
    }
  }
  const state = session()
  for (const p of Object.keys(adapters) as Provider[]) state[p] ||= saved.includes(p)
  return state
}

export async function directSpecial(request:import('../../shared/special.ts').SpecialRequest,signal:AbortSignal){
  const key=credentials.get('openai')??await unlock('openai')
  if(!key)throw new PublicError('Configure a chave da OpenAI.')
  return (await import('../../server/providers/special.ts')).runSpecial(request,key,signal)
}

export async function directAudio(request:AudioRequest,signal:AbortSignal){
  const key=credentials.get('openai')??await unlock('openai')
  if(!key)throw new PublicError('Configure a chave da OpenAI.')
  return (await import('../../server/providers/audio.ts')).runAudio(request,key,signal)
}

export async function balance(provider:Provider,signal:AbortSignal){
  const key=credentials.get(provider)??await unlock(provider)
  signal.throwIfAborted()
  return queryBalance(provider,key??'',signal)
}

export async function listModels(provider: Provider, signal: AbortSignal) {
  const key = credentials.get(provider) ?? await unlock(provider)
  if (!key) throw new Error('Configure a chave.')
  return catalog(provider,key,signal)
}

export async function* direct(input: ChatRequest, signal: AbortSignal): AsyncGenerator<ChatEvent> {
  signal.throwIfAborted()
  const model = resolveModel(input.model)
  if (input.provider==='studio' || !model || model.unavailable || model.provider !== input.provider) throw new Error('Selecione outro modelo.')
  const key = credentials.get(input.provider) ?? await unlock(input.provider)
  signal.throwIfAborted()
  if (!key) throw new Error('Adicione a chave do provedor escolhido.')
  const timeout = AbortSignal.timeout(600000)
  const requestSignal = AbortSignal.any([signal, timeout])
  try {
    const adapter=model.picture?images:adapters[input.provider]
    for await (const event of adapter(input, key, requestSignal)) {
      requestSignal.throwIfAborted()
      yield event
      if (event.type === 'done') return
    }
    requestSignal.throwIfAborted()
    throw new PublicError('Transmissão interrompida antes da conclusão.')
  } catch (error) {
    signal.throwIfAborted()
    if (timeout.aborted) throw new Error('Tempo de resposta esgotado.')
    if (error instanceof PublicError) throw error
    throw new Error('Falha ao acessar o provedor. Verifique a rede ou use a versão local se o navegador bloquear a conexão.')
  }
}
