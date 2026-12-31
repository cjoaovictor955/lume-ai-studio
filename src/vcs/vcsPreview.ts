import { resolveModel, sampling, supportsPro } from '../../shared/models.ts'
import { validPromptCache } from '../../shared/promptCache.ts'
import type { ChatRequest, Settings } from '../../shared/types.ts'
import { applyEvent, estimate, newAnswer, reply, usageTable, type Answer, type Keys } from '../chat/chat.ts'
import { conversationCost, costLabel, incomplete, overrides } from '../usage/pricing.ts'
import { t } from '../ui/i18n.ts'
import { logic } from '../platform/logic.ts'

export type GuideFields = Partial<Record<'role' | 'task' | 'context' | 'format', string>>
export function guideLabels() {
  return {
    role: t('Papel', 'Role', 'Papel'),
    task: t('Tarefa', 'Task', 'Tarea'),
    context: t('Contexto', 'Context', 'Contexto'),
    format: t('Formato', 'Format', 'Formato'),
  }
}

export function appendGuide(system: string, fields: GuideFields): string {
  return logic().vcs_append_guide(system, fields, guideLabels())
}

const catalog = { sampling, supportsPro, validPromptCache }
type PreviewPlan = {input: number, error?: string, request?: ChatRequest}

export function previewPlan(s: Settings, access: Keys, text: string): PreviewPlan {
  const model = resolveModel(s.model)
  return logic().vcs_preview_plan(s, access, text, model, estimate(s.system) + estimate(text), catalog, {
    model: t('Escolha um modelo de conversa disponível.', 'Choose an available chat model.', 'Elige un modelo de chat disponible.'),
    key: t('Configure a chave deste provedor para testar.', 'Set up this provider’s key to test.', 'Configura la clave del proveedor para probar.'),
    parameters: t('Confira os parâmetros na aba Modelo.', 'Check the settings in the Model tab.', 'Revisa los parámetros en la pestaña Modelo.'),
    context: t('Reduza a entrada ou o limite de saída.', 'Reduce the input or the output limit.', 'Reduce la entrada o el límite de salida.'),
  })
}

export interface PreviewResult extends Answer {
  warning?: string
}

export function firstDifference(text: string, expected: string): {line: number, column: number} | undefined {
  return logic().vcs_difference(text, expected, false)
}

type PreviewStats = {
  tokens: ReturnType<typeof usageTable>['total'], cost: string, partial: boolean,
  unknownCache: boolean, ratesUnavailable: boolean
}

export function previewStats(answer: Answer, suffix: string, read = (key: string) => localStorage.getItem(key)): PreviewStats {
  let raw: string | null = null
  let unavailable = false
  try { raw = read('lume.rates.1' + suffix) }
  catch { unavailable = true }
  const turns = [{prompt: {role:'user' as const, text:''}, answer}]
  const usage = usageTable(turns)
  const {total} = conversationCost(turns, overrides(raw))
  return logic().vcs_preview_stats(usage, total, costLabel(total), incomplete(total), unavailable)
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
    const action = logic().vcs_preview_event(event.type,
      t('A prévia aceita apenas texto.', 'The preview accepts text only.', 'La vista previa solo admite texto.'))
    result = applyEvent(result, event, performance.now() - start)
    if (action === 'finish') {
      return logic().vcs_finish_preview(result, Date.now(),
        t('O modelo não retornou texto.', 'The model returned no text.', 'El modelo no devolvió texto.'))
    }
    if (typeof progress === 'function') {
      if (action === 'text') progress(result.text)
    } else if (action === 'text' || action === 'update') {
      progress.update(result)
    }
  }
  signal.throwIfAborted()
  throw Error(t('A prévia foi interrompida.', 'The preview was interrupted.', 'Se interrumpió la vista previa.'))
}
