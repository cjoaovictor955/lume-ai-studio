import { useEffect, useMemo, useRef, useState } from 'react'
import type { SearchRequest } from './tantivy.ts'
import type { HistoryEntry } from '../chat/chat.ts'
import { fold, rankedHits, searchDocuments, searchMessages } from './versions.ts'

type Results = { list: HistoryEntry[], term: string, ids: Uint32Array }
type Engine = 'loading' | 'ready' | 'fallback'

export function useSearch(list: HistoryEntry[], scope: HistoryEntry[], term: string, favorites: boolean, limit: number) {
  const indexable = useMemo(() => {
    const words = fold(term).match(/[\p{L}\p{N}]+/gu)
    if (!words || words.length > 64) return false
    const encoder = new TextEncoder()
    return words.every(word => word.length < 256 && encoder.encode(word).length < 256)
  },[term])
  const docs = useMemo(() => searchDocuments(list),[list])
  const allowed = useMemo(() => new Set(scope.map(c => c.id)),[scope])
  const worker = useRef<Worker | null>(null)
  const pending = useRef({serial:0,term:''})
  const [engine, status] = useState<Engine>('loading')
  const [results, setResults] = useState<Results>()
  useEffect(() => {
    if (!docs.length) return
    status('loading')
    let active = true
    const stop = () => {
      active = false
      worker.current?.terminate()
      worker.current = null
    }
    const failed = () => {
      if (!active) return
      stop()
      status('fallback')
    }
    const timeout = window.setTimeout(failed,30000)
    try {
      const task = new Worker(new URL('./search.worker.ts',import.meta.url), { type:'module' })
      worker.current = task
      task.onerror = failed
      task.onmessageerror = failed
      task.onmessage = ({data}) => {
        if (!active) return
        if (data.error) { failed(); return }
        if (data.indexed) { clearTimeout(timeout); status('ready'); return }
        if (data.serial === pending.current.serial) setResults({list,term:pending.current.term,ids:data.ids})
      }
      task.postMessage({documents:docs.map(d => d.text)} satisfies SearchRequest)
    } catch { failed() }
    return () => { clearTimeout(timeout); stop() }
  },[docs,list])
  useEffect(() => {
    pending.current = {term,serial:pending.current.serial+1}
    if (indexable) worker.current?.postMessage(pending.current satisfies SearchRequest)
  },[indexable,term,docs])

  const hits = useMemo(() => {
    if (!term && !favorites) return []
    if (indexable && engine === 'ready') {
      if (results?.list !== list || results.term !== term) return []
      return rankedHits(docs,results.ids,allowed,term,favorites,limit)
    }
    // Literal search remains available during startup and for punctuation-only queries.
    return searchMessages(scope,term,favorites,limit)
  },[docs,allowed,term,favorites,limit,scope,results,engine,list,indexable])
  const pendingQuery = engine === 'ready' && indexable && (results?.list !== list || results.term !== term)
  return { hits, engine, pendingQuery, indexable }
}
