import type { Language } from '../ui/i18n.ts'
import { showsDraft, type Recent } from './workspace.ts'
import { isPlaceholder } from '../chat/chat.ts'

type Bridge = {
  postMessage(message: string): void
  addEventListener(type: 'message', listener: (event: MessageEvent) => void): void
  removeEventListener(type: 'message', listener: (event: MessageEvent) => void): void
}
type Host = {
  location: { origin: string }
  lumeSwitcher?: boolean
  chrome?: { webview?: Bridge }
}
type State = {
  account: string, active: string, language: Language, blocked: boolean
  recent: readonly Recent[]
  metadata: (id: string) => Recent | undefined
  available: () => boolean
  visit: (row: Recent) => void
  fallback: () => void
}

export function switchTitle(original:Recent,meta?:Recent){
  const row=meta?.named===false && original.named===false && original.opening && isPlaceholder(meta.label)
    ? original : meta ?? original
  // Before the first exchange the sidebar label may be unsent text or a filename.
  if ((row.draft || row.pending) && !row.opening) return ''
  // Keep the label on one line and avoid splitting a surrogate pair at the limit.
  return row.label.slice(0, 160).replace(/[\ud800-\udfff]/gu, '').replace(/[\u0000-\u001f]/g, ' ')
}

export function chatSwitcher(host: Host = window) {
  const webview = host.chrome?.webview
  if (host.location.origin !== 'https://lume.invalid' || host.lumeSwitcher !== true ||
      typeof webview?.postMessage !== 'function' || typeof webview.addEventListener !== 'function' ||
      typeof webview.removeEventListener !== 'function') return
  const bridge = webview

  let current: State | undefined
  let pending: (() => void) | undefined
  function update(next: State) {
    if (next.blocked || current?.active !== next.active || current.account !== next.account) pending?.()
    current = next
  }
  function dispose() {
    pending?.()
    current = undefined
  }
  function open() {
    const source = current
    if (pending || !source || source.blocked || !source.available()) return
    if (!source.recent.length) return source.fallback()
    // Only positional indices cross the bridge. Reordering during a sync must
    // never turn a reply for one chat into navigation to another.
    const ids: string[] = []
    const rows = source.recent.slice(0, 20000).map(row => {
      ids.push(row.id)
      const meta=source.metadata(row.id)
      return {
        title: switchTitle(row,meta), active: row.id === source.active,
        starred: !!row.starred, branch: !!row.branch, draft: showsDraft(row)
      }
    })
    const language = source.language === 'pt-BR' ? 'pt' : source.language
    const prefix = 'switcher:' + crypto.randomUUID() + ':'
    const detach = () => {
      clearTimeout(timer)
      bridge.removeEventListener('message', receive)
      pending = undefined
    }
    function finish(result: string) {
      if (pending !== detach) return
      detach()
      if (result === 'cancel' || !current?.available()) return
      if (result === 'search') return current.fallback()
      const id = /^(0|[1-9]\d{0,4})$/.test(result) ? ids[Number(result)] : undefined
      const row = id && current.recent.find(item => item.id === id)
      if (row) current.visit(row)
      else current.fallback()
    }
    function receive({ data }: MessageEvent) {
      if (typeof data === 'string' && data.startsWith(prefix)) finish(data.slice(prefix.length))
    }
    const timer = setTimeout(() => finish('failed'), 180000)
    pending = detach
    try {
      bridge.addEventListener('message', receive)
      bridge.postMessage(prefix + JSON.stringify({ language, rows }))
    } catch { finish('failed') }
  }
  return { open, update, dispose }
}
