import { resolveModel, sampling } from '../shared/models.ts'
import type { ChatRequest, Settings } from '../shared/types.ts'
import { estimate, reply, validUsage, type Answer, type Keys } from './chat.ts'
import { t } from './i18n.ts'
import { outputReserve } from './context.ts'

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

  const { effort, maxTokens, temperature, topP, repetition } = s
  const limits = sampling(model, effort)
  if (!model.efforts.includes(effort) ||
      (maxTokens !== undefined && (!Number.isSafeInteger(maxTokens) || maxTokens < 16 || maxTokens > model.maxOutput)) ||
      (temperature !== undefined && (!limits.adjustable || !Number.isFinite(temperature) || temperature < 0 || temperature > 2)) ||
      (topP !== undefined && (!limits.adjustable || !Number.isFinite(topP) || topP <= 0 || topP > 1)) ||
      (repetition !== undefined && (!limits.repetition || !Number.isFinite(repetition) || repetition <= 0 || repetition > 2)))
    return { input, error: t('Confira os parâmetros na aba Modelo.', 'Check the settings in the Model tab.', 'Revisa los parámetros en la pestaña Modelo.') }
  if (input + Math.max(1,outputReserve(s)) > model.context)
    return { input, error: t('Reduza a entrada ou o limite de saída.', 'Reduce the input or the output limit.', 'Reduce la entrada o el límite de salida.') }
  if (!text.trim()) return { input }

  // Allow only the fields used by this one text request, even for imported VCS settings.
  const request: ChatRequest = {
    model: model.id, provider: model.provider, system: s.system,
    effort, maxTokens, temperature, topP, repetition,
    web: false, image: false, code: false, messages: [{ role: 'user', text }],
  }
  return { input, request }
}

export interface PreviewResult {
  text: string
  elapsed: number
  servedModel?: string
  usage?: Answer['usage']
  warning?: string
}

export async function testInstructions(settings: Settings, access: Keys, text: string, signal: AbortSignal,
  progress: (text: string) => void, send = reply): Promise<PreviewResult> {
  signal.throwIfAborted()
  const { request, error } = previewPlan(settings, access, text)
  if (!request) throw Error(error ?? t('Escreva uma pergunta.', 'Enter a question.', 'Escribe una pregunta.'))
  const start = performance.now()
  const result: PreviewResult = { text: '', elapsed: 0 }
  for await (const event of send(request, signal)) {
    signal.throwIfAborted()
    switch (event.type) {
      case 'text':
        result.text += event.delta
        progress(result.text)
        break
      case 'model': result.servedModel = event.id; break
      case 'usage': if (validUsage(event)) result.usage = event; break
      case 'warning': result.warning = event.message; break
      case 'error': throw Error(event.message)
      case 'invoke':
      case 'image': throw Error(t('A prévia aceita apenas texto.', 'The preview accepts text only.', 'La vista previa solo admite texto.'))
      case 'done':
        if (!result.text.trim()) throw Error(t('O modelo não retornou texto.', 'The model returned no text.', 'El modelo no devolvió texto.'))
        result.elapsed = performance.now() - start
        return result
    }
  }
  signal.throwIfAborted()
  throw Error(t('A prévia foi interrompida.', 'The preview was interrupted.', 'Se interrumpió la vista previa.'))
}
