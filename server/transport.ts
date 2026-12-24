export class PublicError extends Error {}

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
  let pending = ''
  let data = ''
  let skipLF = false
  onHeaders?.(response.headers)
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      // A CR terminates the line immediately, even when its optional LF arrives later.
      let chunk = done ? '\n\n' : value
      if (skipLF && chunk.startsWith('\n')) chunk = chunk.slice(1)
      skipLF = chunk.endsWith('\r')
      const lines = chunk.split(/\r\n?|\n/)
      lines[0] = pending + lines[0]
      pending = lines.pop() ?? ''
      for (const line of lines) {
        if (line.startsWith('data:')) data += line.slice(5).trimStart() + '\n'
        else if (!line && data) {
          if (data.length > 40 * 1024 * 1024) throw new PublicError('Um evento do provedor excedeu o limite de transporte.')
          if (data.trim() === '[DONE]') return
          let event: unknown
          try { event = JSON.parse(data) }
          catch { throw new PublicError('O provedor enviou uma resposta inválida ou incompleta.') }
          data = ''
          yield event
        }
      }
      if (done) return
      if (pending.length + data.length > 40 * 1024 * 1024) {
        throw new PublicError('Um evento do provedor excedeu o limite de transporte.')
      }
    }
  } finally {
    await reader.cancel()
  }
}
