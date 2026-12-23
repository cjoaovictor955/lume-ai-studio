export type SavedPrompt = { id:string, title:string, text:string }

// Never replace text typed while the previous answer is in flight.
export function joinDraft(first:string, next:string) {
  return first && next ? first + '\n\n' + next : first || next
}

export function quoteText(text:string) {
  return text.trim().split(/\r\n?|\n/).map(line => '> ' + line).join('\n') + '\n\n'
}

export function useTemplate(text:string, draft:string) {
  const slot = '{{rascunho}}'
  if (!text.includes(slot)) return joinDraft(draft,text)
  return text.replaceAll(slot, () => draft)
}

export function readPrompts(raw:string|null): SavedPrompt[] {
  if (raw === null) return []
  const values:unknown = JSON.parse(raw)
  const ids = new Set<string>()
  if (!Array.isArray(values) || values.some(item => {
    if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id) ||
        typeof item.title !== 'string' || !item.title.trim() ||
        typeof item.text !== 'string' || !item.text.trim()) return true
    ids.add(item.id)
    return false
  })) throw new Error('Lista de prompts inválida.')
  return values
}

// Detect stale editors before changing or removing a prompt in shared browser storage.
export function writePrompts(storage:Pick<Storage,'getItem'|'setItem'>, key:string,
  before:SavedPrompt[], next:SavedPrompt[]) {
  const stored = readPrompts(storage.getItem(key))
  if (JSON.stringify(before) !== JSON.stringify(stored)) {
    throw new Error('Outra aba alterou os prompts. Copie suas alterações e reabra a lista.')
  }
  storage.setItem(key, JSON.stringify(next))
}
