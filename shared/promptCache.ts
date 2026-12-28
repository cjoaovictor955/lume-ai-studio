import type { Model } from './models.ts'

export type PromptCacheSettings =
  | { provider:'anthropic', mode:'automatic'|'explicit', ttl:'5m'|'1h' }
  | { provider:'openai', key?:string, mode:'implicit'|'explicit', ttl:'30m'|'12h', retention?:never }
  | { provider:'openai', key?:string, retention?:'in_memory'|'24h', mode?:never, ttl?:never }
  | { provider:'gemini', id:string }

// The Responses API has two distinct generations of cache controls.
// https://developers.openai.com/api/docs/guides/prompt-caching#summary-of-model-differences
const extended = new Set(['gpt-5.4','gpt-5.2','gpt-5.1-codex-max','gpt-5.1','gpt-5.1-codex',
  'gpt-5.1-codex-mini','gpt-5.1-chat-latest','gpt-5','gpt-5-codex','gpt-4.1'])

export function cacheSupport(model: Model) {
  if (model.picture || model.unavailable) return
  const id = (model.apiId ?? model.id).replace(/-\d{4}-\d{2}-\d{2}$/, '')
  if (model.provider === 'anthropic' && id.startsWith('claude-')) return 'claude'
  if (model.provider === 'gemini') {
    if (/^gemini-(?:2\.5|3(?:\.\d+)?)-/.test(id)) return 'cachedContent'
    if (/^gemini-4(?:\.|-)/.test(id)) return 'implicit'
  }
  if (model.provider !== 'openai') return
  if (/^gpt-(?:5\.[6-9]|6(?:\.\d+)?)(?:-|$)/.test(id)) return 'breakpoints'
  if (/^gpt-5\.5(?:-pro)?$/.test(id)) return 'extendedOnly'
  if (extended.has(id)) return 'either'
  if (/^(?:gpt-(?:4o|4\.1|5(?:\.[1-4])?)|o[134])(?:-|$)/.test(id)) return 'memoryOnly'
}

export function validCacheKey(key: unknown): key is string {
  return typeof key === 'string' && /^(?!sk-)[a-zA-Z0-9._:-]{1,64}$/.test(key)
}

export function validCacheId(id: unknown): id is string {
  return typeof id === 'string' && /^(?!sk-)[a-zA-Z0-9_-]{1,128}$/.test(id)
}

// Never replace local instructions or tools with those bound to a remote cache.
export function acceptsCachedContent(s: {system?:unknown, code?:unknown, vcs?:unknown, capabilities?:unknown, lab?:unknown}) {
  return !s.system && !s.code && !s.vcs && !s.lab && (!s.capabilities || (Array.isArray(s.capabilities) && !s.capabilities.length))
}

export function validPromptCache(model: Model, value: unknown): value is PromptCacheSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const cache = value as Record<string, unknown>
  const support = cacheSupport(model)
  const fields = (...names:string[]) => Object.keys(cache).every(k => k === 'provider' || names.includes(k))
  if (!support || cache.provider !== model.provider) return false
  if (support === 'cachedContent') return fields('id') && validCacheId(cache.id)
  if (support === 'claude') return fields('mode','ttl') &&
    (cache.mode === 'automatic' || cache.mode === 'explicit') && (cache.ttl === '5m' || cache.ttl === '1h')
  if (cache.provider !== 'openai' || (cache.key !== undefined && !validCacheKey(cache.key))) return false
  if (support === 'breakpoints' && cache.mode !== undefined) return fields('key','mode','ttl') &&
    (cache.mode === 'implicit' || cache.mode === 'explicit') && (cache.ttl === '30m' || cache.ttl === '12h')
  if (!fields('key','retention')) return false
  if (cache.retention === undefined) return !!cache.key
  return (cache.retention === '24h' && (support === 'extendedOnly' || support === 'either')) ||
    (cache.retention === 'in_memory' && (support === 'memoryOnly' || support === 'either'))
}
