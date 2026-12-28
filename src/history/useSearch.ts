import { useEffect, useMemo, useRef, useState } from 'react'
import type { SearchRequest } from './tantivy.ts'
import type { HistoryEntry } from '../chat/chat.ts'
import { prepareSearch, searchMessages, searchPage, searchScope, type SearchField } from './versions.ts'
import { logic,postLogicJob } from '../platform/logic.ts'

type Results = { list: HistoryEntry[], term: string, ids: Uint32Array }
type Index = {list:HistoryEntry[], engine:'loading'|'ready'|'fallback'}
type Query = Extract<SearchRequest,{term:string}>

// Keep only executable code, never an account's search index. After the
// first search, a new dialog can warm its own index without a new download.
let compiled:WebAssembly.Module|undefined

export function useSearch(list: HistoryEntry[], scope: HistoryEntry[], term: string, favorites: boolean,
  limit: number,field:SearchField='all',recent=false) {
  const indexable = useMemo(() => !!term && logic().indexable_query(term),[term])
  // A first visit to the history or favorites needs no search download.
  // Keep a requested index across queries until its source changes.
  const [index,setIndex] = useState<Index>()
  const current = index?.list===list ? index : undefined
  const requested = !!list.length && (indexable || !!current || !!compiled)
  const docs = useMemo(() => requested ? prepareSearch(list) : undefined,[requested,list])
  const allowed = useMemo(() => docs ? searchScope(list,scope) : undefined,[docs,list,scope])
  const send = useRef<((query:Query)=>void) | null>(null)
  const pending = useRef({serial:0,term:''})
  const engine = !indexable ? 'literal' : current?.engine ?? 'loading'
  const [results, setResults] = useState<Results>()
  useEffect(() => {
    setResults(undefined)
    if (!docs) { setIndex(undefined); return }
    const status = (engine:Index['engine'])=>setIndex({list,engine})
    status('loading')
    let ready = false
    let indexed = false
    const markReady = () => {
      if (ready) return
      ready = true
      status('ready')
    }
    let active = true
    let task: Worker | undefined
    let queryTimeout: number | undefined
    const stop = () => {
      active = false
      clearTimeout(timeout)
      clearTimeout(queryTimeout)
      task?.terminate()
      send.current = null
    }
    const failed = () => {
      if (!active) return
      stop()
      status('fallback')
    }
    const timeout = window.setTimeout(failed,30000)
    try {
      task = new Worker(new URL('./search.worker.ts',import.meta.url), { type:'module' })
      // Index completion and delivery of the current query are independent.
      // A lost reply must not leave the history waiting indefinitely.
      send.current = query => {
        clearTimeout(queryTimeout)
        if (!indexed || !query.term) return
        queryTimeout = window.setTimeout(failed,30000)
        try { task?.postMessage(query) } catch { failed() }
      }
      task.onerror = failed
      task.onmessageerror = failed
      task.onmessage = ({data}) => {
        if (!active) return
        if (data.error) { failed(); return }
        if (data.searchModule instanceof WebAssembly.Module) { compiled=data.searchModule; return }
        if (data.indexed) {
          indexed = true
          clearTimeout(timeout)
          // Keep the literal preview until its corresponding ranked results
          // arrive. Index completion alone has no matching message IDs.
          if (!pending.current.term) markReady()
          else send.current?.(pending.current)
          return
        }
        if (data.serial === pending.current.serial) {
          clearTimeout(queryTimeout)
          setResults({list,term:pending.current.term,ids:data.ids})
          markReady()
        }
      }
      postLogicJob(task,{documents:docs.texts,shareModule:true} satisfies SearchRequest,compiled && {searchModule:compiled})
    } catch { failed() }
    return stop
  },[docs,list])
  useEffect(() => {
    pending.current = {term:indexable?term:'',serial:pending.current.serial+1}
    send.current?.(pending.current)
  },[indexable,term,docs])

  const hits = useMemo(() => {
    if (!term && !favorites) return []
    if (docs && allowed && engine === 'ready') {
      if (results?.list !== list || results.term !== term) return []
      return searchPage(docs,results.ids,allowed,term,favorites,limit,field,recent)
    }
    if (docs && allowed && engine==='loading' && scope===list && !favorites && field==='all' && !recent) {
      // A title and its first prompt can share one destination. Include both
      // before the normal deduplication. Filtered lists use the full scan.
      const ids=logic().literal_ids(docs.texts,term,limit*2)
      return searchPage(docs,ids,allowed,term,false,limit,field,recent)
    }
    // Literal search remains available during startup and for punctuation-only queries.
    return searchMessages(scope,term,favorites,limit,field)
  },[docs,allowed,term,favorites,limit,scope,results,engine,list,field,recent])
  const pendingQuery = engine === 'ready' && (results?.list !== list || results.term !== term)
  return { hits,engine,pendingQuery }
}
