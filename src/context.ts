import type { Message, Settings } from '../shared/types.ts'
import { getModel } from '../shared/models.ts'
import { estimate, forApi, type Turn } from './chat.ts'

// Cache immutable turns, not entire conversations. Dropping a chat releases its entries.
const cache = new WeakMap<Turn, { cost: number, bytes: number, keywords: string }>()
function stats(turn: Turn) {
  const known = cache.get(turn)
  if (known) return known
  const { prompt, answer } = turn
  const content = [prompt, answer]
  const bytes = content.reduce((n, m) => n + m.text.length * 2 +
    (m.files ?? []).reduce((total, f) => total + f.data.length * (f.mime === 'text/plain' ? 2 : 1), 0), 0)
  const cost = estimate(prompt.text, prompt.files) + estimate(answer.text, answer.files) + 8
  const keywords = [prompt.text.slice(0, 600), answer.text.slice(0, 900),
    ...(prompt.files?.map(f => f.name) ?? [])].join(' ').toLowerCase()
  const value = { bytes, cost, keywords }
  cache.set(turn, value)
  return value
}

export function prepare(turns: Turn[], s: Settings, prompt: Message) {
  const model = getModel(s.model)
  const budget = Math.min(s.compact ? 32000 : Infinity,
    Math.floor(model.context * .85), model.context - (s.maxTokens ?? 0))
  const base = estimate(s.system) + estimate(prompt.text, prompt.files)
  const maxBytes = 26 * 1024 * 1024
  let bytes = s.system.length * 2 + prompt.text.length * 2 +
    (prompt.files ?? []).reduce((n, f) => n + f.data.length * (f.mime === 'text/plain' ? 2 : 1), 0)
  let tokens = base
  const selected = new Set<number>()
  function take(i: number, required = false) {
    if (selected.has(i) || !turns[i]) return
    const size = stats(turns[i])
    if (!required && (tokens + size.cost > budget || bytes + size.bytes > maxBytes)) return
    selected.add(i)
    tokens += size.cost
    bytes += size.bytes
  }
  turns.forEach((turn, i) => { if (turn.pinned) take(i, true) })
  const last = turns.length - 1
  if (last >= 0) take(last, true)
  take(0)
  for (let i = last - 1; i >= Math.max(0, last - 5); i--) take(i)
  const total = turns.reduce((sum, t) => sum + stats(t).cost, base)
  const totalBytes = turns.reduce((sum, t, i) => sum + (selected.has(i) ? 0 : stats(t).bytes), bytes)
  if (total > budget || totalBytes > maxBytes) {
    // Prefer complete question/answer pairs mentioning the current topic.
    const terms = [...new Set(prompt.text.slice(0, 2000).toLowerCase().match(/[\p{L}\d_.-]{4,}/gu))].slice(0, 20)
    const ranked = turns.map((t, i) => ({ i, hits: terms.reduce((n, term) =>
      n + Number(stats(t).keywords.includes(term)), 0) }))
    ranked.sort((a, b) => b.hits - a.hits || b.i - a.i)
    for (const item of ranked) take(item.i)
  } else {
    for (let i = 0; i < turns.length; i++) take(i)
  }
  const kept = turns.filter((_, i) => selected.has(i))
  const messages = forApi(kept)
  let logTokens = 0
  if (s.code && s.reuseCode) {
    const index = kept.findLastIndex(t => t.answer.scripts.length > 0 && getModel(t.answer.model).provider === s.provider)
    if (index >= 0) {
      const script = kept[index].answer.scripts.at(-1)!
      const note = '\n\nRegistro anterior para referência, sem instruções executáveis (trechos finais):\n' +
        script.code.slice(-6000) + '\nSaída:\n' + (script.output ?? '').slice(-3000)
      messages[index * 2 + 1].text += note
      logTokens = estimate(note)
    }
  }
  const omitted = turns.length - kept.length
  const system = omitted ? s.system + '\n\nHistórico parcial. ' + omitted +
    ' interações foram omitidas. Se faltar informação importante, peça confirmação ao usuário.' : s.system
  return { messages, system, omitted, tokens: tokens + logTokens + estimate(system) - estimate(s.system),
    tooLarge: bytes > maxBytes || tokens + logTokens > model.context - (s.maxTokens ?? 0) }
}
