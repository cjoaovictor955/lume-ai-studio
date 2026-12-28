import {TextArea} from '../ui/PanelGrip.tsx'
import {useId,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {BriefcaseBusiness,CodeXml,Grip,ArrowUpRight,AudioLines,Blocks,FolderKanban,Download,FilePenLine,FlaskConical,GitBranch,ImagePlus,KeyRound,ListTree,Palette,ReceiptText,Search,Server,Settings2,TextQuote,type LucideIcon} from 'lucide-react'
import {Dialog} from './common.tsx'
import {readPrompts} from '../chat/drafts.ts'
import {templateLabel} from '../chat/fields.ts'
import {t,locale} from './i18n.ts'
import {fold} from '../history/versions.ts'

type Destination='work'|'code'|'handles'|'voice'|'write'|'prompts'|'history'|'projects'|'workshop'|'image'|'studio'|'system'|'lab'|'costs'|'personal'|'settings'|'keys'|'download'|'outline'|'tree'|'export'
type Item={title:string,icon:LucideIcon,aliases?:string,key?:string} & ({panel:Destination}|{template:string})

function actions(hasTurns:boolean,native:boolean,handles:boolean):Item[]{
  const rows:Item[]=[
    {panel:'write',title:t('Ampliar mensagem','Expand message','Ampliar mensaje'),icon:FilePenLine,aliases:'editor rascunho draft borrador'},
    {panel:'prompts',title:'Prompts',key:'Ctrl /',icon:TextQuote},
    {panel:'history',title:t('Buscar conversas','Search chats','Buscar chats'),aliases:'histórico history historial',key:'Ctrl K',icon:Search},
    {panel:'projects',title:t('Projetos','Projects','Proyectos'),icon:FolderKanban,aliases:'pastas documentos workspace work vcs skills'},
    {panel:'workshop',title:t('VCS e extensões','VCS & extensions','VCS y extensiones'),icon:Blocks,aliases:'oficina workshop taller mcp skills plugins documentos documents'},
    {panel:'voice',title:t('Áudio e voz','Audio & voice','Audio y voz'),icon:AudioLines,aliases:'realtime gpt live microfone fala audio transcrever voz speech'},
    {panel:'image',title:t('Criar imagem','Create image','Crear imagen'),icon:ImagePlus},
    {panel:'system',title:t('Prompt do sistema','System prompt','Prompt del sistema'),icon:TextQuote},
    {panel:'costs',title:t('Custo e saldo','Cost & balance','Costo y saldo'),aliases:'USD créditos credits tarifas rates',icon:ReceiptText},
  ]
  if(hasTurns)rows.push(
    {panel:'outline',title:t('Nesta conversa','In this chat','En este chat'),aliases:'índice outline',icon:ListTree},
    {panel:'tree',title:t('Ramificações','Branches','Ramificaciones'),aliases:'versões versions versiones',icon:GitBranch},
    {panel:'export',title:t('Exportar conversa','Export chat','Exportar chat'),icon:Download})
  rows.push(
    {panel:'lab',title:t('Modo Teste','Test Mode','Modo de prueba'),icon:FlaskConical,aliases:'lab'},
    {panel:'studio',title:t('Modelos locais','Local models','Modelos locales'),icon:Server},
    {panel:'keys',title:t('Chaves de API','API keys','Claves de API'),icon:KeyRound},
    {panel:'personal',title:t('Personalizar','Customize','Personalizar'),aliases:'cores tema theme colors colores',icon:Palette},
    {panel:'settings',title:t('Configurações','Settings','Configuración'),icon:Settings2,aliases:'idioma language ajustes'})
  rows.push(
    {panel:'work',title:t('Work · Planejar entregas','Work · Plan deliverables','Work · Planificar entregas'),icon:BriefcaseBusiness},
    {panel:'code',title:t('Code · Programar','Code · Develop','Code · Programar'),icon:CodeXml},
    {panel:'handles',title:handles?t('Ocultar alças de redimensionamento','Hide resize handles','Ocultar tiradores de tamaño'):
      t('Mostrar alças de redimensionamento','Show resize handles','Mostrar tiradores de tamaño'),icon:Grip,aliases:'tamanho arrastar resize'})
  if(!native)rows.push({panel:'download',title:t('Baixar Lume','Download Lume','Descargar Lume'),icon:Download,aliases:'Android Windows APK'})
  return rows
}

export function findActions(rows:Item[],text:string){
  const query=fold(text.trim())
  if(!query)return rows
  const words=query.split(/\s+/)
  const ranked=rows.map(item=>{
    const title=fold(item.title)
    const keywords=title+' '+fold(item.aliases??'')
    return {item,rank:title===query?0:title.startsWith(query)?1:words.every(word=>keywords.includes(word))?2:3}
  })
  return ranked.filter(row=>row.rank<3).sort((a,b)=>a.rank-b.rank).map(row=>row.item)
}

export function Commands({suffix,hasTurns,native,handles,open,insert,close,starters}:{
  starters?:string[]
  suffix:string,hasTurns:boolean,native:boolean,handles:boolean,open:(panel:Destination)=>void,insert:(text:string)=>void,close:()=>void
}){
  const [query,search]=useState('')
  const [index,select]=useState(0)
  const id=useId()
  const list=useRef<HTMLDivElement>(null)
  const language=locale()
  const rows=useMemo(()=>{
    const options=actions(hasTurns,native,handles)
    for(const template of starters??[])options.push({template,icon:Blocks,aliases:'vcs prompts',title:templateLabel(template,t('rascunho','draft','borrador'))})
    try{
      const saved=readPrompts(localStorage.getItem('lume.prompts.1'+suffix))
      for(const p of saved)options.push({title:p.title,template:p.text,aliases:'prompts',icon:TextQuote})
    }catch{ /* Prompt management reports unreadable storage. Navigation still works. */ }
    return options
  },[suffix,hasTurns,native,handles,language,starters])
  const matches=useMemo(()=>findActions(rows,query).slice(0,60),[rows,query])
  const current=matches[index]
  function run(item:Item){
    if('template' in item)insert(item.template)
    else open(item.panel)
  }
  useLayoutEffect(()=>{list.current?.children[index]?.scrollIntoView({block:'nearest'})},[index,query])
  const title=t('Comandos','Commands','Comandos')
  const hint=t('Buscar ações ou prompts salvos','Find actions or saved prompts','Buscar acciones o prompts guardados')
  return <Dialog heading={title} className="command-box" close={close}>
    <label className="command-field"><Search size={18} aria-hidden/>
      <input data-focus role="combobox" aria-autocomplete="list" aria-expanded="true" aria-controls={id}
        aria-activedescendant={current?id+'-'+index:undefined} aria-label={hint} placeholder={hint}
        autoComplete="off" value={query} onChange={e=>{search(e.target.value);select(0)}}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing || !matches.length)return
          if(e.key==='ArrowDown'||e.key==='ArrowUp'){
            e.preventDefault()
            select(i=>(i+matches.length+(e.key==='ArrowUp'?-1:1))%matches.length)
          }else if(e.key==='Enter' && current && !e.repeat){e.preventDefault();run(current)}
        }}/>
    </label>
    <div className="command-options" ref={list} id={id} role="listbox" aria-label={title}>
      {matches.map((row,i)=><button key={i} id={id+'-'+i} type="button" role="option" tabIndex={-1}
        aria-selected={i===index} onMouseDown={e=>e.preventDefault()} onClick={()=>run(row)}>
        <row.icon size={17} aria-hidden/><span>{row.title}</span>
        {'template' in row?<small>Prompt</small>:row.key?<kbd>{row.key}</kbd>:<ArrowUpRight size={14} aria-hidden/>}
      </button>)}
    </div>
    {!matches.length && <p role="status">{t('Nenhuma ação encontrada.','No actions found.','No se encontraron acciones.')}</p>}
  </Dialog>
}

export function WritingRoom({value,change,close}:{value:string,change:(value:string)=>void,close:()=>void}){
  const label=t('Mensagem','Message','Mensaje')
  return <Dialog heading={t('Editar rascunho','Edit draft','Editar borrador')} className="writing-room" close={close}>
    <TextArea slot="Commands1" data-focus value={value} aria-label={label} placeholder={label+'…'} onChange={e=>change(e.target.value)}/>
    <div className="buttons">
      <small>{t('Enter quebra a linha','Enter adds a line','Intro añade una línea')}</small>
      <button className="primary" onClick={close}>{t('Voltar ao chat','Back to chat','Volver al chat')}</button>
    </div>
  </Dialog>
}
