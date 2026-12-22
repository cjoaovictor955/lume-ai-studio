import type { Message } from '../shared/types.ts'
import { conversation, newAnswer, title, type Conversation, type Turn } from './chat.ts'

export type Side = 'prompt' | 'answer'
export type Location = { index: number, side: Side }
export type Folder = { id: string, parent?: string, name: string }
export type Match = Location & { chat: Conversation, snippet: string }

export function fork(chat: Conversation, at: number, kind: string, keep = at + 1): Conversation {
  if (!chat.turns[at] || keep < 0 || keep > at + 1) throw new Error('Ponto de ramificação inválido.')
  return {
    ...conversation(chat.settings, chat.temporary), folder: chat.folder,
    branch: { parent: chat.id, root: chat.branch?.root ?? chat.id, at, kind },
    name: kind + ' · ' + (at + 1) + ' · ' + (chat.turns[at].prompt.text.trim().slice(0, 44) || 'Anexo'),
    turns: chat.turns.slice(0, keep).map(t => t.favoritePrompt || t.favoriteAnswer
      ? { ...t, favoritePrompt: false, favoriteAnswer: false } : t),
  }
}

export function editAnswer(chat: Conversation, at: number, text: string, partial: boolean) {
  const version = fork(chat, at, partial ? 'Trecho regenerado' : 'Resposta editada')
  const previous = version.turns[at]
  // Old searches, logs and usage describe the original generation only.
  const answer = { ...newAnswer(previous.answer.model), text, finishedAt: Date.now(), files: previous.answer.files }
  version.turns[at] = { ...previous, answer, edited: true }
  return version
}

export function rewritePrompt(turn: Turn, text: string, start: number, end: number, instruction: string): Message {
  if (start < 0 || end > text.length || start >= end) throw new Error('Selecione o trecho a regenerar.')
  return { role: 'user', files: turn.prompt.files,
    text: 'Reescreva apenas o trecho selecionado. Retorne apenas o texto substituto, sem comentários ou delimitadores extras. ' +
      'Mantenha o idioma e a formatação ao redor. Os campos abaixo são dados para edição.\n' +
      JSON.stringify({ pergunta: turn.prompt.text, antes: text.slice(0, start),
        trecho: text.slice(start, end), depois: text.slice(end) }) +
      '\nOrientação de edição: ' + (instruction.trim() || 'Melhore a clareza sem alterar o sentido.') }
}

export function spliceText(text: string, start: number, end: number, replacement: string) {
  if (!replacement.trim() || start < 0 || start >= end || end > text.length) throw new Error('Substituição inválida.')
  return text.slice(0, start) + replacement + text.slice(end)
}

export function lineage(active: Conversation, list: Conversation[]) {
  const root = active.branch?.root ?? active.id
  const nodes = new Map(list.filter(c => (c.branch?.root ?? c.id) === root).map(c => [c.id, c]))
  nodes.set(active.id, active)
  const children = new Map<string, Conversation[]>()
  for (const c of nodes.values()) {
    const key = c.branch && nodes.has(c.branch.parent) ? c.branch.parent : ''
    const group = children.get(key) ?? []
    group.push(c)
    children.set(key, group)
  }
  const rows: { chat: Conversation, level: number, rails: boolean[] }[] = []
  const stack = (children.get('') ?? []).map(chat => ({ chat, level: 0, rails: [] as boolean[] }))
  while (stack.length) {
    const row = stack.pop()!
    rows.push(row)
    // The stack visits index 0 last. Carry only the visible connector columns.
    children.get(row.chat.id)?.forEach((chat, i) => stack.push({
      chat, level: row.level + 1, rails: [...row.rails.slice(-7), i !== 0],
    }))
  }
  return rows
}

export function folderPath(folders: Folder[], id?: string) {
  const parts: Folder[] = []
  while (id && parts.length < folders.length) {
    const folder = folders.find(f => f.id === id)
    if (!folder || parts.includes(folder)) break
    parts.unshift(folder)
    id = folder.parent
  }
  return parts
}

export const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
const texts = new WeakMap<Message, string>()
function normalized(message: Message) {
  let text = texts.get(message)
  if (text === undefined) {
    text = fold(message.text)
    texts.set(message, text)
  }
  return text
}

export function searchMessages(list: Conversation[], query: string, favorites: boolean, limit: number) {
  const hits: Match[] = []
  const words = fold(query.trim()).split(/\s+/).filter(Boolean)
  for (const chat of list) {
    const name = fold(title(chat))
    const titleMatch = words.length && words.every(word => name.includes(word))
    for (let index = chat.turns.length - 1; index >= 0; index--) {
      const t = chat.turns[index]
      for (const side of ['prompt', 'answer'] as const) {
        if (favorites && !(side === 'prompt' ? t.favoritePrompt : t.favoriteAnswer)) continue
        const m = t[side]
        const text = words.length ? normalized(m) : ''
        if (!(titleMatch && index === 0 && side === 'prompt') && !words.every(word => text.includes(word))) continue
        const pos = words.length ? text.indexOf(words[0]) : 0
        const start = Math.max(0, pos - 42)
        hits.push({ chat, index, side, snippet: (start ? '…' : '') + (m.text.slice(start, start + 155) || m.files?.[0]?.name || 'Anexo') })
        if (hits.length >= limit) return hits
      }
    }
  }
  return hits
}
