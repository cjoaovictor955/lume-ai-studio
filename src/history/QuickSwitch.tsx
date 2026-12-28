import {useId,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {GitBranch,Star,Pencil,Check} from 'lucide-react'
import {Dialog} from '../ui/common.tsx'
import {t} from '../ui/i18n.ts'
import {foldChat} from './foldChat.ts'
import {showsDraft,type Recent} from './workspace.ts'
import {switchTitle} from './switcher.ts'
import './quick-switch.css'

export function QuickSwitch({rows,metadata,active,select,close,search}:{
  rows:readonly Recent[],metadata:(id:string)=>Recent|undefined,active:string,
  select:(row:Recent)=>void,close:()=>void,search:()=>void
}){
  const [query,type]=useState('')
  const [selected,highlight]=useState<string>()
  const [count,limit]=useState(60)
  const list=useRef<HTMLDivElement>(null)
  const id=useId()
  const choices=useMemo(()=>rows.map(row=>{
    const title=switchTitle(row,metadata(row.id))||t('Nova conversa','New chat','Nueva conversación')
    return {row,title,text:foldChat(title)}
  }),[rows,metadata])
  const matches=useMemo(()=>{
    const terms=foldChat(query).trim().split(/\s+/)
    return query.trim()?choices.filter(c=>terms.every(term=>c.text.includes(term))):choices
  },[choices,query])
  const index=Math.max(0,matches.findIndex(c=>c.row.id===selected))
  useLayoutEffect(()=>{
    list.current?.children[index]?.scrollIntoView({block:'nearest'})
  },[index,query])
  function move(n:number){
    if(!matches.length)return
    // Going up from the first result must not mount the entire history.
    const next=n<0?Math.min(count,matches.length)-1:n%matches.length
    highlight(matches[next].row.id)
    if(next>=count)limit(n=>n+60)
  }
  return <Dialog className="quick-switch" heading={t('Alternar conversa','Switch chat','Cambiar de chat')} close={close}>
    <input role="combobox" aria-expanded="true" aria-controls={id} aria-autocomplete="list"
      aria-activedescendant={matches.length?id+'-'+index:undefined}
      aria-label={t('Buscar título','Find title','Buscar título')} data-focus
      placeholder={t('Buscar título…','Find title…','Buscar título…')} value={query}
      onChange={e=>{type(e.target.value);limit(60);highlight(undefined)}}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing)return
        if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();move(index+(e.key==='ArrowUp'?-1:1))}
        if(e.key==='Enter'&&matches[index]&&!e.repeat){e.preventDefault();select(matches[index].row)}
      }}/>
    <div className="quick-results" role="listbox" id={id} ref={list}>
      {matches.slice(0,count).map(({row,title},i)=>
        <button type="button" key={row.id} tabIndex={-1} role="option" id={id+'-'+i} aria-selected={index===i}
          aria-current={row.id===active?'page':undefined} onClick={()=>select(row)}>
          {row.starred&&<Star size={14}/>}
          {row.branch&&<GitBranch size={14}/>}
          <span>{title}</span>
          {showsDraft(row)&&<Pencil size={14}/>}
          {row.id===active&&<Check size={15}/>}
        </button>)}
    </div>
    {!matches.length&&<p role="status">{t('Nenhum título encontrado.','No titles found.','No se encontraron títulos.')}</p>}
    {matches.length>count&&<button onClick={()=>limit(n=>n+60)}>{t('Mostrar mais','Show more','Mostrar más')}</button>}
    <button className="plain" onClick={search}>{t('Buscar no conteúdo','Search message text','Buscar en el contenido')}</button>
  </Dialog>
}
