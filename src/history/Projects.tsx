import {TextArea} from '../ui/PanelGrip.tsx'
import {useMemo,useState} from 'react'
import {ChevronLeft,ChevronRight,FolderKanban,MessageSquare,Plus,Settings2} from 'lucide-react'
import {getModel} from '../../shared/models.ts'
import type {Settings} from '../../shared/types.ts'
import {title,type HistoryEntry} from '../chat/chat.ts'
import {Dialog} from '../ui/common.tsx'
import {list,type Extension} from '../vcs/extensions.ts'
import {locale,t} from '../ui/i18n.ts'
import {ask} from '../ui/interface.ts'
import {agentSettings,type Agent} from '../vcs/vcsHistory.ts'
import {DocumentProbe} from '../vcs/vcsProbe.tsx'
import {fold,type Folder} from './versions.ts'
import {folderIndex} from './folderIndex.ts'

export type ProjectActions={
  folders:Folder[],history:HistoryEntry[],visit:(chat:HistoryEntry)=>void,
  store:(folders:Folder[])=>boolean,start:(folder:string,settings:Settings,text:string)=>void
}
type Props=ProjectActions & {
  suffix:string,agents:Agent[],selected?:string,error:string,select:(id?:string)=>void,
  configure:(name:string,agent?:Agent)=>void,close:()=>void
}
const label=()=>t('Projetos','Projects','Proyectos')
export function Projects(p:Props) {
  const [name,rename]=useState('')
  const [query,search]=useState('')
  const [link,choose]=useState('')
  const [error,fail]=useState('')
  const current=p.folders.find(f=>f.id===p.selected && f.project)
  const term=fold(query.trim())
  function store(next:Folder[]){
    if(!p.store(next)){
      fail(t('Não foi possível salvar o projeto.','Could not save project.','No se pudo guardar el proyecto.'))
      return false
    }
    fail('')
    return true
  }
  function create(){
    if(!name.trim())return
    if(p.folders.some(f=>!f.parent && fold(f.name)===fold(name.trim()))) {
      fail(t('Já existe uma pasta com esse nome.','A folder already has this name.','Ya existe una carpeta con ese nombre.'))
      return
    }
    const id=crypto.randomUUID()
    if(store([{id,name:name.trim(),project:{vcs:link,notes:''}},...p.folders])) {
      rename('');search('');choose('');p.select(id)
    }
  }
  const alert=(error||p.error) && <p role="alert">{error||p.error}</p>
  const options=p.agents.map(a=><option key={a.id} value={a.id}>{a.name} · {getModel(a.settings.model).label}</option>)
  if(current?.project){
    const project=current.project
    const agent=p.agents.find(a=>a.id===project.vcs)
    const start=agent && !getModel(agent.settings.model).unavailable
      ? (text:string)=>p.start(current.id,agentSettings(agent),text) : undefined
    const update=(patch:Partial<typeof project>)=>store(p.folders.map(f=>f===current?{...f,project:{...project,...patch}}:f))
    return <Dialog className="workshop projects" heading={current.name} close={p.close}>
      <div className="row"><button onClick={()=>{fail('');p.select()}}><ChevronLeft size={16}/>{label()}</button>
        <div className="space"/>
        {agent && <button className="primary" disabled={!start}
          onClick={()=>start?.('')}><Plus size={16}/>{t('Novo chat no projeto','New project chat','Nuevo chat del proyecto')}</button>}
      </div>
      {alert}
      <div className="work-card project-agent">
        <label className="field">{t('VCS para novos chats','VCS for new chats','VCS para nuevos chats')}
          <select value={project.vcs} onChange={e=>update({vcs:e.target.value})}>
            <option value="">{t('Escolha ou crie um VCS','Choose or create a VCS','Elige o crea un VCS')}</option>
            {project.vcs && !agent && <option disabled value={project.vcs}>{t('VCS indisponível','VCS unavailable','VCS no disponible')}</option>}
            {options}
          </select>
        </label>
        {agent?<Resources key={agent.id} suffix={p.suffix} agent={agent} start={start}/>:<small>{t('Adicione arquivos, instruções e habilidades para começar.','Add files, instructions and skills to start.','Añade archivos, instrucciones y habilidades para empezar.')}</small>}
        <div className="row">
          <button onClick={()=>p.configure(current.name,agent)}><Settings2 size={16}/>{agent?t('Editar VCS e arquivos','Edit VCS and files','Editar VCS y archivos'):t('Criar VCS','Create VCS','Crear VCS')}</button>
          {agent && <button onClick={()=>p.configure(current.name)}>{t('Criar outro','Create another','Crear otro')}</button>}
        </div>
        {agent && <small>{t('Chats com este VCS compartilham arquivos e ações. As instruções são individuais.','Chats using this VCS share files and actions. Instructions are per chat.','Los chats con este VCS comparten archivos y acciones. Las instrucciones son individuales.')}</small>}
      </div>
      <ProjectNotes value={project.notes} save={notes=>update({notes})} start={start}/>
      <ProjectChats key={current.id} id={current.id} folders={p.folders} history={p.history} visit={p.visit}/>
      <button className="project-convert" onClick={async()=>{
        if(await ask(t('Converter em pasta comum? As notas do projeto serão removidas. Chats, VCS e documentos serão mantidos.','Convert to a regular folder? Project notes will be removed. Chats, VCS and documents will stay.','¿Convertir en carpeta normal? Se eliminarán las notas del proyecto. Se conservarán los chats, VCS y documentos.'),t('Converter','Convert','Convertir'))
          && store(p.folders.map(f=>f===current?{...f,project:undefined}:f)))p.select()
      }}>{t('Converter em pasta','Convert to folder','Convertir en carpeta')}</button>
    </Dialog>
  }
  const projects=p.folders.filter(f=>f.project)
  const matches=projects.filter(f=>{
    if(!term)return true
    const agent=p.agents.find(a=>a.id===f.project?.vcs)
    return [f.name,agent?.name,...agent?.docs.map(d=>d.name)??[]].some(s=>s && fold(s).includes(term))
  })
  return <Dialog className="workshop projects" heading={label()} close={p.close}>
    <form className="work-card" onSubmit={e=>{e.preventDefault();create()}}>
      <label className="field">{t('Nome do projeto','Project name','Nombre del proyecto')}
        <input value={name} onChange={e=>rename(e.target.value)} placeholder={t('Ex. Pesquisa de campo','E.g. Field research','Ej. Investigación de campo')}/>
      </label>
      {!!options.length && <select aria-label="VCS" value={link} onChange={e=>choose(e.target.value)}>
        <option value="">{t('Configurar VCS depois','Set up VCS later','Configurar VCS después')}</option>{options}
      </select>}
      <div className="row"><small className="space">{t('Reúna conversas, arquivos e Skills.','Keep chats, files and Skills together.','Reúne conversaciones, archivos y Skills.')}</small>
        <button className="primary" disabled={!name.trim()}><Plus size={16}/>{t('Criar projeto','Create project','Crear proyecto')}</button></div>
    </form>
    {alert}
    {projects.length>0 && <input type="search" value={query} onChange={e=>search(e.target.value)} aria-label={label()} placeholder={t('Buscar projeto, VCS ou arquivo','Find a project, VCS or file','Buscar proyecto, VCS o archivo')}/>}
    {!!term && !matches.length && <small>{t('Nenhum projeto encontrado.','No projects found.','No se encontraron proyectos.')}</small>}
    {matches.map(f=><button key={f.id} className="office-empty" onClick={()=>{fail('');p.select(f.id)}}>
      <FolderKanban/><span>{f.name}<small>{p.agents.find(a=>a.id===f.project?.vcs)?.name??t('Configurar VCS','Set up VCS','Configurar VCS')}</small></span><ChevronRight size={16}/>
    </button>)}
  </Dialog>
}

function ProjectChats({id,folders,history,visit}:Pick<ProjectActions,'folders'|'history'|'visit'> & {id:string}){
  const [limit,show]=useState(40)
  const tree=useMemo(()=>folderIndex(folders),[folders])
  const chats=useMemo(()=>tree.inside(history,id),[tree,history,id])
  return <section className="project-list">
    <h3>{t('Conversas','Chats','Conversaciones')} · {chats.length}</h3>
    {chats.slice(0,limit).map(c=><button key={c.id} onClick={()=>visit(c)}>
      <MessageSquare size={16}/><span>{title(c)}</span><small>{new Date(c.updated).toLocaleDateString(locale())}</small>
    </button>)}
    {limit<chats.length && <button onClick={()=>show(n=>n+40)}>{t('Mostrar mais','Show more','Mostrar más')}</button>}
  </section>
}

function Resources({suffix,agent,start}:{suffix:string,agent:Agent,start?:(text:string)=>void}){
  const tools=useMemo(()=>['skills','plugins'].flatMap(key=>{
    const ids=key==='skills'?agent.skills:agent.plugins
    if(!ids?.length)return []
    const library=list<Extension>('lume.'+key+'.1'+suffix)
    return ids.map(id=>library.find(x=>x.id===id)?.name??t('Item ausente','Missing item','Falta un elemento'))
  }),[suffix,agent])
  return <>
    {getModel(agent.settings.model).unavailable && <small role="alert">{t('Modelo indisponível. Escolha outro no editor.','Model unavailable. Choose another in the editor.','Modelo no disponible. Elige otro en el editor.')}</small>}
    <small>{agent.settings.pro?'Pro · ':''}{agent.docs.length} {t('arquivos','files','archivos')} · {agent.retrieve && agent.automatic?t('Consulta automática','Auto lookup','Consulta automática'):t('Consulta manual','Manual lookup','Consulta manual')}</small>
    {!!tools.length && <small>{agent.automate && agent.actionLimit!==0 && agent.roundLimit!==0?t('Ações automáticas','Automatic actions','Acciones automáticas'):t('Ações manuais','Manual actions','Acciones manuales')} · {tools.join(' · ')}</small>}
    {!!agent.docs.length && <details><summary>{t('Explorar arquivos','Explore files','Explorar archivos')}</summary>
      <small>{agent.docs.map(d=>d.name).join(' · ')}</small>
      <DocumentProbe suffix={suffix} docs={agent.docs} useExcerpt={start} excerptLabel={t('Novo chat com este trecho','New chat with excerpt','Nuevo chat con este fragmento')}/>
    </details>}
  </>
}

function ProjectNotes({value,save,start}:{value:string,save:(text:string)=>boolean,start?: (text:string)=>void}){
  const [draft,edit]=useState<string>()
  const text=draft??value
  return <details><summary>{t('Notas do projeto','Project notes','Notas del proyecto')}</summary>
    <small>{t('Só entram no chat quando você as leva para o rascunho.','Notes only enter a chat when you add them to the draft.','Las notas solo entran en el chat cuando las añades al borrador.')}</small>
    <TextArea slot="Projects1" rows={4} value={text} aria-label={t('Notas','Notes','Notas')} onChange={e=>edit(e.target.value)}/>
    <div className="row">
      <button disabled={text===value} onClick={()=>{if(save(text))edit(undefined)}}>{t('Salvar notas','Save notes','Guardar notas')}</button>
      {start && <button disabled={!text.trim()||text!==value} onClick={()=>start(text)}>{t('Novo chat com as notas','New chat with notes','Nuevo chat con notas')}</button>}
    </div>
  </details>
}
