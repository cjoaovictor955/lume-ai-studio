import { resolveModel } from '../shared/models.ts'
import { acceptsCachedContent, validPromptCache } from '../shared/promptCache.ts'
import type { ChatRequest } from '../shared/types.ts'

export class PublicError extends Error {}

// The static site calls these adapters directly without the Node API validator.
export function requestCache(request: ChatRequest) {
  const cache = request.promptCache
  if (cache === undefined) return
  const model = resolveModel(request.model)
  if (!model || model.provider !== request.provider || !validPromptCache(model, cache) ||
    (cache.provider === 'gemini' && !acceptsCachedContent(request))) {
    throw new PublicError('Confira o cache de prompt nas configurações do modelo.')
  }
  return cache
}

// Cache reads are part of total input. Missing telemetry is not a zero hit count.
export function cacheRead(value:unknown,input:number):{cached?:number} {
  return typeof value==='number' && Number.isSafeInteger(value) && value>=0 && value<=input ? {cached:value} : {}
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function upstreamError(status: number, retry: string | null) {
  switch (status) {
    case 401: return 'O provedor recusou a chave. Confira a chave de API selecionada.'
    case 403:
    case 404: return 'Sua conta não tem acesso ao modelo ou recurso. Escolha outro modelo ou verifique as permissões.'
    case 402: return 'Verifique o saldo da sua conta no provedor.'
    case 413: return 'O provedor recusou o tamanho do pedido. Reduza o contexto ou os anexos.'
    case 429: {
      const seconds = retry && /^\d{1,6}$/.test(retry) ? Number(retry) : 0
      return 'Limite de uso ou saldo atingido. ' + (seconds ? 'Tente novamente em ' + seconds + ' s.' : 'Confira sua cota ou tente mais tarde.')
    }
    default: return status >= 500 ?
      'O provedor está temporariamente indisponível. Tente mais tarde.' :
      'O provedor recusou o pedido. Confira o contexto, os arquivos e as ferramentas selecionadas.'
  }
}

export async function* streamJSON(
  url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal,
  onHeaders?:(headers:Headers)=>void,
): AsyncGenerator<unknown> {
  const response = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body), signal, redirect: 'error', credentials:'omit', referrerPolicy:'no-referrer',
  })
  if (!response.ok || !response.body) {
    if (response.body && (response.status === 400 || response.status === 422)) {
      // Classify size errors without surfacing provider messages or buffering unbounded responses.
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let reason = ''
      try {
        while (reason.length < 8192) {
          const { value, done } = await reader.read()
          if (done) break
          reason += decoder.decode(value.subarray(0, 8192), { stream: true })
        }
      } finally { await reader.cancel() }
      if (/context_length_exceeded|maximum context length|exceeds? the (?:available )?context window|context window of this model|prompt is too long|exceeds? the maximum number of tokens/i.test(reason)) {
        throw new PublicError('Limite de contexto atingido. Reduza o histórico ou os anexos.')
      }
    } else await response.body?.cancel()
    throw new PublicError(upstreamError(response.status, response.headers.get('retry-after')))
  }

  // SSE events may span chunks and contain more than one data line.
  const limit = 40 * 1024 * 1024
  const separator = /[\r\n]/g
  const decoder = new TextDecoder()
  let pending = ''
  let data: string | undefined
  let skipLF = false
  onHeaders?.(response.headers)
  const reader = response.body.getReader()
  try {
    for (;;) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      const chunk = done ? decoder.decode() + '\n\n' : decoder.decode(value, {stream:true})
      if (!chunk) continue
      // A CR terminates the line immediately, even when its optional LF arrives later.
      let start = skipLF && chunk.startsWith('\n') ? 1 : 0
      skipLF = chunk.endsWith('\r')
      separator.lastIndex = start
      while (separator.test(chunk)) {
        const end = separator.lastIndex - 1
        const line = pending + chunk.slice(start, end)
        pending = ''
        if (chunk[end] === '\r' && chunk[end+1] === '\n') separator.lastIndex++
        start = separator.lastIndex
        if (line.startsWith('data:')) {
          const part = line.slice(5).trimStart()
          data = data === undefined ? part : data + '\n' + part
          // Count the final newline as before, without allocating it for single-line events.
          if (data.length + 1 > limit) throw new PublicError('Um evento do provedor excedeu o limite de transporte.')
        } else if (!line && data !== undefined) {
          if (data.trim() === '[DONE]') return
          let event: unknown
          try { event = JSON.parse(data) }
          catch { throw new PublicError('O provedor enviou uma resposta inválida ou incompleta.') }
          data = undefined
          yield event
          signal.throwIfAborted()
        }
      }
      if (done) return
      pending += chunk.slice(start)
      if (pending.length + (data === undefined ? 0 : data.length + 1) > limit) {
        throw new PublicError('Um evento do provedor excedeu o limite de transporte.')
      }
    }
  } finally {
    await reader.cancel()
  }
}
