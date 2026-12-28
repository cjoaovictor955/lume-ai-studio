import type { Effort, Provider, Settings, Engine, ImageOptions } from './types.ts'
import { acceptsCachedContent, validPromptCache } from './promptCache.ts'

export interface Model {
  catalogPrice?: {input:number,output:number}
  apiId?: string
  unavailable?: boolean
  estimated?: boolean
  estimatedOutput?: boolean
  id: string
  label: string
  provider: Engine
  picture?: boolean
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

export const engines = {...providers,studio:'Meus modelos'}
export const imageDefaults: ImageOptions = { ratio:'auto', quality:'auto' }
export function pictureModel(provider:'openai'|'gemini'|'openrouter',apiId:string,label=apiId):Model {
  return { id:'@paint:'+provider+':'+apiId, provider, label, apiId, picture:true, image:true,
    estimated:true, context:32768, maxOutput:8192, efforts:['auto'], web:false, code:false, temperature:false }
}
export const imageModels = [
  pictureModel('openai','gpt-image-2.6-sunburst','GPT Image 2.6 Sunburst'),
  pictureModel('openai','gpt-image-2.6-flare','GPT Image 2.6 Flare'),
  pictureModel('openai','gpt-image-2','GPT Image 2'),
  pictureModel('openai','gpt-image-2.5-sunburst','GPT Image 2.5 Sunburst'),
  pictureModel('openai','gpt-image-2.5-flare','GPT Image 2.5 Flare'),
  pictureModel('openai','gpt-image-1.5','GPT Image 1.5'),
  pictureModel('gemini','gemini-3.1-flash-image','Nano Banana 2'),
  pictureModel('gemini','gemini-3.1-flash-lite-image','Nano Banana 2 Lite'),
  pictureModel('gemini','gemini-3-pro-image','Nano Banana Pro'),
  pictureModel('openrouter','google/gemini-3.1-flash-image','Gemini Flash Image'),
  pictureModel('openrouter','openai/gpt-image-2','GPT Image 2'),
]
export function studioModel(id:string,label:string,context?:number):Model {
  const picture=id.startsWith('@studio:img-')
  return {id,label,provider:'studio',picture,image:picture,web:false,code:false,temperature:false,
    efforts:['auto'],context:context ?? 32768,estimated:!context,maxOutput:context ?? 8192}
}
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
// The Models endpoint can return IDs alone. Use the API windows, not client-specific defaults.
const additional:Model[]=[
  ...['6.2-astra','6.1-sol','6-sol','6-astra'].map(version=>({...sol,id:'gpt-'+version,label:'GPT-'+version.replace('-',' '),efforts:levels})),
  ...['5','5-mini','5-nano','5.1','5.2','5.3-codex'].map(version=>({...base,provider:'openai' as const,id:'gpt-'+version,
    label:'GPT-'+version.replace('-',' '),context:400_000,efforts:levels.slice(0,4)})),
  ...['4.1','4.1-mini','4.1-nano','4o','4o-mini'].map(version=>({...base,provider:'openai' as const,id:'gpt-'+version,
    label:'GPT-'+version.replace('-',' '),context:version.startsWith('4.1')?1_047_576:128_000,
    maxOutput:version.startsWith('4.1')?32_768:16_384,efforts:['auto'] as Effort[]})),
  ...['o3','o3-mini','o4-mini'].map(id=>({...base,provider:'openai' as const,id,label:id,
    context:200_000,maxOutput:100_000,efforts:levels.slice(0,4),web:id!=='o3-mini',code:id!=='o3-mini'})),
  ...['5.4-pro','5.5-pro'].map(version=>({...base,provider:'openai' as const,id:'gpt-'+version,label:'GPT-'+version.replace('-',' '),
    efforts:['auto','medium','high','xhigh'] as Effort[]})),
]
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
  ...additional,
  gemini,
  { ...gemini, id: 'gemini-helium', label: 'Gemini Helium' },
  { ...base, provider: 'anthropic', id: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', context: 1_000_000 },
  { ...base, provider: 'anthropic', id: 'claude-opus-5-6', label: 'Claude Opus 5.6', context: 1_000_000 },
  groq,
  { ...groq, id: 'llama-3.1-8b-instant', label: 'Llama 3.1 8B', efforts: ['auto'], maxOutput: 131072 },
  { ...groq, id: 'llama-3.3-70b-versatile', label: 'Llama 3.3 70B', efforts: ['auto'], maxOutput: 32768 },
  { ...groq, id: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B', efforts: ['auto', 'none', 'low', 'medium', 'high'], maxOutput: 16384 },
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
function openAIWindow(id:string) {
  if(/^gpt-5(?:\.[123])?-chat-latest$/.test(id) || /^gpt-audio(?:-mini|-1\.5)?$/.test(id))return [128_000,16_384]
  if(/^gpt-5(?:\.1|\.2)?-(?:codex(?:-mini|-max)?|pro)$/.test(id))return [400_000,128_000]
  if(/^gpt-realtime-2(?:\.1)?(?:-mini)?$/.test(id))return [128_000,32_000]
  if(/^gpt-realtime(?:-mini|-1\.5)?$/.test(id))return [32_000,4096]
  if(/^gpt-4o(?:-mini)?-transcribe$/.test(id))return [16_000,2000]
  if(/^o(?:1|1-pro|3-pro|3-deep-research|4-mini-deep-research)$/.test(id))return [200_000,100_000]
}
export function acceptsWav(model:Model) {
  return model.provider==='gemini' || (model.provider==='openai' && /^gpt-6\.3-astra(?:-\d{4}-\d{2}-\d{2})?$/.test(model.apiId??model.id))
}
export function catalogModel(provider: Provider, apiId: string, context?: number, output?: number, other = false, efforts?: Effort[]): Model {
  if (!other && isModelId(apiId) && ((provider==='openai' && /^gpt-image-/i.test(apiId)) ||
    (provider==='gemini' && /^gemini-.*-image(?:-|$)/i.test(apiId))))
    return imageModels.find(m=>m.provider===provider && m.apiId===apiId) ?? pictureModel(provider,apiId)
  const preset = models.find(m => m.provider === provider && (m.apiId ?? m.id) === apiId)
  if (preset && !preset.apiId) {
    if(other)return {...preset,unavailable:true}
    if(context===undefined && output===undefined)return preset
    return {...preset,apiId,context:context??preset.context,maxOutput:output??preset.maxOutput,estimated:context?false:preset.estimated}
  }
  const baseId=apiId.replace(/-\d{4}-\d{2}-\d{2}$/,'')
  const snapshot=provider==='openai' && models.find(m=>m.provider===provider && m.id===baseId)
  if(snapshot)return {...snapshot,id:'@openai:'+apiId,apiId,label:apiId,unavailable:other,
    context:context??snapshot.context,maxOutput:output??snapshot.maxOutput}
  const fallback=provider==='openai'?openAIWindow(baseId):undefined
  const id = '@' + provider + ':' + apiId
  const unavailable = other || (provider === 'openrouter' && /:(online|batch)(?::|$)/i.test(apiId)) ||
    (provider==='openai' && /^gpt-live/.test(apiId)) || /whisper|embedding|moderation|realtime|transcribe|dall-e|gpt-image|^tts-|[-_]tts|audio|^sora-|^imagen-|^veo-|prompt-guard|^babbage-|^davinci-/i.test(apiId)
  return { provider, id, apiId, label: preset?.label ?? apiId, context: context ?? preset?.context ?? fallback?.[0] ?? 32_768,
    estimated: !context && !fallback && (!preset || !!preset.estimated),
    estimatedOutput: !output && !fallback && (!preset || !!preset.estimated), maxOutput: output ?? preset?.maxOutput ?? fallback?.[1] ?? 8192,
    efforts: efforts ?? preset?.efforts ?? ['auto'],
    web: false, code: false, image: false, temperature: provider === 'deepseek', unavailable }
}
export function registerStudio(model:Model) {
  if(model.provider==='studio') known.set(model.id,model)
}
export function forgetStudio(id:string) { if(id.startsWith('@studio:')) known.delete(id) }
export function rememberModels(list: Model[]) {
  for (const model of list) {
    if(model.apiId)known.set(model.id,model)
    else if(models.some(m=>m.id===model.id))known.delete(model.id)
  }
}
export function resolveModel(id: unknown): Model | undefined {
  if (typeof id !== 'string') return
  const preset = known.get(id) ?? models.find(m => m.id === id) ?? imageModels.find(m=>m.id===id)
  if (preset) return preset
  if(/^@studio:(img|chat)-[a-f0-9-]{36}$/.test(id)) return {...studioModel(id,'Modelo deste dispositivo'),unavailable:true}
  const image=/^@paint:(openai|gemini|openrouter):(.+)$/.exec(id)
  if(image && isModelId(image[2])) return pictureModel(image[1] as 'openai'|'gemini'|'openrouter',image[2])
  const match = /^@([a-z]+):(.+)$/.exec(id)
  if (match && Object.hasOwn(providers, match[1]) && isModelId(match[2])) return catalogModel(match[1] as Provider, match[2])
}
// A provider may omit an earlier selection. Preserve it without mixing providers.
export function catalogWithFavorite(catalog:readonly Model[],favorite:Model,brand?:Provider){
  const entries=catalog.filter(m=>!brand || m.provider===brand)
  if(brand && favorite.provider!==brand)return entries
  const selected=entries.find(m=>m.id===favorite.id) ?? favorite
  return [selected,...entries.filter(m=>m.id!==favorite.id)]
}

export function getModel(id?: string) {
  return resolveModel(id) ?? models[0]
}

export function sampling(model:Model, effort:Effort) {
  const adjustable = !model.picture && (['openrouter','studio','groq'].includes(model.provider) ||
    (model.temperature && effort==='none'))
  // With thinking off, DeepSeek Flash fixes top_p at 1 even if given another value.
  // https://api-docs.deepseek.com/api/create-chat-completion
  return {
    adjustable,
    topP: adjustable && !(model.provider==='deepseek' && model.apiId==='deepseek-flash'),
    repetition: model.provider==='openrouter' && !model.picture,
  }
}

// Pro is a Responses API mode, independent of the effort slider.
export function supportsPro(model: Model) {
  return model.provider==='openai' && !model.unavailable &&
    /^gpt-(?:5\.6-(?:luna|sol|terra)|6(?:\.1)?-(?:luna|sol|terra)|6\.2-sol)(?:-\d{4}-\d{2}-\d{2})?$/.test(model.apiId??model.id)
}

// Keep room for the four-token message envelope and one token of text.
export function outputLimit(model:Model) {
  return Math.min(model.maxOutput,model.context-5)
}

export function withModel(model: Model, initial?: Settings): Settings {
  const effort = initial && model.efforts.includes(initial.effort) ? initial.effort : 'auto'
  const limits = sampling(model,effort)
  const maxTokens=initial?.maxTokens && Math.min(initial.maxTokens,model.maxOutput)
  return {
    model: model.id, provider: model.provider, effort,
    ...(initial?.model === model.id && initial.provider === model.provider &&
      validPromptCache(model, initial.promptCache) &&
      (model.provider !== 'gemini' || acceptsCachedContent(initial)) && { promptCache:initial.promptCache }),
    ...(initial?.pro===true && initial.model===model.id && supportsPro(model) && {pro:true}),
    system: initial?.system ?? '',
    ...(initial?.compact ? { compact: true } : initial?.rolling ? { rolling: true } : {}),
    ...(initial?.recallWeb === false && { recallWeb: false }),
    ...(initial?.reuseCode && { reuseCode: true }),
    ...(model.provider === 'openai' && initial?.memory && { memory: initial.memory }),
    ...(model.provider === 'openai' && initial?.toolLimit !== undefined && { toolLimit: initial.toolLimit }),
    code: model.code && !!initial?.code,
    image: !!model.picture || (model.image && !!initial?.image && !initial.picture),
    ...(model.picture && {picture:initial?.model===model.id && initial.picture ? initial.picture : imageDefaults}),
    web: model.web && !!initial?.web,
    maxTokens: initial?.model!==model.id && maxTokens!==undefined && maxTokens>outputLimit(model) ? undefined : maxTokens,
    ...(initial?.vcs && {vcs:initial.vcs}),
    temperature: limits.adjustable ? initial?.temperature : undefined,
    ...(limits.topP && initial?.topP!==undefined && {topP:initial.topP}),
    ...(limits.repetition && initial?.repetition!==undefined && {repetition:initial.repetition}),
  }
}
