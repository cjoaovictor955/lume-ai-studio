import {ask} from './interface.ts'
import { useDeferredValue, useMemo, useState } from 'react'
import { ChevronRight, Columns2, Ellipsis, Folder as FolderIcon, FolderPlus, GitBranch, MessageSquare, Pencil, Search, Star, Trash2 } from 'lucide-react'
import { Dialog, IconButton } from './common.tsx'
import { title, type Conversation, type HistoryEntry } from './chat.ts'
import { useSearch } from './useSearch.ts'
import { fold, folderPath, lineage, type Folder, type Location } from './versions.ts'

interface Navigation {
  select: (chat: HistoryEntry, target?: Location) => void
  compare: (chat: HistoryEntry) => void
  active: Conversation
  list: HistoryEntry[]
  close: () => void
}

export function Tree({ active, list, select, compare, close, branch }: Navigation & { branch: () => void }) {
  const rows = lineage(active, list)
  return <Dialog heading="Ramificações" close={close} className="tree">
    <p>Escolha uma versão para continuar ou abra duas lado a lado. Cada caminho tem seu próprio contexto.</p>
    <div className="nodes">
      {rows.map(({chat,level,rails},index) => <div key={chat.id} className="node row" style={{marginLeft: rails.length * 18}}>
        {rails.map((more,i) => <i key={i} aria-hidden="true" style={{left: (i - rails.length) * 18}}
          className={'tree-rail' + (more ? ' more' : '') + (i === rails.length - 1 ? ' elbow' : '')}/>)}
        {rows[index+1]?.level > level && <i className="stem" aria-hidden="true"/>}
        <button className="go" aria-current={active.id === chat.id} onClick={() => active.id === chat.id ? close() : select(chat)}>
          <span>{title(chat)}<small>{chat.branch ? chat.branch.kind + ' · mensagem ' + (chat.branch.at + 1) : 'Original'}
            {active.id === chat.id ? ' · atual' : ''} · {chat.turns.length} {chat.turns.length === 1 ? 'interação' : 'interações'}</small></span>
        </button>
        {chat.id !== active.id && <IconButton label={'Comparar com ' + title(chat)} onClick={() => compare(chat)}><Columns2 size={17}/></IconButton>}
      </div>)}
    </div>
    <div className="buttons"><button className="primary" disabled={!active.turns.length} onClick={branch}><GitBranch size={16}/>Ramificar daqui</button></div>
  </Dialog>
}

export function Library({ initialFavorites, active, list, select, compare, close, remove, update, folders, changeFolders }: Navigation & {
  initialFavorites: boolean, remove: (chat: HistoryEntry) => void, update: (chat: HistoryEntry) => void
  folders: Folder[], changeFolders: (folders: Folder[]) => boolean
}) {
  const [query, setQuery] = useState('')
  const [fav, setFav] = useState(initialFavorites)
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
  const scope = useMemo(() => {
    if (!folder) return list
    const ids = new Set(folders.filter(f => folderPath(folders, f.id).some(p => p.id === folder)).map(f => f.id))
    return list.filter(c => c.folder && ids.has(c.folder))
  }, [list, folders, folder])
  const { hits,engine,pendingQuery,indexable } = useSearch(list,scope,term,fav,count + 1)
  const chats = folder ? scope.filter(c => c.folder === folder) : list
  const reset = () => { setAction(undefined); setEdit(undefined); setConfirm(false); setName(''); setError('') }
  function navigate(id?: string) {
    reset(); enter(id); setCount(40); setQuery(''); setFav(false)
  }
  function store(next: Folder[]) {
    if (changeFolders(next)) { reset(); return true }
    setError('Não foi possível salvar as pastas neste navegador.')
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
      setError('Já existe uma pasta com esse nome aqui.')
      return
    }
    if (action === 'rename') store(folders.map(f => f.id === folder ? { ...f, name: value } : f))
    else store([...folders, {id: crypto.randomUUID(), parent, name: value}])
  }
  return <Dialog heading="Histórico" close={close} className="library">
    <div className="row library-search">
      <label className="searchbox"><Search size={17}/><input type="search" data-focus aria-label="Buscar" placeholder="Buscar em todas as mensagens"
        value={query} onChange={e => { setQuery(e.target.value); setCount(40); reset() }}/></label>
      <IconButton label="Favoritos" aria-pressed={fav} onClick={() => { reset(); setFav(!fav); setCount(40) }}>
        <Star size={18} fill={fav ? 'currentColor' : 'none'}/></IconButton>
    </div>
    <div className="row crumbs">
      <button onClick={() => navigate()}>Tudo</button>
      {path.map(f => <span key={f.id}><ChevronRight size={12}/><button onClick={() => navigate(f.id)}>{f.name}</button></span>)}
      <div className="space"/>
      {current && <IconButton label="Renomear pasta" onClick={() => { reset(); setName(current.name); setAction('rename') }}><Pencil size={15}/></IconButton>}
      {current && !sub.length && !chats.length && <IconButton label="Excluir pasta vazia" onClick={async () => {
        if (await ask('A pasta “'+current.name+'” será removida.','Excluir','Excluir pasta vazia?') && store(folders.filter(f => f !== current))) navigate(current.parent)
      }}><Trash2 size={15}/></IconButton>}
      <IconButton label="Nova pasta" onClick={() => { reset(); setQuery(''); setFav(false); setAction('new') }}><FolderPlus size={17}/></IconButton>
    </div>
    {term && !!list.length && !action && !edit && <small className="engine" role="status">
      {pendingQuery ? 'Buscando…' : engine === 'ready' ? (indexable ? 'Busca local · Tantivy' : 'Busca local · literal') : engine === 'loading' ? 'Preparando o índice local…' : 'Busca local básica · índice indisponível'}
    </small>}
    {(action || edit) && <form className="organize" onSubmit={e => { e.preventDefault(); submit() }}>
      <label className="field">{edit ? 'Nome da conversa' : action === 'new' ? 'Nova pasta' : 'Nome da pasta'}
        <input autoFocus required value={name} onChange={e => setName(e.target.value)}/></label>
      {edit && <label className="field">Mover para<select value={dest} onChange={e => setDest(e.target.value)}>
        <option value="">Sem pasta</option>
        {folders.map(f => <option key={f.id} value={f.id}>{folderPath(folders, f.id).map(p => p.name).join(' / ')}</option>)}
      </select></label>}
      {error && <small role="alert">{error}</small>}
      <div className="buttons">
        {edit && <button className="danger" type="button" onClick={() => {
          if (!confirm) setConfirm(true)
          else { remove(edit); reset() }
        }}>{confirm ? 'Confirmar exclusão' : 'Excluir'}</button>}
        <button type="button" onClick={reset}>Cancelar</button>
        <button className="primary" disabled={!name.trim()}>Salvar</button>
      </div>
    </form>}
    {!action && !edit && <div className="library-list">
      {!searching && sub.map(f => <button className="folder" key={f.id} onClick={() => navigate(f.id)}>
        <FolderIcon size={17}/><span>{f.name}</span><ChevronRight size={14}/></button>)}
      {searching ? hits.slice(0,count).map(h =>
        <button className="hit" key={h.chat.id + h.index + h.side} onClick={() => select(h.chat,h.index < 0 ? undefined : h)}>
          <small>{h.index < 0 ? 'Rascunho' : (h.side === 'answer' ? 'IA' : 'Você') + ' · ' + title(h.chat) + ' · ' + (h.index + 1)}</small>{h.snippet}
        </button>) :
        chats.slice(0,count).map(c => <div className="row history-item" key={c.id}>
          <button className="go" onClick={() => select(c)}>
            {c.branch ? <GitBranch size={16}/> : <MessageSquare size={16}/>}
            <span>{title(c)}<small>{[...folderPath(folders,c.folder).map(f => f.name), new Date(c.updated).toLocaleDateString('pt-BR')].join(' / ')}</small></span>
          </button>
          {!!active.turns.length && !!c.turns.length && active.id !== c.id && <IconButton label={'Comparar com ' + title(c)} onClick={() => compare(c)}><Columns2 size={16}/></IconButton>}
          <IconButton label={'Organizar ' + title(c)} onClick={() => { reset(); setEdit(c); setName(title(c)); setDest(c.folder ?? '') }}><Ellipsis size={17}/></IconButton>
        </div>)}
      {!pendingQuery && !(searching ? hits.length : chats.length || sub.length) && <p>{fav ? 'Nenhuma mensagem favorita aqui.' : 'Nenhuma conversa encontrada.'}</p>}
      {(searching ? hits.length : chats.length) > count && <button onClick={() => setCount(count + 40)}>Mostrar mais</button>}
    </div>}
  </Dialog>
}
