import {useId,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {GitBranch,Star,Pencil,Check,ChevronLeft,ChevronRight} from 'lucide-react'
import {Dialog} from '../ui/common.tsx'
import {t} from '../ui/i18n.ts'
import {foldChat} from './foldChat.ts'
import {showsDraft,type Recent} from './workspace.ts'
import {switchTitle} from './switcher.ts'
import './quick-switch.css'

const pageSize=60
const filters={
  all:()=>t('Recentes','Recent','Recientes'),
  starred:()=>t('Favoritos','Starred','Favoritos'),
  branch:()=>t('Ramificações','Branches','Ramas')
}

export function QuickSwitch({rows,metadata,active,select,close,search}:{
  rows:readonly Recent[],metadata:(id:string)=>Recent|undefined,active:string,
  select:(row:Recent)=>void,close:()=>void,search:()=>void
}){
  const [query,type]=useState('')
  const [selected,highlight]=useState<string|undefined>(active)
  const [filter,setFilter]=useState<keyof typeof filters>('all')
  const input=useRef<HTMLInputElement>(null)
  const list=useRef<HTMLDivElement>(null)
  const id=useId()
  const choices=useMemo(()=>rows.map(row=>{
    const title=switchTitle(row,metadata(row.id))||t('Nova conversa','New chat','Nueva conversación')
    return {row,title,text:foldChat(title)}
  }),[rows,metadata])
  const matches=useMemo(()=>{
    const terms=foldChat(query).trim().split(/\s+/)
    return filter==='all'&&!query.trim()?choices:choices.filter(c=>
      (filter==='all'||c.row[filter])&&terms.every(term=>c.text.includes(term)))
  },[choices,query,filter])
  const index=Math.max(0,matches.findIndex(c=>c.row.id===selected))
  // Keep even a jump to the oldest chat bounded to one page of elements.
  const start=Math.floor(index/pageSize)*pageSize
  const end=Math.min(start+pageSize,matches.length)
  useLayoutEffect(()=>{
    list.current?.children[index-start]?.scrollIntoView({block:'nearest'})
  },[index,start,query,filter])
  useLayoutEffect(()=>{
    // The global shortcut is disabled inside dialogs. Keep it local to this one.
    const dialog=input.current?.closest('dialog')
    function shortcut(e:KeyboardEvent){
      if(e.defaultPrevented||e.isComposing||e.shiftKey||e.altKey||!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='k')return
      e.preventDefault()
      if(!e.repeat)search()
    }
    dialog?.addEventListener('keydown',shortcut)
    return ()=>dialog?.removeEventListener('keydown',shortcut)
  },[search])
  function move(n:number){
    if(!matches.length)return
    const next=Math.max(0,Math.min(n,matches.length-1))
    highlight(matches[next].row.id)
  }
  return <Dialog className="quick-switch" heading={t('Alternar conversa','Switch chat','Cambiar de chat')} close={close}>
    <input ref={input} role="combobox" aria-expanded="true" aria-controls={id} aria-autocomplete="list"
      aria-activedescendant={matches.length?id+'-'+index:undefined}
      aria-label={t('Buscar título','Find title','Buscar título')} data-focus
      placeholder={t('Buscar título…','Find title…','Buscar título…')} value={query}
      onChange={e=>{type(e.target.value);highlight(undefined)}}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing)return
        if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();move(index+(e.key==='ArrowUp'?-1:1))}
        if(e.key==='PageUp'||e.key==='PageDown'){e.preventDefault();move(index+(e.key==='PageUp'?-pageSize:pageSize))}
        // Preserve native caret movement and selection while editing a query.
        if(!query&&(e.key==='Home'||e.key==='End')){e.preventDefault();move(e.key==='Home'?0:matches.length-1)}
        if(e.key==='Enter'&&matches[index]&&!e.repeat){e.preventDefault();select(matches[index].row)}
      }}/>
    <div className="history-filter" role="group" aria-label={t('Filtrar conversas','Filter chats','Filtrar chats')}>
      {(['all','starred','branch'] as const).map(key=>
        <button key={key} aria-pressed={filter===key} onClick={e=>{
          setFilter(key);highlight(undefined)
          if(e.detail===0)input.current?.focus()
        }}>{filters[key]()}</button>)}
    </div>
    <div className="quick-results" role="listbox" aria-label={filters[filter]()} id={id} ref={list}>
      {matches.slice(start,end).map(({row,title},i)=>
        <button type="button" key={row.id} tabIndex={-1} role="option" id={id+'-'+(start+i)} aria-selected={index===start+i}
          aria-setsize={matches.length} aria-posinset={start+i+1}
          aria-current={row.id===active?'page':undefined} onClick={()=>select(row)}>
          {row.starred&&<Star size={14}/>}
          {row.branch&&<GitBranch size={14}/>}
          <span>{title}</span>
          {showsDraft(row)&&<Pencil size={14}/>}
          {row.id===active&&<Check size={15}/>}
        </button>)}
    </div>
    {!matches.length&&<p role="status">{t('Nenhum título encontrado.','No titles found.','No se encontraron títulos.')}</p>}
    {!!matches.length&&<div className="quick-pages">
      {matches.length>pageSize&&<button disabled={!start} aria-label={t('Página anterior','Previous page','Página anterior')}
        onClick={()=>move(start-pageSize)}><ChevronLeft size={18}/></button>}
      <output>{matches.length>pageSize?(start+1)+'–'+end+' / ':t('Resultados · ','Results · ','Resultados · ')}{matches.length}</output>
      {matches.length>pageSize&&<button disabled={end===matches.length} aria-label={t('Próxima página','Next page','Página siguiente')}
        onClick={()=>move(end)}><ChevronRight size={18}/></button>}
    </div>}
    <button className="plain" aria-keyshortcuts="Control+K Meta+K" onClick={search}>{t('Buscar no conteúdo','Search message text','Buscar en el contenido')}</button>
  </Dialog>
}
