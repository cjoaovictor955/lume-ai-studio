import type { Effort, Provider, Settings } from './types.ts'

export interface Model {
  apiId?: string
  unavailable?: boolean
  estimated?: boolean
  id: string
  label: string
  provider: Provider
  context: number
  maxOutput: number
  efforts: Effort[]
  web: boolean
  code: boolean
  image: boolean
  temperature: boolean
}

export const providers = {
  openai: 'OpenAI',
  gemini: 'Google Gemini',
  anthropic: 'Anthropic',
  groq: 'Groq',
} as const

const levels: Effort[] = ['auto', 'low', 'medium', 'high', 'xhigh']
const base: Omit<Model, 'id' | 'label' | 'provider'> = {
  context: 1_050_000, maxOutput: 128_000, efforts: levels, web: true,
  code: true, image: false, temperature: false,
}
const gpt54: Model = {
  ...base, provider: 'openai', id: 'gpt-5.4', label: 'GPT-5.4',
  image: true, temperature: true, efforts: ['auto', 'none', ...levels.slice(1)],
}
const gemini: Model = {
  ...base, provider: 'gemini', id: 'gemini-4-neon', label: 'Gemini Neon',
  context: 1_048_576, maxOutput: 65_536, web: false,
}
const sol: Model = {
  ...gpt54, id: 'gpt-5.6-sol', label: 'GPT-5.6 Sol',
  efforts: [...gpt54.efforts, 'max'], temperature: false,
}
const groq: Model = {
  provider: 'groq', id: 'openai/gpt-oss-20b', label: 'Groq · GPT-OSS 20B',
  context: 131_072, maxOutput: 65_536, efforts: ['auto', 'low', 'medium', 'high'],
  web: false, code: false, image: false, temperature: false,
}
export const models: Model[] = [
  { ...gpt54, id: 'gpt-5.4-mini', label: 'GPT-5.4 mini', context: 400_000 },
  sol,
  { ...sol, id: 'gpt-5.6-terra', label: 'GPT-5.6 Terra' },
  { ...sol, id: 'gpt-5.6-luna', label: 'GPT-5.6 Luna' },
  { ...sol, id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', efforts: [...levels, 'max'] },
  { ...sol, id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', efforts: levels },
  { ...sol, id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
  { ...sol, id: 'gpt-6-luna', label: 'GPT-6 Luna' },
  { ...gpt54, id: 'gpt-5.4-nano', label: 'GPT-5.4 nano', context: 400_000, temperature: false },
  gpt54,
  { ...gpt54, id: 'gpt-5.5', label: 'GPT-5.5', temperature: false },
  gemini,
  { ...gemini, id: 'gemini-helium', label: 'Gemini Helium' },
  { ...base, provider: 'anthropic', id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', context: 1_000_000 },
  { ...base, provider: 'anthropic', id: 'claude-opus-5-6', label: 'Claude Opus 5.6', context: 1_000_000 },
  groq,
  { ...groq, id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B', efforts: ['auto'], maxOutput: 131072 },
  { ...groq, id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B', efforts: ['auto'], maxOutput: 32768 },
  { ...groq, id: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B', efforts: ['auto'], maxOutput: 16384 },
  { ...groq, id: 'openai/gpt-oss-120b', label: 'Groq · GPT-OSS 120B' },
]

export const effortLabels: Record<Effort, string> = {
  auto: 'Automático', none: 'Desativado', low: 'Baixo',
  medium: 'Médio', high: 'Alto', xhigh: 'Muito alto', max: 'Máximo',
}

// Namespace discovered IDs so that two providers can expose the same model.
const known = new Map<string, Model>()
export function catalogModel(provider: Provider, apiId: string, context?: number, output?: number, other = false): Model {
  const preset = models.find(m => m.provider === provider && m.id === apiId)
  if (preset) return other ? { ...preset, unavailable: true } : preset
  const id = '@' + provider + ':' + apiId
  const unavailable = other || /whisper|embedding|moderation|realtime|transcribe|dall-e|gpt-image|^tts-|[-_]tts|audio|^sora-|^imagen-|^veo-|prompt-guard|^babbage-|^davinci-/i.test(apiId)
  return { provider, id, apiId, label: apiId, context: context ?? 32768,
    estimated: !context, maxOutput: output ?? 8192, efforts: ['auto'],
    web: false, code: false, image: false, temperature: false, unavailable }
}
export function rememberModels(list: Model[]) {
  for (const model of list) if (model.apiId) known.set(model.id, model)
}
export function resolveModel(id: unknown): Model | undefined {
  if (typeof id !== 'string') return
  const preset = models.find(m => m.id === id) ?? known.get(id)
  if (preset) return preset
  const match = /^@(openai|anthropic|gemini|groq):([a-zA-Z0-9][a-zA-Z0-9._:/@+-]{0,511})$/.exec(id)
  if (match) return catalogModel(match[1] as Provider, match[2])
}
export function getModel(id?: string) {
  return resolveModel(id) ?? models[0]
}

export function withModel(model: Model, initial?: Settings): Settings {
  const effort = initial && model.efforts.includes(initial.effort) ? initial.effort : 'auto'
  return {
    model: model.id, provider: model.provider, effort,
    system: initial?.system ?? '',
    ...(initial?.compact ? { compact: true } : initial?.rolling ? { rolling: true } : {}),
    ...(initial?.recallWeb === false && { recallWeb: false }),
    ...(initial?.reuseCode && { reuseCode: true }),
    ...(model.provider === 'openai' && initial?.memory && { memory: initial.memory }),
    ...(model.provider === 'openai' && initial?.toolLimit !== undefined && { toolLimit: initial.toolLimit }),
    code: model.code && !!initial?.code,
    image: model.image && !!initial?.image,
    web: model.web && !!initial?.web,
    maxTokens: initial?.maxTokens && Math.min(initial.maxTokens, model.maxOutput),
    temperature: model.temperature && effort === 'none' ? initial?.temperature : undefined,
  }
}
