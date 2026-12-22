import { catalogModel, type Model } from './models.ts'
import type { Provider } from './types.ts'

const endpoints = {
  openai: 'https://api.openai.com/v1/models',
  groq: 'https://api.groq.com/openai/v1/models',
  anthropic: 'https://api.anthropic.com/v1/models',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/models',
}
function limit(n: unknown) {
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n <= 100_000_000 ? n : undefined
}

export async function catalog(provider: Provider, key: string, signal: AbortSignal, request = fetch) {
  const headers: Record<string,string> = provider === 'gemini' ? { 'x-goog-api-key': key } :
    provider === 'anthropic' ? { 'x-api-key': key, 'anthropic-version': '2026-10-21',
      ...(typeof window !== 'undefined' && { 'anthropic-dangerous-direct-browser-access': 'true' }) } :
      { Authorization: 'Bearer ' + key }
  const url = new URL(endpoints[provider])
  const seen = new Set<string>()
  const result = new Map<string,Model>()
  const google = provider === 'gemini'
  while (true) {
    const response = await request(url.href, { headers, signal, redirect: 'error', cache: 'no-store', credentials: 'omit' })
    if (!response.ok) throw new Error('Catálogo indisponível.')
    const body = await response.json()
    const list = google ? body.models ?? [] : body.data
    if (!Array.isArray(list)) throw new Error('Catálogo inválido.')
    for (const item of list) {
      const raw = google ? item.name : item.id
      if (typeof raw !== 'string') continue
      const id = google ? raw.replace(/^models\//,'') : raw
      const other = item.active === false || !/^[a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,511}$/.test(id) ||
        (google && Array.isArray(item.supportedGenerationMethods) && !item.supportedGenerationMethods.includes('generateContent'))
      result.set(id, catalogModel(provider,id,limit(item.inputTokenLimit ?? item.context_window ?? item.max_input_tokens),
        limit(item.outputTokenLimit ?? item.max_completion_tokens ?? item.max_tokens),other))
    }
    if (google ? !body.nextPageToken : !body.has_more) break
    const cursor = google ? body.nextPageToken : body.last_id
    if (typeof cursor !== 'string' || !cursor || seen.has(cursor)) throw new Error('Paginação inválida.')
    seen.add(cursor)
    url.searchParams.set(google ? 'pageToken' : provider === 'anthropic' ? 'after_id' : 'after',cursor)
  }
  return [...result.values()].sort((a,b) => Number(!!a.unavailable)-Number(!!b.unavailable))
}
