import { locale, t } from '../ui/i18n.ts'
import {ask} from '../ui/interface.ts'
import { useDeferredValue, useMemo, useState } from 'react'
import { ChevronRight, Columns2, Ellipsis, Folder as FolderIcon, FolderPlus, GitBranch, MessageSquare, Pencil, Search, Star, Trash2 } from 'lucide-react'
import { Dialog, IconButton } from '../ui/common.tsx'
import { opening, title, type Conversation, type HistoryEntry } from '../chat/chat.ts'
import { useSearch } from './useSearch.ts'
import { fold, folderPath, branchTree, versionGroups, type Folder, type Location } from './versions.ts'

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

export function Library({ initialFavorites, active, list, select, compare, close, remove, update, folders, changeFolders }: Navigation & {
  initialFavorites: boolean, remove: (chat: HistoryEntry) => void, update: (chat: HistoryEntry) => void
  folders: Folder[], changeFolders: (folders: Folder[]) => boolean
}) {
  const [query, setQuery] = useState('')
  const [fav, setFav] = useState(initialFavorites)
  const [versions,showVersions]=useState(false)
  const [folder, enter] = useState<string>()
  const [count, setCount] = useState(40)
  const [edit, setEdit] = useState<HistoryEntry>()
  const [name, setName] = useState('')
  const [dest, setDest] = useState('')
  const [action, setAction] = useState<'new' | 'rename'>()
  const [error, setError] = useState('')
  const [confirm, setConfirm] = useState(false)
  const term = useDeferredValue(query.trim())
  const searching = !!term || fav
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
  const { hits,engine,pendingQuery } = useSearch(list,versions?scope:inFolder,term,fav,count + 1)
  const awaitingResults = pendingQuery || (engine === 'loading' && list.length > 0)
  const chats = folder ? scope.filter(c => c.folder === folder) : scope
  const versionCount=versions ? scope.length : inFolder.length-scope.length
  const reset = () => { setAction(undefined); setEdit(undefined); setConfirm(false); setName(''); setError('') }
  function navigate(id?: string) {
    reset(); enter(id); setCount(40); setQuery(''); setFav(false)
  }
  function store(next: Folder[]) {
    if (changeFolders(next)) { reset(); return true }
    setError(t("Não foi possível salvar as pastas neste navegador.", "Unable to save folders in this browser.", "No se pudieron guardar las carpetas en este navegador."))
    return false
  }
  function submit() {
    const value = name.trim()
    if (!value) return
    if (edit) {
      update({ ...edit, name: value, folder: dest || undefined })
      reset()
      return
    }
    const parent = action === 'rename' ? current?.parent : folder
    if (folders.some(f => f.parent === parent && (action !== 'rename' || f.id !== folder) && fold(f.name) === fold(value))) {
      setError(t("Já existe uma pasta com esse nome aqui.", "A folder with this name already exists here.", "Ya hay una carpeta con ese nombre aquí."))
      return
    }
    if (action === 'rename') store(folders.map(f => f.id === folder ? { ...f, name: value } : f))
    else store([...folders, {id: crypto.randomUUID(), parent, name: value}])
  }
  return <Dialog heading={t("Histórico", "History", "Historial")} close={close} className="library">
    <div className="row library-search">
      <label className="searchbox"><Search size={17}/><input type="search" data-focus aria-label={t("Buscar", "Search", "Buscar")} placeholder={t("Buscar em todas as mensagens", "Search all messages", "Buscar en todos los mensajes")}
        value={query} onChange={e => { setQuery(e.target.value); setCount(40); reset() }}/></label>
      <IconButton label={t("Favoritos", "Favorites", "Favoritos")} aria-pressed={fav} onClick={() => { reset(); setFav(!fav); setCount(40) }}>
        <Star size={18} fill={fav ? 'currentColor' : 'none'}/></IconButton>
    </div>
    {(versions || versionCount>0) && <div className="history-filter" role="group" aria-label={t('Exibir','Show','Mostrar')}>
      <button aria-pressed={!versions} onClick={()=>{reset();setCount(40);showVersions(false)}}>
        {t('Conversas','Chats','Chats')}
      </button>
      <button aria-pressed={versions} onClick={()=>{reset();setCount(40);showVersions(true)}}>
        {t('Outras versões','Other versions','Otras versiones')} <span>{versionCount}</span>
      </button>
    </div>}
    <div className="row crumbs">
      <button onClick={() => navigate()}>{t("Tudo", "All", "Todo")}</button>
      {path.map(f => <span key={f.id}><ChevronRight size={12}/><button onClick={() => navigate(f.id)}>{f.name}</button></span>)}
      <div className="space"/>
      {current && <IconButton label={t("Renomear pasta", "Rename folder", "Cambiar nombre de carpeta")} onClick={() => { reset(); setName(current.name); setAction('rename') }}><Pencil size={15}/></IconButton>}
      {current && !sub.length && !inFolder.length && <IconButton label={t("Excluir pasta vazia", "Delete empty folder", "Eliminar carpeta vacía")} onClick={async () => {
        if (await ask(t("A pasta “", "The folder “", "Se eliminará la carpeta «")+current.name+t("” será removida.", "” will be deleted.", "»."),t("Excluir", "Delete", "Eliminar"),t("Excluir pasta vazia?", "Delete empty folder?", "¿Eliminar carpeta vacía?")) && store(folders.filter(f => f !== current))) navigate(current.parent)
      }}><Trash2 size={15}/></IconButton>}
      <IconButton label={t("Nova pasta", "New folder", "Nueva carpeta")} onClick={() => { reset(); setQuery(''); setFav(false); setAction('new') }}><FolderPlus size={17}/></IconButton>
    </div>
    {term && !!list.length && !action && !edit && <small className="engine" role="status">
      {pendingQuery ? t("Buscando…", "Searching…", "Buscando…")
        : engine === 'ready' ? t("Busca local · Tantivy", "Local search · Tantivy", "Búsqueda local · Tantivy")
        : engine === 'literal' ? t("Busca local · literal", "Local search · literal", "Búsqueda local · literal")
        : engine === 'loading' ? t("Preparando o índice local…", "Preparing local index…", "Preparando el índice local…")
        : t("Busca local básica · índice indisponível", "Basic local search · index unavailable", "Búsqueda local básica · índice no disponible")}
    </small>}
    {(action || edit) && <form className="organize" onSubmit={e => { e.preventDefault(); submit() }}>
      <label className="field">{edit ? t("Nome da conversa", "Chat name", "Nombre de la conversación") : action === 'new' ? t("Nova pasta", "New folder", "Nueva carpeta") : t("Nome da pasta", "Folder name", "Nombre de carpeta")}
        <input autoFocus required value={name} onChange={e => setName(e.target.value)}/></label>
      {edit && <button type="button" aria-pressed={!!edit.starred} onClick={()=>setEdit({...edit,starred:!edit.starred})}><Star size={16} fill={edit.starred?'currentColor':'none'}/>{t('Favoritar conversa','Star chat','Marcar como favorita')}</button>}
      {edit && <label className="field">{t("Mover para", "Move to", "Mover a")}<select value={dest} onChange={e => setDest(e.target.value)}>
        <option value="">{t("Sem pasta", "No folder", "Sin carpeta")}</option>
        {folders.map(f => <option key={f.id} value={f.id}>{folderPath(folders, f.id).map(p => p.name).join(' / ')}</option>)}
      </select></label>}
      {error && <small role="alert">{error}</small>}
      <div className="buttons">
        {edit && <button className="danger" type="button" onClick={() => {
          if (!confirm) setConfirm(true)
          else { remove(edit); reset() }
        }}>{multiple(edit.id)?(confirm?t('Confirmar exclusão desta versão','Confirm deleting this version','Confirmar eliminación de esta versión'):t('Excluir esta versão','Delete this version','Eliminar esta versión')):confirm ? t("Confirmar exclusão", "Confirm deletion", "Confirmar eliminación") : t("Excluir", "Delete", "Eliminar")}</button>}
        <button type="button" onClick={reset}>{t("Cancelar", "Cancel", "Cancelar")}</button>
        <button className="primary" disabled={!name.trim()}>{t("Salvar", "Save", "Guardar")}</button>
      </div>
    </form>}
    {!action && !edit && <div className="library-list">
      {!searching && sub.map(f => <button className="folder" key={f.id} onClick={() => navigate(f.id)}>
        <FolderIcon size={17}/><span>{f.name}</span><ChevronRight size={14}/></button>)}
      {searching ? hits.slice(0,count).map(h =>
        <button className="hit" key={h.chat.id + h.index + h.side} onClick={() => select(h.chat,h.index < 0 ? undefined : h)}>
          <small>{!heads.has(h.chat.id) && t('Versão · ','Version · ','Versión · ')}{h.index < 0 ? t("Rascunho", "Draft", "Borrador") : (h.side === 'answer' ? t("IA", "AI", "IA") : t("Você", "You", "Tú")) + ' · ' + title(h.chat) + ' · ' + (h.index + 1)}</small>{h.snippet}
        </button>) :
        chats.slice(0,count).map(c => <div className="row history-item" key={c.id}>
          <button className="go" onClick={() => select(c)}>
            {c.starred?<Star size={16} fill="currentColor"/>:base(c.id)?.branch ? <GitBranch size={16}/> : <MessageSquare size={16}/>}
            <span>{title(c)}{versions && <small>{c.branch?.kind??'Original'} · {new Date(c.updated).toLocaleTimeString(locale())}</small>}{opening(c)!==title(c) && opening(c) && <small>{opening(c)}</small>}<small>{[...folderPath(folders,c.folder).map(f => f.name), new Date(c.updated).toLocaleDateString(locale())].join(' / ')}</small></span>
          </button>
          {!!active.turns.length && !!c.turns.length && active.id !== c.id && <IconButton label={t("Comparar com ", "Compare with ", "Comparar con ") + title(c)} onClick={() => compare(c)}><Columns2 size={16}/></IconButton>}
          <IconButton label={t("Organizar ", "Organize ", "Organizar ") + title(c)} onClick={() => { reset(); setEdit(c); setName(title(c)); setDest(c.folder ?? '') }}><Ellipsis size={17}/></IconButton>
        </div>)}
      {!awaitingResults && !(searching ? hits.length : chats.length || sub.length) && <p>{fav ? t("Nenhuma mensagem favorita aqui.", "No favorite messages here.", "Aquí no hay mensajes favoritos.") : t("Nenhuma conversa encontrada.", "No chats found.", "No se encontraron conversaciones.")}</p>}
      {(searching ? hits.length : chats.length) > count && <button onClick={() => setCount(count + 40)}>{t("Mostrar mais", "Show more", "Mostrar más")}</button>}
    </div>}
  </Dialog>
}
