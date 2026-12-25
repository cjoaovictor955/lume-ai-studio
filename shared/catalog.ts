import { catalogModel, isModelId, modelEfforts, type Model } from './models.ts'
import type { Provider } from './types.ts'

const endpoints = {
  openai: 'https://api.openai.com/v1/models',
  groq: 'https://api.groq.com/openai/v1/models',
  anthropic: 'https://api.anthropic.com/v1/models',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/models',
  openrouter: 'https://openrouter.ai/api/v1/models/user',
  deepseek: 'https://api.deepseek.com/models',
} satisfies Record<Provider, string>
function limit(n: unknown) {
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n <= 100_000_000 ? n : undefined
}
// OpenRouter reports USD per token, including literal zero for free routes.
function perMillion(value:unknown) {
  if(typeof value!=='number' && !(typeof value==='string' && /^\d+(?:\.\d+)?(?:e-?\d+)?$/i.test(value)))return
  const n=Number(value)*1e6
  if(Number.isFinite(n) && n>=0 && n<=1e6)return n
}
function excludes(list: unknown, item: string) {
  return Array.isArray(list) && !list.includes(item)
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
      const raw = google ? item?.name : item?.id
      if (typeof raw !== 'string' || raw.includes(key)) continue
      const id = google ? raw.replace(/^models\//,'') : raw
      const other = item.active === false || !isModelId(id) ||
        (google && excludes(item.supportedGenerationMethods, 'generateContent'))
      if (provider === 'openrouter' || provider === 'deepseek') {
        const router = provider === 'openrouter'
        const modalities = router ? item.architecture : item
        const unsupported = excludes(modalities?.input_modalities, 'text') || excludes(modalities?.output_modalities, 'text') ||
          (router && excludes(item.endpoints, '/api/v1/chat/completions'))
        const context = router ? limit(item.context_length) ?? limit(item.top_provider?.context_length) : limit(item.context_window)
        const output = router ? limit(item.top_provider?.max_completion_tokens) ?? limit(item.max_completion_tokens) : limit(item.max_output_tokens)
        const efforts = router
          ? modelEfforts(provider, item.reasoning?.supported_efforts, item.reasoning?.mandatory === false)
          : modelEfforts(provider, item.effort?.supported_levels, true)
        const model=catalogModel(provider, id, context, output, other || unsupported, efforts)
        const inputRate=router?perMillion(item.pricing?.prompt):undefined
        const outputRate=router?perMillion(item.pricing?.completion):undefined
        result.set(id,inputRate!==undefined && outputRate!==undefined ?
          {...model,catalogPrice:{input:inputRate,output:outputRate}}:model)
      } else {
        result.set(id, catalogModel(provider,id,limit(item.context_window) ?? limit(item.context_length) ?? limit(item.inputTokenLimit) ?? limit(item.max_input_tokens),
          limit(item.max_output_tokens) ?? limit(item.outputTokenLimit) ?? limit(item.max_completion_tokens) ?? limit(item.max_tokens),other))
      }
    }
    if (google ? !body.nextPageToken : !body.has_more) break
    const cursor = google ? body.nextPageToken : body.last_id
    if (typeof cursor !== 'string' || !cursor || cursor.includes(key) || seen.has(cursor)) throw new Error('Paginação inválida.')
    seen.add(cursor)
    url.searchParams.set(google ? 'pageToken' : provider === 'anthropic' ? 'after_id' : 'after',cursor)
  }
  return [...result.values()].sort((a,b) => Number(!!a.unavailable)-Number(!!b.unavailable))
}
