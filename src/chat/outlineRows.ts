import type { Turn } from './chat.ts'
import { foldChat } from '../history/foldChat.ts'

export const filters = ['Tudo', 'Favoritos', 'Raciocínio', 'Web', 'Código'] as const
type Filter = typeof filters[number]
type Row = {
  index: number, name: string, favorite: boolean, reasoning: boolean, web: boolean, code: boolean
}

// Scope keys to the current dialog, immutable turn list and localized fallback.
// Only a text search needs folded keys. One extra hit is enough for "Show more".
export function outlineRows(turns: readonly Turn[], attachment: string) {
  const keys = new Map<number, string>()
  return (query: string, filter: Filter, limit: number) => {
    const rows: Row[] = []
    for (let index = turns.length - 1; index >= 0; index--) {
      const { prompt, answer, favoritePrompt, favoriteAnswer } = turns[index]
      const favorite = !!(favoritePrompt || favoriteAnswer)
      const reasoning = !!answer.summary
      const web = !!(answer.queries.length || answer.sources.length)
      if ((filter === 'Favoritos' && !favorite) || (filter === 'Raciocínio' && !reasoning) ||
          (filter === 'Web' && !web)) continue
      const name = prompt.text.trim() || prompt.files?.[0]?.name || attachment
      if (query) {
        let key = keys.get(index)
        if (key === undefined) {
          key = foldChat(name)
          keys.set(index, key)
        }
        if (!key.includes(query)) continue
      }
      const code = !!answer.scripts.length || answer.text.includes('```')
      if (filter === 'Código' && !code) continue
      if (rows.length === limit) return { rows, hasMore: true }
      rows.push({ index, name, favorite, reasoning, web, code })
    }
    return { rows, hasMore: false }
  }
}
