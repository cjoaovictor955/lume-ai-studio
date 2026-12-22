import type { Effort, Provider, Settings } from './types.ts'

export interface Model {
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
export const models: Model[] = [
  { ...gpt54, id: 'gpt-5.4-mini', label: 'GPT-5.4 mini', context: 400_000 },
  gpt54,
  { ...gpt54, id: 'gpt-5.5', label: 'GPT-5.5', temperature: false },
  { ...base, provider: 'openai', id: 'gpt-6.3-astra', label: 'GPT-6.3 Astra', image: true },
  gemini,
  { ...gemini, id: 'gemini-helium', label: 'Gemini Helium' },
  { ...base, provider: 'anthropic', id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', context: 1_000_000 },
  { ...base, provider: 'anthropic', id: 'claude-opus-5-6', label: 'Claude Opus 5.6', context: 1_000_000 },
]

export const effortLabels: Record<Effort, string> = {
  auto: 'Automático', none: 'Desativado', low: 'Baixo',
  medium: 'Médio', high: 'Alto', xhigh: 'Muito alto',
}

export function getModel(id?: string) {
  return models.find(model => model.id === id) ?? models[0]
}

export function withModel(model: Model, initial?: Settings): Settings {
  const effort = initial && model.efforts.includes(initial.effort) ? initial.effort : 'auto'
  return {
    model: model.id, provider: model.provider, effort,
    system: initial?.system ?? '',
    code: model.code && !!initial?.code,
    image: model.image && !!initial?.image,
    web: model.web && !!initial?.web,
    maxTokens: initial?.maxTokens && Math.min(initial.maxTokens, model.maxOutput),
    temperature: model.temperature && effort === 'none' ? initial?.temperature : undefined,
  }
}
