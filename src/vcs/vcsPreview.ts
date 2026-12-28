import { resolveModel, sampling, supportsPro } from '../../shared/models.ts'
import { validPromptCache } from '../../shared/promptCache.ts'
import type { ChatRequest, Settings } from '../../shared/types.ts'
import { applyEvent, estimate, newAnswer, reply, usageTable, type Answer, type Keys } from '../chat/chat.ts'
import { conversationCost, costLabel, incomplete, overrides } from '../usage/pricing.ts'
import { t } from '../ui/i18n.ts'
import { outputReserve } from '../chat/context.ts'

export type GuideFields = Partial<Record<'role' | 'task' | 'context' | 'format', string>>
export function guideLabels() {
  return {
    role: t('Papel', 'Role', 'Papel'),
    task: t('Tarefa', 'Task', 'Tarea'),
    context: t('Contexto', 'Context', 'Contexto'),
    format: t('Formato', 'Format', 'Formato'),
  }
}

export function appendGuide(system: string, fields: GuideFields) {
  const labels = guideLabels()
  const parts = [system]
  for (const key of Object.keys(labels) as (keyof GuideFields)[]) {
    const value = fields[key]
    if (value?.trim()) parts.push(labels[key] + '\n' + value)
  }
  return parts.filter(Boolean).join('\n\n')
}

export function previewPlan(s: Settings, access: Keys, text: string) {
  const model = resolveModel(s.model)
  const input = estimate(s.system) + estimate(text) + (s.system ? 8 : 4)
  if (!model || model.provider !== s.provider || model.unavailable || model.picture || s.picture)
    return { input, error: t('Escolha um modelo de conversa disponível.', 'Choose an available chat model.', 'Elige un modelo de chat disponible.') }
  if (model.provider !== 'studio' && !access[model.provider])
    return { input, error: t('Configure a chave deste provedor para testar.', 'Set up this provider’s key to test.', 'Configura la clave del proveedor para probar.') }

  const { effort, maxTokens, temperature, topP, repetition, promptCache } = s
  const limits = sampling(model, effort)
  if (!model.efforts.includes(effort) ||
      (maxTokens !== undefined && (!Number.isSafeInteger(maxTokens) || maxTokens < 16 || maxTokens > model.maxOutput)) ||
      (temperature !== undefined && (!limits.adjustable || !Number.isFinite(temperature) || temperature < 0 || temperature > 2)) ||
      (topP !== undefined && (!limits.topP || !Number.isFinite(topP) || topP <= 0 || topP > 1)) ||
      (promptCache !== undefined && (model.provider === 'gemini' || !validPromptCache(model,promptCache))) ||
      (repetition !== undefined && (!limits.repetition || !Number.isFinite(repetition) || repetition <= 0 || repetition > 2)))
    return { input, error: t('Confira os parâmetros na aba Modelo.', 'Check the settings in the Model tab.', 'Revisa los parámetros en la pestaña Modelo.') }
  if (input + Math.max(1,outputReserve(s)) > model.context)
    return { input, error: t('Reduza a entrada ou o limite de saída.', 'Reduce the input or the output limit.', 'Reduce la entrada o el límite de salida.') }
  if (!text.trim()) return { input }

  // Allow only the fields used by this one text request, even for imported VCS settings.
  const request: ChatRequest = {
    model: model.id, provider: model.provider, system: s.system,
    effort, maxTokens, temperature, topP, repetition,
    ...(promptCache && {promptCache}),
    ...(s.pro===true && supportsPro(model) && {pro:true}),
    web: false, image: false, code: false, messages: [{ role: 'user', text }],
  }
  return { input, request }
}

export interface PreviewResult extends Answer {
  warning?: string
}

// HTML textareas always expose LF line endings, even on Windows.
export function firstDifference(text: string, expected: string) {
  const actual = text.replace(/\r\n?/g,'\n')[Symbol.iterator]()
  let line = 1, column = 1
  for (const char of expected.replace(/\r\n?/g,'\n')) {
    if (actual.next().value !== char) return {line, column}
    if (char === '\n') { line++; column = 1 }
    else column++
  }
  if (!actual.next().done) return {line, column}
}

export function previewStats(answer: Answer, suffix: string, read = (key: string) => localStorage.getItem(key)) {
  let raw: string | null = null
  let unavailable = false
  try { raw = read('lume.rates.1' + suffix) }
  catch { unavailable = true }
  const turns = [{prompt: {role:'user' as const, text:''}, answer}]
  const usage = usageTable(turns)
  const {total} = conversationCost(turns, overrides(raw))
  return {
    tokens: usage.total, cost: costLabel(total), partial: usage.partial || (!!total.priced && incomplete(total)),
    unknownCache: total.unknownCache, ratesUnavailable: unavailable && total.reportedCount < total.requests,
  }
}

export async function testInstructions(settings: Settings, access: Keys, text: string, signal: AbortSignal,
  progress: ((text: string) => void) | {update: (answer: Answer) => void}, send = reply): Promise<PreviewResult> {
  signal.throwIfAborted()
  const { request, error } = previewPlan(settings, access, text)
  if (!request) throw Error(error ?? t('Escreva uma pergunta.', 'Enter a question.', 'Escribe una pregunta.'))
  const start = performance.now()
  let result = newAnswer(request.model)
  for await (const event of send(request, signal)) {
    signal.throwIfAborted()
    if (event.type === 'invoke' || event.type === 'image' || event.type === 'code')
      throw Error(t('A prévia aceita apenas texto.', 'The preview accepts text only.', 'La vista previa solo admite texto.'))
    result = applyEvent(result, event, performance.now() - start)
    if (event.type === 'done') {
      if (!result.text.trim()) throw Error(t('O modelo não retornou texto.', 'The model returned no text.', 'El modelo no devolvió texto.'))
      return {...result, finishedAt: Date.now(), warning: result.warnings.join('\n') || undefined}
    }
    if (typeof progress === 'function') {
      if (event.type === 'text') progress(result.text)
    } else if (event.type === 'text' || event.type === 'summary' || event.type === 'status') {
      progress.update(result)
    }
  }
  signal.throwIfAborted()
  throw Error(t('A prévia foi interrompida.', 'The preview was interrupted.', 'Se interrumpió la vista previa.'))
}
