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
  openrouter: 'OpenRouter',
  deepseek: 'DeepSeek',
} as const satisfies Record<Provider, string>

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
const openrouter: Model = {
  provider: 'openrouter', id: '@openrouter:openrouter/free', apiId: 'openrouter/free', label: 'Modelos gratuitos',
  // The selected backend varies per request, so there is no fixed context window.
  context: 32_768, estimated: true, maxOutput: 8192, efforts: ['auto'],
  web: false, code: false, image: false, temperature: false,
}
const deepseek: Model = {
  provider: 'deepseek', id: '@deepseek:deepseek-flash', apiId: 'deepseek-flash', label: 'DeepSeek V4.1 Flash',
  context: 1_048_576, maxOutput: 393_216, efforts: ['auto', 'none', 'low', 'high', 'max'],
  web: false, code: false, image: false, temperature: true,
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
  openrouter,
  { ...openrouter, id: '@openrouter:openai/gpt-oss-20b', apiId: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B',
    context: 131_072, estimated: false, maxOutput: 131_072, efforts: ['auto', 'low', 'medium', 'high'] },
  deepseek,
  { ...deepseek, id: '@deepseek:deepseek-v4-pro', apiId: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro' },
]

export const effortLabels: Record<Effort, string> = {
  auto: 'Automático', none: 'Desativado', low: 'Baixo',
  medium: 'Médio', high: 'Alto', xhigh: 'Muito alto', max: 'Máximo',
}

export function isModelId(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 512 && /^~?[a-zA-Z0-9][a-zA-Z0-9._:/@+-]*$/.test(value)
}

// OpenRouter uses null for all efforts and omits the field when no selection is possible.
export function modelEfforts(provider: 'openrouter' | 'deepseek', supported: unknown, allowNone: boolean): Effort[] | undefined {
  const choices: Effort[] = provider === 'deepseek' ? ['low', 'high', 'max'] : ['low', 'medium', 'high', 'xhigh', 'max']
  const efforts: Effort[] = allowNone ? ['auto', 'none'] : ['auto']
  if (provider === 'openrouter' && supported === null) return efforts.concat(choices)
  if (Array.isArray(supported)) return efforts.concat(choices.filter(level => supported.includes(level)))
}

// Namespace discovered IDs so that two providers can expose the same model.
const known = new Map<string, Model>()
export function catalogModel(provider: Provider, apiId: string, context?: number, output?: number, other = false, efforts?: Effort[]): Model {
  const preset = models.find(m => m.provider === provider && (m.apiId ?? m.id) === apiId)
  if (preset && !preset.apiId) return other ? { ...preset, unavailable: true } : preset
  const id = '@' + provider + ':' + apiId
  const unavailable = other || (provider === 'openrouter' && /:(online|batch)(?::|$)/i.test(apiId)) ||
    /whisper|embedding|moderation|realtime|transcribe|dall-e|gpt-image|^tts-|[-_]tts|audio|^sora-|^imagen-|^veo-|prompt-guard|^babbage-|^davinci-/i.test(apiId)
  return { provider, id, apiId, label: preset?.label ?? apiId, context: context ?? preset?.context ?? 32_768,
    estimated: !context && (!preset || !!preset.estimated), maxOutput: output ?? preset?.maxOutput ?? 8192,
    efforts: efforts ?? preset?.efforts ?? ['auto'],
    web: false, code: false, image: false, temperature: provider === 'deepseek', unavailable }
}
export function rememberModels(list: Model[]) {
  for (const model of list) if (model.apiId) known.set(model.id, model)
}
export function resolveModel(id: unknown): Model | undefined {
  if (typeof id !== 'string') return
  const preset = known.get(id) ?? models.find(m => m.id === id)
  if (preset) return preset
  const match = /^@([a-z]+):(.+)$/.exec(id)
  if (match && Object.hasOwn(providers, match[1]) && isModelId(match[2])) return catalogModel(match[1] as Provider, match[2])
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
