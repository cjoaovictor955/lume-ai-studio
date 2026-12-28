import { locale, t } from '../ui/i18n.ts'
import {ask} from '../ui/interface.ts'
import { useDeferredValue, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronRight, Columns2, Ellipsis, Folder as FolderIcon, FolderPlus, GitBranch, MessageSquare, Pencil, Search, Star, Trash2, X } from 'lucide-react'
import { Dialog, IconButton } from '../ui/common.tsx'
import { opening, title, type Conversation, type HistoryEntry } from '../chat/chat.ts'
import { useSearch } from './useSearch.ts'
import { fold, folderPath, branchTree, versionGroups, type Folder, type Location, type Match, type SearchField } from './versions.ts'

interface Navigation {
  select: (chat: HistoryEntry, target?: Location) => void
  compare: (chat: HistoryEntry) => void
  active: Conversation
  list: HistoryEntry[]
  close: () => void
}

export function Tree({ active, list, select, compare, close, branch, loading }: Navigation & { branch: () => void, loading:boolean }) {
  const [include,showVersions]=useState(false)
  const root=active.branch?.root??active.id
  const hasVersions=active.branch?.thread || list.some(c=>c.branch?.thread && c.branch.root===root)
  const rows = loading ? [] : branchTree(active, list,include)
  return <Dialog heading={t("Ramificações", "Branches", "Ramas")} close={close} className="tree">
    {loading ? <p role="status">{t('Carregando ramos…','Loading branches…','Cargando ramas…')}</p> :
      hasVersions && <div className="history-filter">
        <button aria-pressed={!include} onClick={()=>showVersions(false)}>{t('Ramos','Branches','Ramas')}</button>
        <button aria-pressed={include} onClick={()=>showVersions(true)}>{t('Ramos e versões','Branches and versions','Ramas y versiones')}</button>
      </div>}
    <div className="nodes">
      {rows.map(({chat,branch:source,level,rails},index) => <div key={chat.id} className="node row" style={{marginLeft: rails.length * 18}}>
        {rails.map((more,i) => <i key={i} aria-hidden="true" style={{left: (i - rails.length) * 18}}
          className={'tree-rail' + (more ? ' more' : '') + (i === rails.length - 1 ? ' elbow' : '')}/>)}
        {rows[index+1]?.level > level && <i className="stem" aria-hidden="true"/>}
        <button className="go" aria-current={active.id === chat.id} onClick={() => active.id === chat.id ? close() : select(chat)}>
          <span>{title(chat)}<small>{source ? source.kind + t(" · mensagem ", " · message ", " · mensaje ") + (source.at + 1) : 'Original'}
            {active.id === chat.id ? t(" · atual", " · current", " · actual") : ''} · {chat.turns.length} {chat.turns.length === 1 ? t("interação", "exchange", "interacción") : t("interações", "exchanges", "interacciones")}</small></span>
        </button>
        {chat.id !== active.id && <IconButton label={t("Comparar com ", "Compare with ", "Comparar con ") + title(chat)} onClick={() => compare(chat)}><Columns2 size={17}/></IconButton>}
      </div>)}
    </div>
    <div className="buttons"><button className="primary" disabled={!active.turns.length} onClick={branch}><GitBranch size={16}/>{t("Ramificar daqui", "Branch from here", "Crear rama desde aquí")}</button></div>
  </Dialog>
}

const pageSize = 40
const hitKey = (h: Match) => h.chat.id + ':' + h.index + ':' + h.side
type EditTarget = HistoryEntry | 'new' | 'rename'

function searchTerms(term: string, ranked: boolean) {
  const query = fold(term)
  const terms = new Set<string>()
  // Match the engine's token boundaries. Literal searches preserve C++, C#
  // and quoted phrases. The full-text index separates punctuation.
  const tokens = ranked ? /[\p{L}\p{N}]+/gu : /"[^"]+"/.test(query) ? /"([^"]+)"|[^\s"]+/gu : /\S+/gu
  for (const match of query.matchAll(tokens)) {
    const part = (match[1] ?? match[0]).trim()
    if (part) terms.add(part)
    if (terms.size === 64) break
  }
  return terms.size ? [...terms] : query ? [query] : []
}

function highlighted(text: string, terms: string[]) {
  if (!terms.length) return text
  const key = fold(text)
  const marked = new Uint8Array(key.length)
  for (const term of terms) {
    for (let at = key.indexOf(term); at >= 0; at = key.indexOf(term, at + term.length))
      marked.fill(1, at, at + term.length)
  }
  // Decomposed accents and other Unicode expansions shift UTF-16 offsets.
  // Only build this map when necessary, keeping the original snippet intact.
  let offsets: number[] | undefined
  if (text.length !== key.length) {
    offsets = [0]
    let end = 0
    for (const char of text) {
      end += char.length
      const width = fold(char).length
      for (let i = 0; i < width; i++) offsets.push(end)
      offsets[offsets.length - 1] = end
    }
  }
  const parts: ReactNode[] = []
  let cursor = 0
  for (let i = 0; i < marked.length; i++) {
    if (!marked[i]) continue
    const start = offsets?.[i] ?? i
    while (marked[i]) i++
    const end = offsets?.[i] ?? i
    parts.push(text.slice(cursor, start), <mark key={i}>{text.slice(start, end)}</mark>)
    cursor = end
  }
  return parts.length ? [...parts, text.slice(cursor)] : text
}

export function Library({ initialFavorites, active, list, loading, select, compare, close, remove, update, folders, changeFolders }: Navigation & {
  initialFavorites: boolean, loading: boolean, remove: (chat: HistoryEntry) => void, update: (chat: HistoryEntry) => void
  folders: Folder[], changeFolders: (folders: Folder[]) => boolean
}) {
  const [query, setQuery] = useState('')
  const [fav, setFav] = useState(initialFavorites)
  const [versions,showVersions]=useState(false)
  const [folder, enter] = useState<string>()
  const [count, setCount] = useState(pageSize)
  const [field, setField] = useState<SearchField>('all')
  const [recent, setRecent] = useState(false)
  const [selected, setSelected] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  const options = useRef<HTMLDivElement>(null)
  const id = useId()
  const [editor, setEditor] = useState<{entry:EditTarget,revision:number}>()
  const [folderError, setFolderError] = useState(false)
  // A Drive refresh may replace the listed versions while confirmation is open.
  const revision = useRef(0)
  useLayoutEffect(()=>{ revision.current++ },[list,folders])
  function edit(entry:EditTarget) {
    setFolderError(false)
    setEditor({entry,revision:revision.current})
  }
  const term = useDeferredValue(query.trim())
  const searching = !!query.trim() || fav
  const current = folders.find(f => f.id === folder)
  const sub = folders.filter(f => f.parent === folder)
  const path = folderPath(folders, folder)
  const inFolder = useMemo(() => {
    if (!folder) return list
    const ids = new Set(folders.filter(f => folderPath(folders, f.id).some(p => p.id === folder)).map(f => f.id))
    return list.filter(c => c.folder && ids.has(c.folder))
  }, [list, folders, folder])
  const {visible,base,multiple}=useMemo(()=>versionGroups(list,active.id),[list,active.id])
  const heads=useMemo(()=>new Set(visible.map(row=>row.id)),[visible])
  const scope=useMemo(()=>inFolder.filter(c=>heads.has(c.id)!==versions),[inFolder,versions,heads])
  const { hits,engine,pendingQuery } = useSearch(list,versions?scope:inFolder,term,fav,count + 1,field,recent)
  const stale = term !== query.trim() || loading
  const awaitingResults = stale || pendingQuery || (engine === 'loading' && list.length > 0)
  const results = useMemo(() => {
    if (!searching || stale) return []
    const terms = searchTerms(term,engine === 'ready')
    return hits.slice(0,count).map(hit => ({hit,key:hitKey(hit),snippet:highlighted(hit.snippet,terms)}))
  }, [searching,stale,term,hits,count,engine])
  const index = Math.max(0, results.findIndex(row => row.key === selected))
  const hasResults = results.length > 0
  useLayoutEffect(() => {
    if (hasResults) options.current?.children[index]?.scrollIntoView({block:'nearest'})
  }, [hasResults,index,term,field,recent,fav,versions])
  const chats = folder ? scope.filter(c => c.folder === folder) : scope
  const versionCount=versions ? scope.length : inFolder.length-scope.length
  function restart() {
    setFolderError(false); setCount(pageSize); setSelected(undefined)
  }
  function search(value: string) {
    restart(); setQuery(value)
    if (!value.trim()) { setField('all'); setRecent(false) }
  }
  function clear() {
    search('')
    input.current?.focus()
  }
  function open(hit: Match) {
    select(hit.chat, hit.index < 0 ? undefined : hit)
  }
  function onSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 ||
      event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return
    if (event.key === 'Escape' && query) {
      event.preventDefault()
      clear()
    }
    if (!hasResults || event.currentTarget.value.trim() !== term) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const next = (index + results.length + (event.key === 'ArrowDown' ? 1 : -1)) % results.length
      setSelected(results[next].key)
    } else if (event.key === 'Enter' && !event.repeat) {
      event.preventDefault()
      open(results[index].hit)
    }
  }
  function navigate(id?: string) {
    search(''); enter(id); setFav(false)
  }
  const fields: [SearchField,string][] = [
    ['all',t('Todos','All','Todos')], ['title',t('Títulos','Titles','Títulos')],
    ['prompt',t('Você','You','Tú')], ['answer',t('IA','AI','IA')]
  ]
  const canRank = engine === 'ready' || engine === 'loading'
  const more = (searching ? hits.length : chats.length) > count
  const resultCount = results.length + (more ? '+' : '') + (results.length === 1
    ? t(' resultado',' result',' resultado') : t(' resultados',' results',' resultados'))
  return <><Dialog heading={t("Histórico", "History", "Historial")} close={close} className="library">
    <div className="row library-search">
      <div className="searchbox"><Search size={17} aria-hidden/>
        <input type="search" ref={input} data-focus autoComplete="off" aria-label={t("Buscar", "Search", "Buscar")}
          placeholder={fav ? t('Buscar nos favoritos','Search favorites','Buscar en favoritos') : t('Buscar conversas','Search chats','Buscar chats')}
          aria-controls={hasResults ? id : undefined} aria-activedescendant={hasResults ? id+'-'+index : undefined}
          aria-describedby={id+'-help'} enterKeyHint="go" value={query} onKeyDown={onSearchKey}
          onChange={e => search(e.target.value)}/>
        {!!query && <IconButton label={t('Limpar busca','Clear search','Limpiar búsqueda')} onClick={clear}><X size={16}/></IconButton>}
      </div>
      <IconButton label={t("Favoritos", "Favorites", "Favoritos")} aria-pressed={fav} onClick={() => { restart(); setFav(!fav) }}>
        <Star size={18} fill={fav ? 'currentColor' : 'none'}/></IconButton>
    </div>
    <small id={id+'-help'} className="search-help">
      {t('Use aspas para buscar uma "frase exata".','Use quotes to find an "exact phrase".','Usa comillas para buscar una "frase exacta".')}
      <span>{t('↑ ↓ navegar · Enter abrir','↑ ↓ navigate · Enter open','↑ ↓ navegar · Intro abrir')}</span>
    </small>
    {(versions || versionCount>0) && <div className="history-filter" role="group" aria-label={t('Exibir','Show','Mostrar')}>
      <button aria-pressed={!versions} onClick={()=>{restart();showVersions(false)}}>
        {searching ? t('Todas as versões','All versions','Todas las versiones') : t('Conversas','Chats','Chats')}
      </button>
      <button aria-pressed={versions} onClick={()=>{restart();showVersions(true)}}>
        {t('Outras versões','Other versions','Otras versiones')} <span>{versionCount}</span>
      </button>
    </div>}
    {(!searching || current) && <div className="row crumbs">
      <button onClick={() => navigate()}>{t("Tudo", "All", "Todo")}</button>
      {path.map(f => <span key={f.id}><ChevronRight size={12}/><button onClick={() => navigate(f.id)}>{f.name}</button></span>)}
      <div className="space"/>
      {current && <IconButton label={t("Renomear pasta", "Rename folder", "Cambiar nombre de carpeta")} onClick={() => edit('rename')}><Pencil size={15}/></IconButton>}
      {current && !loading && !current.project && !sub.length && !inFolder.length && <IconButton label={t("Excluir pasta vazia", "Delete empty folder", "Eliminar carpeta vacía")} onClick={async () => {
        const start = revision.current
        if (!await ask(t("A pasta “", "The folder “", "Se eliminará la carpeta «")+current.name+t("” será removida.", "” will be deleted.", "»."),t("Excluir", "Delete", "Eliminar"),t("Excluir pasta vazia?", "Delete empty folder?", "¿Eliminar carpeta vacía?"))) return
        if(start===revision.current && changeFolders(folders.filter(f => f !== current))) navigate(current.parent)
        else setFolderError(true)
      }}><Trash2 size={15}/></IconButton>}
      <IconButton label={t("Nova pasta", "New folder", "Nueva carpeta")} disabled={loading} onClick={() => { navigate(folder); edit('new') }}><FolderPlus size={17}/></IconButton>
    </div>}
    {folderError && <small role="alert">{folderFailure()}</small>}
    {searching && <>
      <div className="search-filters">
        <div className="row" role="group" aria-label={t('Buscar em','Search in','Buscar en')}>
          {fields.map(([value,label]) => <button key={value} aria-pressed={field === value}
            onClick={() => { restart(); setField(value) }}>{label}</button>)}
        </div>
        {canRank && <select aria-label={t('Ordenar resultados','Sort results','Ordenar resultados')} value={recent ? 'recent' : 'relevance'}
          onChange={e => { restart(); setRecent(e.target.value === 'recent') }}>
          <option value="relevance">{t('Relevância','Relevance','Relevancia')}</option>
          <option value="recent">{t('Mais recentes','Most recent','Más recientes')}</option>
        </select>}
      </div>
      {!loading && <div className="search-summary" role="status">
        {hasResults && <small>{resultCount}</small>}
        {!!query.trim() && !!list.length && <small className="engine">
          {stale || pendingQuery ? t("Buscando…", "Searching…", "Buscando…")
            : engine === 'ready' ? t("Busca local · Tantivy", "Local search · Tantivy", "Búsqueda local · Tantivy")
            : engine === 'literal' ? t("Busca local · literal", "Local search · literal", "Búsqueda local · literal")
            : engine === 'loading' ? t("Preparando o índice local…", "Preparing local index…", "Preparando el índice local…")
            : t("Busca local básica · índice indisponível", "Basic local search · index unavailable", "Búsqueda local básica · índice no disponible")}
        </small>}
      </div>}
    </>}
    {loading && <p role="status">{t('Carregando histórico…','Loading history…','Cargando historial…')}</p>}
    {!loading && <div className="library-list">
      {!searching && !!sub.length && <div className="history-folders">
        {sub.map(f => <button className="folder" key={f.id} onClick={() => navigate(f.id)}>
          <FolderIcon size={17}/><span>{f.name}</span>{f.project && <small>{t('Projeto','Project','Proyecto')}</small>}<ChevronRight size={14}/></button>)}
      </div>}
      {searching ? hasResults && <div ref={options} role="listbox" id={id} aria-label={t('Resultados','Results','Resultados')}>
        {results.map(({hit:h,key,snippet},i) =>
          <button className="hit" key={key} role="option" id={id+'-'+i} aria-selected={index===i} tabIndex={-1}
            onMouseDown={e=>e.preventDefault()} onClick={() => open(h)}>
            <small>{!heads.has(h.chat.id) && t('Versão · ','Version · ','Versión · ')}{h.index < 0 ? t("Rascunho", "Draft", "Borrador") :
              field === 'title' ? t('Título','Title','Título') + ' · ' + new Date(h.chat.updated).toLocaleDateString(locale()) :
              (h.side === 'answer' ? t("IA", "AI", "IA") : t("Você", "You", "Tú")) + ' · ' + title(h.chat) + ' · ' + (h.index + 1)}</small>
            <span>{snippet}</span>
          </button>)}
      </div> :
        chats.slice(0,count).map(c => {
          const label = title(c)
          const here = active.id === c.id
          const branch = !!base(c.id)?.branch
          const date = new Date(c.updated)
          const detail = versions ? c.branch?.kind ?? 'Original' : branch ? t('Ramo','Branch','Rama') : ''
          const place = folder ? '' : folderPath(folders,c.folder).map(f => f.name).join(' / ')
          const meta = [here && t('Atual','Current','Actual'), detail, date.toLocaleDateString(locale()),
            versions && date.toLocaleTimeString(locale()), place].filter(Boolean).join(' · ')
          const preview = !versions && opening(c)
          return <div className="row history-item" key={c.id}>
            <button className="go" aria-current={here} onClick={() => here ? close() : select(c)}>
              {c.starred ? <Star size={16} fill="currentColor"/> : branch ? <GitBranch size={16}/> : <MessageSquare size={16}/>}
              <span>{label}{preview && preview !== label && <small>{preview}</small>}<small>{meta}</small></span>
            </button>
            {!!active.turns.length && !!c.turns.length && !here && <IconButton label={t("Comparar com ", "Compare with ", "Comparar con ") + label} onClick={() => compare(c)}><Columns2 size={16}/></IconButton>}
            <IconButton aria-haspopup="dialog" label={t("Organizar ", "Organize ", "Organizar ") + label} onClick={() => edit(c)}><Ellipsis size={17}/></IconButton>
          </div>
        })}
      {!awaitingResults && !(searching ? hits.length : chats.length || sub.length) && <p role="status">{fav
        ? field === 'title' ? t('Nenhuma conversa com estrela aqui.','No starred chats here.','Aquí no hay chats destacados.')
          : t("Nenhuma mensagem favorita aqui.", "No favorite messages here.", "Aquí no hay mensajes favoritos.")
        : t("Nenhuma conversa encontrada.", "No chats found.", "No se encontraron conversaciones.")}</p>}
      {more && !stale && <button className="search-more" onClick={() => {
        if (searching) { setSelected(hitKey(hits[count])); input.current?.focus({preventScroll:true}) }
        setCount(count + pageSize)
      }}>{t("Mostrar mais", "Show more", "Mostrar más")}</button>}
    </div>}
  </Dialog>
  {editor && <LibraryEditor entry={editor.entry} current={current} folders={folders} changeFolders={changeFolders}
    update={update} remove={remove} shared={typeof editor.entry !== 'string' && multiple(editor.entry.id)}
    valid={()=>editor.revision===revision.current} close={()=>setEditor(undefined)}/>}
  </>
}

function folderFailure() {
  return t('Não foi possível salvar as pastas neste navegador.', 'Unable to save folders in this browser.', 'No se pudieron guardar las carpetas en este navegador.')
}

// Keep navigation mounted beneath the editor so cancel restores the same row,
// keyboard focus and scroll position. Only submitting the form changes metadata.
function LibraryEditor({entry,current,folders,changeFolders,update,remove,shared,valid,close}:{
  entry:EditTarget, current?:Folder, folders:Folder[], changeFolders:(next:Folder[])=>boolean
  update:(chat:HistoryEntry)=>void, remove:(chat:HistoryEntry)=>void, shared:boolean, valid:()=>boolean, close:()=>void
}) {
  const chat = typeof entry==='string' ? undefined : entry
  const [name,setName] = useState(()=>chat ? title(chat) : entry==='rename' ? current?.name??'' : '')
  const [starred,setStarred] = useState(!!chat?.starred)
  const [dest,setDest] = useState(chat?.folder??'')
  const [error,setError] = useState('')
  function stale() {
    if (valid()) return false
    setError(t('O histórico mudou. Reabra o item antes de continuar.', 'History changed. Reopen the item before continuing.', 'El historial cambió. Vuelve a abrir el elemento antes de continuar.'))
    return true
  }
  function submit() {
    const value = name.trim()
    if (!value || stale()) return
    if (chat) {
      const next = value===title(chat) ? chat.name : value
      if (next!==chat.name || starred!==!!chat.starred || dest!==(chat.folder??''))
        update({...chat,name:next,starred,folder:dest||undefined})
      close()
      return
    }
    const parent = entry==='rename' ? current?.parent : current?.id
    if (folders.some(f => f.parent===parent && (entry!=='rename' || f!==current) && fold(f.name)===fold(value))) {
      setError(t('Já existe uma pasta com esse nome aqui.', 'A folder with this name already exists here.', 'Ya hay una carpeta con ese nombre aquí.'))
      return
    }
    const next = entry==='rename' ? folders.map(f=>f===current ? {...f,name:value} : f)
      : [...folders,{id:crypto.randomUUID(),parent,name:value}]
    if (changeFolders(next)) close()
    else setError(folderFailure())
  }
  async function confirmDelete(target:HistoryEntry) {
    if (stale()) return
    const scope = shared
      ? t('Excluir apenas esta versão do histórico e dos aparelhos sincronizados? As outras versões serão mantidas.', 'Delete only this version from history and synced devices? Other versions will stay.', '¿Eliminar solo esta versión del historial y los dispositivos sincronizados? Se conservarán las demás versiones.')
      : t('Excluir esta conversa do histórico e dos aparelhos sincronizados?', 'Delete this chat from history and synced devices?', '¿Eliminar el chat del historial y los dispositivos sincronizados?')
    const when = shared ? (target.branch?.kind ?? 'Original')+' · '+new Date(target.updated).toLocaleString(locale())+'\n' : ''
    if (await ask(when+scope,t('Excluir','Delete','Eliminar'),title(target)) && !stale()) {
      close()
      remove(target)
    }
  }
  const heading = chat ? t('Organizar conversa','Organize chat','Organizar conversación') : entry==='new'
    ? t('Nova pasta','New folder','Nueva carpeta') : t('Renomear pasta','Rename folder','Cambiar nombre de carpeta')
  return <Dialog heading={heading} close={close} className="library-editor">
    <form onSubmit={event=>{event.preventDefault();submit()}}>
      {shared && <p>{t('Nome, pasta e estrela valem para todas as versões.', 'Name, folder and star apply to all versions.', 'El nombre, la carpeta y la estrella se aplican a todas las versiones.')}</p>}
      <label className="field">{chat ? t('Nome da conversa','Chat name','Nombre de la conversación') : t('Nome da pasta','Folder name','Nombre de carpeta')}
        <input data-focus required value={name} onChange={e=>{setName(e.target.value);setError('')}}/></label>
      {chat && <>
        <label className="field">{t('Mover para','Move to','Mover a')}<select value={dest} onChange={e=>setDest(e.target.value)}>
          <option value="">{t('Sem pasta','No folder','Sin carpeta')}</option>
          {dest && !folders.some(f=>f.id===dest) && <option disabled value={dest}>{t('Pasta indisponível','Unavailable folder','Carpeta no disponible')}</option>}
          {folders.map(f=><option key={f.id} value={f.id}>{folderPath(folders,f.id).map(p=>p.name).join(' / ')}</option>)}
        </select></label>
        <button type="button" aria-pressed={starred} onClick={()=>setStarred(!starred)}>
          <Star size={16} fill={starred?'currentColor':'none'}/>{t('Favoritar conversa','Star chat','Marcar como favorita')}</button>
      </>}
      {error && <small role="alert">{error}</small>}
      <div className="buttons">
        <button type="button" onClick={close}>{t('Cancelar','Cancel','Cancelar')}</button>
        <button className="primary" disabled={!name.trim()}>{t('Salvar','Save','Guardar')}</button>
      </div>
    </form>
    {chat && <div className="library-delete">
      <button className="danger" type="button" onClick={()=>confirmDelete(chat)}><Trash2 size={16}/>{shared
        ? t('Excluir esta versão','Delete this version','Eliminar esta versión')
        : t('Excluir conversa','Delete chat','Eliminar conversación')}</button>
    </div>}
  </Dialog>
}
