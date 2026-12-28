import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {Blocks,FolderKanban,FolderPlus,KeyRound,Plus,X} from 'lucide-react'
import {type Settings} from '../../shared/types.ts'
import type {Keys} from '../chat/chat.ts'
import type {Folder} from '../history/versions.ts'
import type {Overrides} from '../usage/pricing.ts'
import {t} from '../ui/i18n.ts'
import {Dialog} from '../ui/common.tsx'
import {ask} from '../ui/interface.ts'
import {list} from '../vcs/extensions.ts'
import type {Agent} from '../vcs/vcsHistory.ts'
import {member,type Mode} from './team.ts'
import {DeskCloud,type DeskDrive} from './DeskCloud.tsx'
import {activateDesk,DeskWriter,readDesk,type Desk} from './desks.ts'
import {Workspace} from './Workspace.tsx'
import './space.css'
import './workspace.css'

type Props={
  resizeToggle:React.ReactNode,
  mode:Mode,onMode:(mode:Mode|'chat')=>void,suffix:string,defaults:Settings,folders:Folder[],
  drive:DeskDrive,store:(folders:Folder[])=>boolean,access:Keys,rates:Overrides,keys:()=>void,
  workshop:()=>void,projects:()=>void,continueChat:(text:string,folder?:string)=>void
}
type Loaded={key:string,data:Desk,writer:DeskWriter}

function create(defaults:Settings,project:Folder|undefined,suffix:string):Desk{
  const vcs=list<Agent>('lume.vcs.1'+suffix).find(v=>v.id===project?.project?.vcs)
  const first=member(vcs?.name??t('Agente principal','Lead agent','Agente principal'),defaults,vcs)
  if(project?.project?.vcs&&!vcs)first.vcs=project.project.vcs
  return {task:'',tasks:[],notes:false,history:[],team:{members:[first],parallel:2,strategy:0,rounds:1,cap:8}}
}

function remembered(key:string,folders:Folder[]){
  try{
    const value=localStorage.getItem(key)
    return folders.find(f=>f.project&&f.id===value)?.id??''
  }catch{return ''}
}

export default function StudioSpace(props:Props){
  const {mode,folders,store,suffix,onMode,defaults}=props
  const pref='lume.last-project.'+mode+suffix
  const [id,setId]=useState(()=>remembered(pref,folders))
  const projects=folders.filter(f=>f.project)
  const project=projects.find(f=>f.id===id)
  const key=JSON.stringify([suffix,mode,id])
  const [loaded,set]=useState<Loaded>()
  const [error,fail]=useState('')
  const [saveError,unsaved]=useState('')
  const [running,lock]=useState(false)
  const [native,markNative]=useState(false)
  const busy=running||native
  const [temporary,protect]=useState<boolean|'source'>(false)
  const guard=useRef(true)
  const [adding,add]=useState(false)
  const [name,rename]=useState('')
  const [problem,warn]=useState('')
  const [refresh,reload]=useState(0)
  const [revision,sync]=useState(0)
  const latest=useRef({project,defaults})
  latest.current={project,defaults}
  useEffect(()=>{
    let active=true
    set(undefined);fail('');unsaved('')
    void readDesk(key).then(record=>{
      if(!active)return
      const data=record?.data??create(latest.current.defaults,latest.current.project,suffix)
      set({key,data,writer:new DeskWriter(key,record?.revision,record?.data.history)})
    }).catch(e=>{if(active)fail(String(e))})
    return ()=>{active=false}
  },[key,suffix,refresh])
  useEffect(()=>{
    const update=()=>sync(i=>i+1)
    window.addEventListener('lume-profile',update)
    window.addEventListener('storage',update)
    window.addEventListener('lume-synced',update)
    return ()=>{window.removeEventListener('lume-profile',update);window.removeEventListener('storage',update);window.removeEventListener('lume-synced',update)}
  },[])
  const agents=useMemo(()=>list<Agent>('lume.vcs.1'+suffix),[revision,suffix])
  const ready=loaded?.key===key?loaded:undefined
  useLayoutEffect(()=>{
    guard.current=busy||!!temporary||!!saveError||adding
    return activateDesk(key,()=>guard.current||!!ready?.writer.busy)
  },[key,ready?.writer,busy,temporary,saveError,adding])
  useEffect(()=>{
    function imported(event:Event){
      if((event as CustomEvent<string>).detail!==key||guard.current||ready?.writer.busy)return
      reload(n=>n+1)
    }
    window.addEventListener('lume-desk-import',imported)
    return ()=>window.removeEventListener('lume-desk-import',imported)
  },[key,ready?.writer])
  const change=(data:Desk)=>{
    if(!ready)return
    set({...ready,data})
    void ready.writer.save(data).then(()=>unsaved(''),e=>unsaved(String(e)))
  }
  async function leave(go:()=>void){
    if(busy)return
    if(temporary==='source'&&!await ask(t('Há fontes temporárias no Work. Sair sem salvar essas fontes?',
      'There are temporary Work sources. Leave without saving them?',
      'Hay fuentes temporales en Work. ¿Salir sin guardarlas?')))return
    try{await ready?.writer.flush()}catch(e){
      unsaved(String(e))
      if(!await ask(t('Há alterações não salvas. Sair e perdê-las?','Unsaved changes. Leave and lose them?','Hay cambios sin guardar. ¿Salir y perderlos?')))return
    }
    go()
  }
  function select(next:string){
    try{localStorage.setItem(pref,next)}catch{ /* Only a navigation hint. */ }
    setId(next)
  }
  const newTitle=t('Novo projeto','New project','Nuevo proyecto')
  const back=()=>void leave(()=>onMode('chat'))
  return <div className="desk-shell" data-mode={mode} role="region" aria-label={'Lume '+mode}>
    <div className="desk-bar">
      <button className="desk-brand" disabled={busy} onClick={back}><img src="./lume.svg" width={24} height={24} alt=""/>Lume</button>
      <nav className="lume-modes" aria-label={t('Modo','Mode','Modo')}>
        {(['chat','work','code'] as const).map(m=><button key={m} aria-pressed={mode===m} disabled={busy}
          onClick={()=>m!==mode&&void leave(()=>onMode(m))}>{m[0].toUpperCase()+m.slice(1)}</button>)}
      </nav>
      <div className="desk-projects">
        <select aria-label={t('Projeto ativo','Active project','Proyecto activo')} disabled={busy} value={id}
          onChange={e=>{const next=e.target.value;void leave(()=>select(next))}}>
          <option value="">{t('Sem projeto','No project','Sin proyecto')}</option>
          {id&&!project&&<option disabled value={id}>{t('Projeto indisponível','Missing project','Proyecto no disponible')}</option>}
          {projects.map(f=><option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
        <button onClick={()=>{rename('');warn('');add(true)}} disabled={busy} aria-label={newTitle} data-hint={newTitle}><FolderPlus size={18}/></button>
        <button onClick={()=>void leave(props.projects)} disabled={busy} aria-label={t('Projetos','Projects','Proyectos')} data-hint={t('Projetos','Projects','Proyectos')}><FolderKanban size={18}/></button>
      </div>
      <div className="desk-actions">
        {props.resizeToggle}
        <DeskCloud key={key} drive={props.drive} id={key} writer={ready?.writer} busy={busy} reload={()=>reload(n=>n+1)}/>
        <button disabled={busy} aria-label={t('Oficina VCS','VCS Workshop','Taller VCS')} onClick={()=>void leave(props.workshop)}><Blocks size={17}/>VCS</button>
        <button disabled={busy} aria-label={t('Chaves de API','API keys','Claves de API')} data-hint={t('Chaves de API','API keys','Claves de API')} onClick={()=>void leave(props.keys)}><KeyRound size={17}/></button>
      </div>
    </div>
    {(error||saveError)&&<div className="desk-line" role="alert">{error||saveError}
      {error&&<button onClick={()=>reload(refresh+1)}>{t('Tentar novamente','Try again','Reintentar')}</button>}</div>}
    {ready&&<Workspace key={key} {...props} workshop={()=>void leave(props.workshop)} keys={()=>void leave(props.keys)} project={project} agents={agents} change={change} data={ready.data} busy={running} lock={lock} protect={protect} markNative={markNative}
      send={text=>void leave(()=>props.continueChat(text,project?.id))}/>}
    {adding&&<Dialog heading={newTitle} close={()=>add(false)}>
      <form onSubmit={e=>{
        e.preventDefault()
        if(!name.trim())return
        const folder={id:crypto.randomUUID(),name:name.trim(),project:{notes:'',vcs:''}}
        void leave(()=>{
          if(!store([...folders,folder])){warn(t('Não foi possível gravar o projeto.','Could not save project.','No se pudo guardar el proyecto.'));return}
          add(false);select(folder.id)
        })
      }}>
        <label className="field">{t('Nome','Name','Nombre')}<input data-focus value={name} onChange={e=>rename(e.target.value)} maxLength={100} required/></label>
        {problem&&<p role="alert">{problem}</p>}
        <div className="buttons"><button type="button" onClick={()=>add(false)}><X size={16}/>{t('Cancelar','Cancel','Cancelar')}</button>
          <button className="primary" disabled={!name.trim()}><Plus size={16}/>{t('Criar','Create','Crear')}</button></div>
      </form>
    </Dialog>}
  </div>
}
