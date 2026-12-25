import {t,locale} from '../ui/i18n.ts'
import {ask} from '../ui/interface.ts'
import {useEffect,useState,useMemo,useRef} from 'react'
import {Documents,PickFiles} from './Documents.tsx'
import {permission,permissionKey,readOnly,actionBounds} from './automation.ts'
import {Blocks,FolderOpen,BookOpen,Plug,Network,PanelsTopLeft,Plus,Copy,Pencil,Trash2,ChevronRight,FileText,Maximize2,Minimize2,SquarePen,Undo2} from 'lucide-react'
import {getModel, outputLimit, sampling, withModel, engines} from '../../shared/models.ts'
import type {Message,Settings} from '../../shared/types.ts'
import {Preflight} from './Preflight.tsx'
import {Dialog,IconButton,Switch} from '../ui/common.tsx'
import {EffortSlider,ModelList,ProMode} from '../ui/Panels.tsx'
import {profiles} from '../models/connections.ts'
import {estimate,number,readFile,restoreSettings,storedSettings,type Keys,type Conversation} from '../chat/chat.ts'
import {artifacts,connectMcp,documentFile,list,replace,tool,type Extension,type Doc} from './extensions.ts'
import {DocumentProbe} from './vcsProbe.tsx'
import {excerpts} from './vcsSearch.ts'
import {outputReserve} from '../chat/context.ts'
import {joinDraft,useTemplate} from '../chat/drafts.ts'
import {fold} from '../history/versions.ts'
import {Difference,Guide,Preview} from './VcsTools.tsx'
import {FieldHelp} from '../chat/PromptFields.tsx'
import {regularSettings,hasOriginalSettings} from '../chat/vcsSession.ts'
import {ImportVcs,ShareVcs} from './VcsShare.tsx'
import {Projects,type ProjectActions} from '../history/Projects.tsx'
import {agentSettings,archiveInstructions,clearHistory,duplicateAgent,historyLimit,readHistory,unusedDocs,type Agent,type Revision} from './vcsHistory.ts'

type Props={projects?:ProjectActions,suffix:string,chat:Conversation,draft:string,access:Keys,close:()=>void,apply:(s:Settings)=>void,start:(s:Settings)=>void,
  rates:import('../usage/pricing.ts').Overrides,
  prompt:Message,ceiling?:number,insert:(s:string)=>void,attach:(files:File[])=>void}
const tabs=['VCS','Documentos','Skills','Plugins','MCP','Artefatos'] as const
type Tab=typeof tabs[number]
const icons=[Blocks,FolderOpen,BookOpen,Plug,Network,PanelsTopLeft]
function tabLabel(name:Tab){
  return name==='Documentos'?t(name,'Documents','Documentos'):name==='Artefatos'?t(name,'Artifacts','Artefactos'):name
}
const message=(e:unknown)=>e instanceof Error?e.message:t('Falha ao salvar. Confira o espaço disponível.','Could not save. Check available space.','No se pudo guardar. Revisa el espacio disponible.')
function InstructionHistory({suffix,id,system,saved,restore}:{
  suffix:string,id:string,system:string,saved:string,restore:(value:string)=>void
}) {
  const [open,toggle]=useState(false)
  const [rows,setRows]=useState<Revision[]|null>()
  const [index,pick]=useState(0)
  const selected=rows?.[index]
  useEffect(()=>{
    if(!open)return
    let active=true
    setRows(undefined);pick(0)
    readHistory(suffix,id).then(value=>{if(active)setRows(value)}).catch(()=>{if(active)setRows(null)})
    return ()=>{active=false}
  },[open,suffix,id])
  return <details className="instruction-history" onToggle={e=>toggle(e.currentTarget.open)}>
    <summary>{t('Histórico de instruções','Instruction history','Historial de instrucciones')}</summary>
    <small>{t('Até '+historyLimit+' versões neste aparelho. Restaurar altera apenas o rascunho.','Up to '+historyLimit+' versions on this device. Restoring only changes the draft.','Hasta '+historyLimit+' versiones en este dispositivo. Restaurar solo cambia el borrador.')}</small>
    {rows===null?<small role="alert">{t('Histórico local indisponível.','Local history unavailable.','Historial local no disponible.')}</small>:
      !rows?<small role="status">{t('Lendo…','Loading…','Cargando…')}</small>:
      !selected?<small>{t('Nenhuma versão anterior.','No previous versions.','No hay versiones anteriores.')}</small>:<>
        <select aria-label={t('Versão arquivada','Archived version','Versión archivada')} value={index} onChange={e=>pick(Number(e.target.value))}>
          {rows.map((row,i)=><option value={i} key={i}>{new Date(row.archived).toLocaleString(locale())} · {row.system.length.toLocaleString(locale())} {t('caracteres','characters','caracteres')}</option>)}
        </select>
        <pre tabIndex={0}>{selected.system || t('Instruções em branco','Blank instructions','Instrucciones en blanco')}</pre>
        <Difference text={system} baseline={selected.system} captions={[t('Versão arquivada','Archived version','Versión archivada'),t('Rascunho','Draft','Borrador')]}/>
        <button type="button" disabled={selected.system===system} onClick={async()=>{
          if(system!==saved && !await ask(t('Substituir as instruções ainda não salvas?','Replace unsaved instructions?','¿Reemplazar las instrucciones sin guardar?'),t('Restaurar','Restore','Restaurar')))return
          restore(selected.system)
        }}>{selected.system===system?t('Igual ao rascunho','Same as draft','Igual al borrador'):t('Restaurar no rascunho','Restore to draft','Restaurar en borrador')}</button>
      </>}
  </details>
}
export default function Workshop(p:Props) {
  const key='lume.vcs.1'+p.suffix
  const [agents,set]=useState(()=>list<Agent>(key))
  const [query,search]=useState('')
  const term=fold(query.trim())
  const active=p.chat.settings.vcs
  const matches=useMemo(()=>{
    const filtered=term ? agents.filter(a=>
      [a.name,a.description,getModel(a.settings.model).label,...a.docs.map(d=>d.name),...a.starters??[]]
        .some(value=>value && fold(value).includes(term))) : agents
    return active ? filtered.slice().sort((a,b)=>Number(b.id===active.id)-Number(a.id===active.id)) : filtered
  },[agents,term,active])
  const [project,selectProject]=useState(p.projects?.folders.find(f=>f.project && f.id===p.chat.folder)?.id)
  const [edit,select]=useState<Agent>()
  const [original,remember]=useState('')
  const [discard,askDiscard]=useState(false)
  const [tested,showPreview]=useState(false)
  const [wide,expand]=useState(false)
  const pendingGuide=useRef<HTMLButtonElement>(null)
  const instructions=useRef<HTMLTextAreaElement>(null)
  const system=edit?.settings.system??''
  const tokens=useMemo(()=>estimate(system),[system])
  // Loading the same large skill bodies for each keystroke used to stall the editor.
  const libraries=useMemo(()=>edit?{
    skills:list<Extension>('lume.skills.1'+p.suffix),
    plugins:list<Extension>('lume.plugins.1'+p.suffix)
  }:undefined,[edit?.id,p.suffix])
  function begin(a:Agent) {
    fail('')
    move(0)
    showPreview(false)
    findTools('')
    expand(false)
    remember(JSON.stringify(a))
    select(a)
  }
  const [filterTools,findTools]=useState('')
  const [choosing,choose]=useState(false)
  const [tab,go]=useState<Tab>('VCS')
  const [error,fail]=useState('')
  const [selected,pick]=useState(active?.id??agents[0]?.id)
  const target=agents.find(a=>a.id===selected)
  const [section,move]=useState(0)
  const [saving,busy]=useState(false)
  const [pending,stage]=useState(new Map<string,File>())
  function save(next:Agent[]) {
    replace(key,agents,next)
    set(next)
    fail('')
  }
  async function discardUnused(previous:Doc[],remaining:Agent[]) {
    for(const d of unusedDocs(previous,remaining))await documentFile(p.suffix,d.id,null)
  }
  function cancel() {
    if(saving)return
    if(!edit) return p.close()
    if(JSON.stringify(edit)!==original || pendingGuide.current){askDiscard(true);return}
    exitEditor()
  }
  function exitEditor(){
    askDiscard(false)
    select(undefined);stage(new Map());fail('')
  }
  if(edit) {
    const sections=[t('Perfil','Profile','Perfil'),t('Modelo','Model','Modelo'),tabLabel('Documentos'),t('Ações','Actions','Acciones'),t('Testar','Test','Probar')]
    const agent=edit
    const s=agent.settings, model=getModel(s.model)
    const caps=sampling(model,s.effort)
    const update=(patch:Partial<Agent>)=>select({...agent,...patch})
    const change=(patch:Partial<Settings>)=>update({settings:withModel(model,{...s,...patch})})
    const old=agents.find(a=>a.id===agent.id)
    const overlay=discard?<Dialog key="discard" heading={t('Descartar alterações?','Discard changes?','¿Descartar cambios?')} className="discard-editor" close={()=>askDiscard(false)}>
      <p>{t('As alterações em','Changes to','Los cambios en')} <strong>{agent.name.trim()||t('Novo VCS','New VCS','Nuevo VCS')}</strong> {t('ainda não foram salvas.','have not been saved yet.','aún no se han guardado.')}{pending.size>0?t(' Os novos anexos também serão descartados.',' New attachments will also be discarded.',' También se descartarán los archivos adjuntos nuevos.'):''}</p>
      <div className="buttons"><button className="discard" onClick={exitEditor}>{t('Descartar','Discard','Descartar')}</button>
        <button className="primary" data-focus onClick={()=>askDiscard(false)}>{t('Continuar editando','Keep editing','Seguir editando')}</button></div>
    </Dialog>
    :choosing?<Dialog key="model" heading={t('Modelo do VCS','VCS model','Modelo del VCS')} close={()=>choose(false)}>
      {profiles().filter(m=>m.kind==='chat').map(m=><button key={m.id} className="brand-option" onClick={()=>{
        update({settings:withModel(getModel(m.id),s)}); choose(false)
      }}>{m.name} · {m.model}</button>)}
      <ModelList context={{turns:p.chat.turns,prompt:p.prompt,rejected:p.ceiling===undefined?undefined:{model:p.chat.settings.model,ceiling:p.ceiling}}}
        settings={agentSettings(agent)} rates={p.rates} current={model} defaultId={s.model} access={p.access} select={m=>{
        update({settings:withModel(m,s)}); choose(false)
      }} setDefault={m=>{update({settings:withModel(m,s)});choose(false)}}/>
    </Dialog>:null
    async function finish(applyNow:boolean) {
      if(saving || !agent.name.trim())return
      if(pendingGuide.current && !await ask(t('O guia tem texto ainda não adicionado às instruções. Salvar sem ele?',
        'The guide contains text that hasn’t been added to the instructions. Save without it?',
        'Hay texto de la guía sin añadir a las instrucciones. ¿Guardar sin él?'),
        t('Salvar sem o guia','Save without guide','Guardar sin la guía'))){
        move(0)
        const details=pendingGuide.current?.closest('details')
        if(details)details.open=true
        requestAnimationFrame(()=>pendingGuide.current?.focus())
        return
      }
      busy(true)
      const value={...agent,name:agent.name.trim(),settings:storedSettings(s),starters:agent.starters?.filter(line=>line.trim())}
      try {
        for(const doc of agent.docs) if(pending.has(doc.id)) await documentFile(p.suffix,doc.id,pending.get(doc.id))
        const next=[value,...agents.filter(a=>a.id!==agent.id)]
        save(next)
        if(p.projects && project && !old) {
          const folder=p.projects.folders.find(f=>f.id===project)
          if(!folder?.project || !p.projects.store(p.projects.folders.map(f=>f===folder?{...f,project:{...folder.project!,vcs:value.id}}:f)))
            fail(t('VCS salvo. Selecione-o de novo no projeto.','VCS saved. Select it again in the project.','VCS guardado. Vuelve a seleccionarlo en el proyecto.'))
        }
        const archived=!old || await archiveInstructions(p.suffix,value.id,old.settings.system,s.system)
        if(!archived)
          fail(t('VCS salvo. Não foi possível guardar a versão anterior neste aparelho.','VCS saved. The previous version could not be stored on this device.','VCS guardado. No se pudo guardar la versión anterior en este dispositivo.'))
        try {
          await discardUnused(old?.docs??[],next)
        } finally {
          pick(value.id);search('');stage(new Map());select(undefined)
        }
        if(applyNow && archived)p.apply(agentSettings(value))
      } catch(e){fail(message(e))} finally {busy(false)}
    }
    // Keep draft fields, previews and scroll state mounted behind short-lived dialogs.
    return <><Dialog key="editor" heading={old?t('Editar VCS','Edit VCS','Editar VCS'):t('Criar VCS','Create VCS','Crear VCS')} close={cancel} className="workshop vcs-editor">
      {saving && <small role="status">{t('Salvando VCS…','Saving VCS…','Guardando VCS…')}</small>}
      <form inert={saving} onInvalidCapture={e=>{
        const input=e.target as HTMLInputElement
        const form=e.currentTarget
        if(input!==form.querySelector(':invalid')){e.preventDefault();return}
        move(Number(input.closest('section')?.dataset.step??0))
        const details=input.closest('details')
        if(details)details.open=true
        // The input may still belong to a hidden section until React commits.
        if(!input.getClientRects().length){
          e.preventDefault()
          requestAnimationFrame(()=>{if(input.isConnected && input.getClientRects().length)input.reportValidity()})
        }
      }} onSubmit={e=>{
        e.preventDefault()
        void finish((e.nativeEvent as SubmitEvent).submitter?.getAttribute('name')==='apply')
      }}>
        <div className="step-tabs" role="group" aria-label={t('Seções do VCS','VCS sections','Secciones del VCS')}>{sections.map((name,i)=><button key={name} type="button" aria-pressed={i===section}
          onClick={e=>{
            if(i===4)showPreview(true)
            move(i)
            e.currentTarget.scrollIntoView({inline:'nearest',block:'nearest'})
            e.currentTarget.closest('dialog')?.scrollTo(0,0)
          }}>{name}{i===2 && agent.docs.length>0?' ('+agent.docs.length+')':''}</button>)}</div>
        <section data-step="0" hidden={section!==0}>
        <div className="duo">
          <label className="field">{t('Nome','Name','Nombre')}<input data-focus required pattern=".*\S.*" value={agent.name} onChange={e=>update({name:e.target.value})} placeholder={t('Meu assistente','My assistant','Mi asistente')}/></label>
          <label className="field">{t('Descrição','Description','Descripción')}<input value={agent.description} onChange={e=>update({description:e.target.value})} placeholder={t('Para que serve?','What does it do?','¿Para qué sirve?')}/></label>
        </div>
        <div className="instruction-box">
          <div className="row">
            <label htmlFor="vcs-instructions">{t('Instruções do sistema','System instructions','Instrucciones del sistema')}</label>
            <IconButton label={wide?t('Reduzir editor','Shrink editor','Reducir editor'):t('Ampliar editor','Expand editor','Ampliar editor')}
              aria-pressed={wide} onClick={()=>{
                expand(!wide)
                requestAnimationFrame(()=>{
                  instructions.current?.focus({preventScroll:true})
                  instructions.current?.scrollIntoView({block:'center'})
                })
              }}>{wide?<Minimize2 size={16}/>:<Maximize2 size={16}/>}</IconButton>
          </div>
          <textarea ref={instructions} id="vcs-instructions" dir="auto" rows={7} data-wide={wide}
            value={s.system} onChange={e=>change({system:e.target.value})}/>
          <div className="row">
            <small>{number(s.system.length)} {t('caracteres','characters','caracteres')}</small>
            <small>≈ {number(tokens)} / {number(model.context)} tokens</small>
          </div>
          {tokens+outputReserve(s)>=model.context && <small role="alert">{t('Instruções e saída ocupam o contexto. Revise o texto ou o limite de saída.','Instructions and output fill the context. Check the text or output limit.','Instrucciones y salida llenan el contexto. Revisa el texto o el límite de salida.')}</small>}
          <small>{t('Só este texto vai no campo de sistema. Em branco, o campo é omitido.','Only this text goes in the system field. If blank, the field is omitted.','Solo este texto va en el campo del sistema. Si está vacío, se omite.')}</small>
        </div>
        <Guide pending={pendingGuide} apply={text=>change({system:text})} system={s.system}/>
        <details>
          <summary>{t('Iniciadores de conversa','Conversation starters','Iniciadores de conversación')}</summary>
          <label className="field">{t('Uma sugestão por linha','One suggestion per line','Una sugerencia por línea')}
            <textarea rows={3} placeholder={t('Resuma {{rascunho}}','Summarize {{rascunho}}','Resume {{rascunho}}')}
              value={agent.starters?.join('\n')??''} onChange={e=>update({starters:e.target.value.split('\n')})}/>
          </label>
          <small>{t('Use {{rascunho}} para inserir o texto da caixa de mensagem.','Use {{rascunho}} to insert the text in the message box.','Usa {{rascunho}} para insertar el texto del cuadro de mensaje.')}</small>
          <FieldHelp/>
          <button type="button" className="starter-example" onClick={()=>{
            const example=t('Explique {{?Tema}} em {{?Formato|Tópicos|Parágrafos}}. {{rascunho}}','Explain {{?Topic}} using {{?Format|Bullets|Paragraphs}}. {{rascunho}}','Explica {{?Tema}} en {{?Formato|Viñetas|Párrafos}}. {{rascunho}}')
            update({starters:[...new Set([...(agent.starters??[]),example])]})
          }}><Plus size={15}/>{t('Adicionar exemplo com campos','Add a form example','Añadir ejemplo con campos')}</button>
        </details>
        {old && <InstructionHistory suffix={p.suffix} id={agent.id} system={s.system} saved={old.settings.system} restore={system=>change({system})}/>}
        </section>
        <section data-step="1" hidden={section!==1}>
        <button type="button" className="brand-option" onClick={()=>choose(true)}>{engines[s.provider]} · {model.label}<ChevronRight size={16}/></button>
        <ProMode model={model} settings={s} change={change}/>
        <EffortSlider model={model} value={s.effort} change={effort=>change({effort})}/>
        {model.efforts.length>1 && <Switch title={t('Travar raciocínio','Lock reasoning','Bloquear razonamiento')} on={agent.locked} change={locked=>update({locked})}/>}
        <details open><summary>{t('Geração','Generation','Generación')}</summary>
          <div className="duo">
          {([['maxTokens',t('Tokens de saída','Output tokens','Tokens de salida'),16,outputLimit(model),1,true],['temperature',t('Temperatura','Temperature','Temperatura'),0,2,0.01,caps.adjustable],
            ['topP','Top-P',0.01,1,0.01,caps.adjustable],['repetition',t('Penalidade de repetição','Repetition penalty','Penalización por repetición'),0.01,2,0.01,caps.repetition]] as const)
            .map(([k,name,min,max,step,visible])=>visible && <label className="field" key={k}>{name}
              <input type="number" min={min} max={max} step={step} placeholder={t('Automático','Automatic','Automático')} value={s[k]??''}
                onChange={e=>change({[k]:e.target.value?Number(e.target.value):undefined})}/></label>)}
          <label className="field">{t('Contexto','Context','Contexto')}<select value={s.compact?'compact':s.rolling?'rolling':'ask'}
            onChange={e=>change({compact:e.target.value==='compact',rolling:e.target.value==='rolling'})}>
            <option value="ask">{t('Perguntar','Ask','Preguntar')}</option><option value="rolling">{t('Rolagem infinita','Infinite scrolling','Desplazamiento infinito')}</option><option value="compact">{t('Compactar','Compact','Compactar')}</option></select></label>
          </div>
          <small>{t('Os limites e parâmetros aceitos dependem do modelo e do servidor. Deixe em branco para usar os padrões.','Limits and supported parameters depend on the model and server. Leave blank to use defaults.','Los límites y parámetros admitidos dependen del modelo y del servidor. Deja los campos vacíos para usar los valores predeterminados.')}</small>
          {([['web',t('Busca web','Web search','Búsqueda web')],['code',t('Código','Code','Código')],['image',t('Imagens','Images','Imágenes')]] as const).map(([k,name])=>model[k] &&
            <Switch key={k} title={name} on={s[k]} change={v=>change({[k]:v})}/>)}
        </details>
        </section>
        <section data-step="2" hidden={section!==2}>
          <label className="field">{t('Consulta ao enviar','Lookup on send','Consulta al enviar')}<select value={!agent.retrieve?'off':agent.automatic?'auto':'review'}
            onChange={e=>update({retrieve:e.target.value!=='off',automatic:e.target.value==='auto'})}>
            <option value="auto">{t('Automática','Automatic','Automática')}</option><option value="review">{t('Revisar antes de enviar','Review before sending','Revisar antes de enviar')}</option><option value="off">{t('Desligada','Off','Desactivada')}</option>
          </select></label>
          {agent.retrieve && <small>{agent.automatic?t('O Lume seleciona trechos, páginas ou imagens sem enviar o PDF inteiro.','Lume selects excerpts, pages or images without sending the whole PDF.','Lume selecciona fragmentos, páginas o imágenes sin enviar el PDF completo.'):t('Escolha os anexos antes de enviar.','Choose attachments before sending.','Elige los archivos adjuntos antes de enviar.')} {t('A leitura de imagens exige um modelo com visão.','Reading images requires a vision model.','Para leer imágenes se necesita un modelo con visión.')}</small>}
          {agent.retrieve && agent.automatic && <Switch title={t('Aprofundar consulta','Deeper search','Profundizar en la consulta')} text={t('Permite ao modelo pedir novos trechos ou páginas. Usa ações e rodadas. Exige chamadas de função.','Lets the model request more excerpts or pages. Uses actions and rounds. Requires function calling.','Permite al modelo solicitar más fragmentos o páginas. Usa acciones y rondas. Requiere llamadas a funciones.')} on={!!agent.deep} change={deep=>update({deep})}/>}
          {agent.retrieve && <Switch title={t('Só arquivos com correspondência','Matching files only','Solo archivos coincidentes')}
            text={t('Na seleção inicial, exige um termo inteiro no nome ou no trecho. Para imagens, use o nome. Consultas adicionais ainda podem abrir outros arquivos.',
              'Initial selection requires a whole term in the name or passage. For images, use the name. Follow-up lookups can still open other files.',
              'La selección inicial requiere un término completo en el nombre o fragmento. Para imágenes, usa el nombre. Las consultas adicionales aún pueden abrir otros archivos.')}
            on={!!agent.matchesOnly} change={matchesOnly=>update({matchesOnly})}/>}
          <Documents suffix={p.suffix} docs={agent.docs} pending={pending} change={(docs,next)=>{stage(next);update({docs})}} fail={fail}/>
          {agent.docs.length>0 && <DocumentProbe suffix={p.suffix} docs={agent.docs} pending={pending} active={section===2 && !discard && !saving}/>}
        </section>
        <section data-step="3" hidden={section!==3}>
          <Switch title={t('Uso automático','Automatic use','Uso automático')} text={t('O modelo pode chamar as Skills e os plugins selecionados. Cada rodada adicional pode consumir tokens.','The model can call selected Skills and plugins. Each additional round may use tokens.','El modelo puede llamar a las Skills y los plugins seleccionados. Cada ronda adicional puede consumir tokens.')} on={!!agent.automate} change={automate=>update({automate})}/>
          <div className="duo">{(['actionLimit','roundLimit'] as const).map(k=>{
            const rule=actionBounds[k]
            return <label className="field" key={k}>{k==='actionLimit'?t(rule.label,'Actions per question','Acciones por pregunta'):t(rule.label,'Extra rounds','Rondas adicionales')}
              <input type="number" min={0} max={rule.max} step={1} placeholder={String(rule.initial)} value={agent[k]??''}
                onChange={e=>update({[k]:e.target.value===''?undefined:e.target.valueAsNumber})}/></label>
          })}</div>
          <small>{t('Por pergunta, até 100 ações e 50 rodadas extras. Zero em qualquer campo desliga as ações automáticas, inclusive MCP e consultas adicionais. Vazio usa os valores sugeridos.','Up to 100 actions and 50 extra rounds per question. Zero in either field disables automatic actions, including MCP and extra lookups. Leave blank to use suggested values.','Hasta 100 acciones y 50 rondas adicionales por pregunta. Un cero en cualquier campo desactiva las acciones automáticas, incluidas las de MCP y las consultas adicionales. Deja los campos vacíos para usar los valores sugeridos.')}</small>
          <small>{t('Importe os itens na Oficina e selecione-os abaixo. A autorização automática de ferramentas MCP fica na aba MCP deste aparelho.','Import items in the Workshop and select them below. Manage automatic MCP permissions in the MCP tab on this device.','Importa los elementos en el Taller y selecciónalos abajo. Los permisos automáticos de las herramientas MCP se gestionan en la pestaña MCP de este dispositivo.')}</small>
          <input type="search" placeholder={t('Pesquisar Skills e plugins','Find Skills and plugins','Buscar Skills y plugins')} value={filterTools} onChange={e=>findTools(e.target.value)}/>
          {(['skills','plugins'] as const).map(k=><div key={k}><h3>{k==='skills'?'Skills':'Plugins'} · {libraries?.[k].filter(x=>agent[k]?.includes(x.id)).length}</h3>
            {agent[k]?.some(id=>!libraries?.[k].some(item=>item.id===id)) && <button type="button" onClick={()=>update({[k]:agent[k]?.filter(id=>libraries?.[k].some(x=>x.id===id))})}>{t('Desvincular itens ausentes','Unlink missing items','Desvincular elementos ausentes')}</button>}
            {!libraries?.[k].length && <small>{t('Nenhum item importado.','No items imported.','No hay elementos importados.')}</small>}
            {libraries?.[k].filter(x=>fold(x.name).includes(fold(filterTools.trim()))).map(x=><Switch key={x.id} title={x.name} on={!!agent[k]?.includes(x.id)}
              change={on=>update({[k]:on?[...agent[k]??[],x.id]:agent[k]?.filter(id=>id!==x.id)})}/>)}</div>)}
        </section>
        {tested && <section data-step="4" hidden={section!==4}>
          <fieldset className="vcs-test" disabled={section!==4}>
            {section===4 && libraries && <Preflight agent={agent} libraries={libraries} access={p.access}
              prompt={p.prompt} turns={p.chat.turns} ceiling={p.chat.settings.model===s.model?p.ceiling:undefined}
              navigate={index=>{
                move(index)
                requestAnimationFrame(()=>instructions.current?.closest('dialog')?.scrollTo(0,0))
              }}/>}
            <Preview suffix={p.suffix} settings={s} access={p.access} starters={agent.starters??[]} active={section===4}/>
          </fieldset>
        </section>}
        {error && <p role="alert">{error}</p>}
        {(model.unavailable || model.picture) && <p role="alert">{t('Escolha um modelo de conversa disponível na aba Modelo.','Choose an available chat model in the Model tab.','Elige un modelo de chat disponible en la pestaña Modelo.')}</p>}
        <div className="buttons sticky-actions"><button type="button" onClick={cancel}>{t('Cancelar','Cancel','Cancelar')}</button>
          <button className={p.projects?'primary':''} disabled={model.picture || model.unavailable}>{t('Salvar VCS','Save VCS','Guardar VCS')}</button>
          {!p.projects && <button className="primary" name="apply" disabled={model.picture || model.unavailable}>{t('Salvar e usar','Save and use','Guardar y usar')}</button>}</div>
      </form>
    </Dialog>{overlay}</>
  }
  const newAgent=(name:string):Agent=>({id:crypto.randomUUID(),name,description:'',docs:[],locked:false,retrieve:true,automatic:true,
    settings:withModel(getModel(p.chat.settings.picture?undefined:p.chat.settings.model))})
  if(p.projects)return <Projects {...p.projects} suffix={p.suffix} agents={agents} selected={project} error={error}
    close={p.close} select={id=>{fail('');selectProject(id)}}
    configure={(name,a)=>begin(a?{...a,settings:restoreSettings(a.settings)}:newAgent(name))}/>

  return <Dialog key="home" heading={t('Oficina','Workshop','Taller')} close={p.close} className="workshop">
    <div className="work-tabs office-nav">{tabs.map((name,i)=>{
      const Icon=icons[i]
      return <button key={name} aria-pressed={tab===name} onClick={()=>{go(name);fail('')}}><Icon size={17}/>{tabLabel(name)}</button>
    })}</div>
    {error && <p role="alert">{error}</p>}
    {tab==='VCS' && <>
      <div className="row"><h3>{active?t('Em uso · ','In use · ','En uso · ')+active.name:t('Assistentes personalizados','Custom assistants','Asistentes personalizados')}</h3><div className="space"/>
        <ImportVcs create={({name,description,starters,system})=>begin({
          id:crypto.randomUUID(),name,description,starters,docs:[],locked:false,retrieve:false,automatic:false,
          settings:{...withModel(getModel(p.chat.settings.picture?undefined:p.chat.settings.model)),system}
        })}/>
        <button className="primary" onClick={()=>begin(newAgent(''))}><Plus size={16}/>{t('Criar VCS','Create VCS','Crear VCS')}</button></div>
      <small>{t('Usar aplica uma cópia das instruções e dos parâmetros. O histórico continua no chat. Reaplique para receber mudanças.','Using a VCS applies a copy of its instructions and settings. Chat history stays in place. Apply again to get updates.','Al usar un VCS se aplica una copia de sus instrucciones y ajustes. El historial se conserva en el chat. Vuelve a aplicarlo para recibir cambios.')}</small>
      {active && <button className="restore-chat" onClick={()=>{
        const previous=regularSettings(p.chat)
        if(previous)p.apply(previous)
        else fail(t('O modelo está indisponível neste aparelho.','Model unavailable on this device.','El modelo no está disponible en este dispositivo.'))
      }}><Undo2 size={16}/>{hasOriginalSettings(p.chat)
        ?t('Restaurar modelo, prompt e ajustes do chat','Restore chat model, prompt and settings','Restaurar modelo, prompt y ajustes del chat')
        :t('Sair do VCS e usar padrões do modelo','Leave VCS and use model defaults','Salir del VCS y usar ajustes del modelo')}</button>}
      {!agents.length && <button className="office-empty" onClick={()=>go('Documentos')}><FolderOpen size={19}/><span>{t('Explore a Oficina','Explore the Workshop','Explorar el Taller')}<small>{t('Documentos, Skills e ferramentas do seu assistente','Documents, Skills and tools for your assistant','Documentos, Skills y herramientas de tu asistente')}</small></span><ChevronRight size={15}/></button>}
      {(agents.length>3 || !!query) && <input type="search" value={query} onChange={e=>search(e.target.value)}
        aria-label={t('Buscar VCS','Find VCS','Buscar VCS')} placeholder={t('Nome, descrição, modelo ou documento','Name, description, model or document','Nombre, descripción, modelo o documento')}/>}
      {term && !matches.length && <small role="status">{t('Nenhum VCS encontrado.','No VCS found.','No se encontró ningún VCS.')}</small>}
      {matches.map(a=><div key={a.id} className={'work-card'+(a.id===active?.id?' active':'')}>
        <div className="row vcs-card-title"><strong>{a.name}</strong><div className="space"/>
          <button disabled={getModel(a.settings.model).unavailable} onClick={()=>p.start(agentSettings(a))}>
            <SquarePen size={15}/>{p.chat.temporary?t('Novo temporário','New temporary chat','Nuevo temporal'):t('Novo chat','New chat','Nuevo chat')}
          </button>
        </div>
        {a.description && <small>{a.description}</small>}
        <small>{getModel(a.settings.model).label} · {a.docs.length} {a.docs.length===1?t('documento','document','documento'):t('documentos','documents','documentos')}
          {!!a.skills?.length && ' · '+a.skills.length+' Skills'}{!!a.plugins?.length && ' · '+a.plugins.length+' Plugins'}</small>
        {a.id===active?.id && p.chat.settings.system!==a.settings.system &&
          <details className="compare-instructions"><summary>{t('Instruções diferentes neste chat','Instructions differ in this chat','Instrucciones distintas en este chat')}</summary>
            <Difference baseline={p.chat.settings.system} text={a.settings.system} captions={[t('Neste chat','In this chat','En este chat'),'VCS']}/>
          </details>}
        <div className="row">
          <button onClick={()=>p.apply(agentSettings(a))} disabled={getModel(a.settings.model).unavailable}>{a.id===active?.id?t('Reaplicar neste chat','Reapply in this chat','Volver a aplicar en este chat'):t('Usar neste chat','Use in this chat','Usar en este chat')}</button>
          <IconButton label={t('Editar ','Edit ','Editar ')+a.name} onClick={()=>begin({...a,settings:restoreSettings(a.settings)})}><Pencil size={16}/></IconButton>
          <IconButton label={t('Duplicar ','Duplicate ','Duplicar ')+a.name} onClick={()=>begin(duplicateAgent(a,t('Cópia de ','Copy of ','Copia de ')+a.name))}><Copy size={16}/></IconButton>
          <ShareVcs agent={a}/>
          <IconButton label={t('Excluir ','Delete ','Eliminar ')+a.name} onClick={async()=>{
            if(!await ask(t('Excluir o VCS dos aparelhos sincronizados? O histórico de instruções e os arquivos exclusivos serão removidos deste aparelho. As conversas e os arquivos no Drive serão mantidos.','Delete this VCS from synced devices? Its instruction history and unshared files will be removed from this device. Chats and files in Drive will be kept.','¿Eliminar el VCS de los dispositivos sincronizados? Se eliminarán el historial de instrucciones y los archivos exclusivos de este dispositivo. Se conservarán los chats y archivos en Drive.'),t('Excluir','Delete','Eliminar'),t('Excluir VCS?','Delete VCS?','¿Eliminar VCS?')))return
            try{
              const next=agents.filter(v=>v!==a)
              save(next)
              const mcp='lume.mcp.1'+p.suffix+'.'+a.id
              localStorage.removeItem(permissionKey(mcp))
              localStorage.removeItem(mcp)
              await clearHistory(p.suffix,a.id).catch(()=>fail(t('VCS excluído. Falha ao limpar o histórico local.','VCS deleted. Could not clear local history.','VCS eliminado. No se pudo borrar el historial local.')))
              await discardUnused(a.docs,next)
            }catch(e){fail(message(e))}
          }}><Trash2 size={16}/></IconButton>
        </div>
      </div>)}
    </>}
    {tab!=='VCS' && tab!=='Artefatos' && agents.length>0 && <label className="field">{t('VCS para consultar','VCS to query','VCS para consultar')}
      <select value={target?.id??''} onChange={e=>pick(e.target.value)}><option value="">{t('Geral','General','General')}</option>{agents.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>
    </label>}
    {tab!=='VCS' && <Bench key={tab+selected} {...p} tab={tab} target={target}/>}
  </Dialog>
}

function Bench({suffix,chat,tab,target,draft,insert,attach}:Props & {tab:Tab,target?:Agent}) {
  const kind=tab==='Skills'?'skills':'plugins'
  const key='lume.'+kind+'.1'+suffix
  const [items,setItems]=useState(()=>list<Extension>(key))
  const [error,fail]=useState('')
  const outputs=useMemo(()=>tab==='Artefatos'?artifacts(chat.turns.map(t=>t.answer.text)):[],[chat.turns,tab])
  const [out,show]=useState('')
  const [query,search]=useState(draft)
  const [busy,wait]=useState(false)
  const [abort]=useState(()=>new AbortController())
  useEffect(()=>()=>abort.abort(),[abort])
  const serverKey='lume.mcp.1'+suffix+'.'+(target?.id??'global')
  const [url,change]=useState(()=>localStorage.getItem(serverKey)??'')
  const [client,connect]=useState<Awaited<ReturnType<typeof connectMcp>>>()
  const [which,pick]=useState(0)
  const selected=client?.tools[which]
  const [grants,grant]=useState(()=>list<string>(permissionKey(serverKey)))
  const [args,write]=useState('{}')
  const [manifest,edit]=useState('')
  async function loadEditor(text:string) {
    if(manifest.trim() && manifest!==text && !await ask(t('Substituir o texto do editor?','Replace editor text?','¿Sustituir el texto del editor?')))return
    edit(text);show('')
  }
  const [filter,find]=useState('')
  const pins=target?.[kind]??[]
  const preset=tab==='Skills'?[
    [t('Cruzar fontes','Cross-check sources','Contrastar fuentes'),t('Compare os documentos. Para cada divergência, cite os arquivos e trechos, separe fatos de hipóteses e indique o que falta verificar.','Compare documents. For each conflict, cite files and excerpts, separate facts from hypotheses and identify what needs verification.','Compara documentos. Para cada discrepancia, cita archivos y fragmentos, separa hechos de hipótesis e indica qué falta verificar.')],
    [t('Mapa de decisões','Decision log','Registro de decisiones'),t('Extraia decisões, responsáveis, datas e pendências. Marque dados ausentes e indique a fonte de cada decisão.','Extract decisions, owners, dates and open issues. Mark missing data and cite the source for each decision.','Extrae decisiones, responsables, fechas y asuntos pendientes. Marca los datos ausentes y cita la fuente de cada decisión.')],
    [t('Revisar código','Review code','Revisar código'),t('Ordene falhas observáveis por impacto. Indique trecho, reprodução, correção mínima e teste de regressão. Identifique hipóteses sem evidência.','Rank observable bugs by impact. Give location, reproduction, minimal fix and regression test. Label unverified assumptions.','Ordena fallos observables por impacto. Incluye ubicación, reproducción, corrección mínima y prueba de regresión. Identifica hipótesis sin verificar.')]
  ]:[
    [t('Limpar e numerar','Clean and number','Limpiar y numerar'),'compact','number'],
    [t('Lista sem repetições','Distinct list','Lista sin repeticiones'),'compact','unique','sort']
  ]
  async function run(fn:()=>Promise<void>) {
    if(busy)return
    wait(true);fail('')
    try{await fn()}catch(e){fail(message(e))}finally{wait(false)}
  }
  function save(next:Extension[]) {replace(key,items,next);setItems(next)}
  async function file(d:Doc) {
    const value=await documentFile(suffix,d.id)
    if(!value) throw Error(t('Documento ausente neste aparelho. Adicione a cópia local no editor do VCS.','Document missing on this device. Add a local copy in the VCS editor.','Falta el documento en este dispositivo. Añade la copia local en el editor del VCS.'))
    return value
  }
  return <>
    {tab==='Documentos' && <>
      {!!target?.docs.length && <DocumentProbe suffix={suffix} docs={target.docs} initial={draft} onQuery={search}
        useExcerpt={text=>show(current=>joinDraft(current,text))}/>}
      <small>{t('Para imagens, use Anexar com um modelo com visão.','For images, use Attach with a vision model.','Para imágenes, usa Adjuntar con un modelo con visión.')}</small>
      {!target?.docs.length && <p>{t('Adicione arquivos no editor de um VCS.','Add files in the VCS editor.','Añade archivos en el editor de un VCS.')}</p>}
      {target?.docs.map(d=><div key={d.id} className="work-card"><strong>{d.name}</strong><div className="row">
        <button disabled={busy || /\.(png|webp|jpe?g)$/i.test(d.name)} onClick={()=>run(async()=>{
          const f=await file(d)
          const found=await excerpts(f,d.name,query,abort.signal)
          if(!found.length)throw Error(t('Nenhum trecho encontrado.','No excerpts found.','No se encontraron fragmentos.'))
          show(d.name+'\n\n'+found.join('\n\n…\n\n'))
        })}>{t('Buscar trechos','Search excerpts','Buscar fragmentos')}</button>
        <button disabled={busy} onClick={()=>run(async()=>{const f=await file(d);abort.signal.throwIfAborted();attach([f])})}>{t('Anexar','Attach','Adjuntar')}</button></div></div>)}
    </>}
    {tab==='Artefatos' && <>
      <small>{t('Abra, edite, baixe ou reutilize um bloco. A resposta original fica intacta.','Open, edit, download or reuse a block. The original response stays intact.','Abre, edita, descarga o reutiliza un bloque. La respuesta original se conserva intacta.')}</small>
      {!chat.turns.length && <p>{t('Os textos e blocos de código aparecem aqui após a primeira resposta.','Text and code blocks appear here after the first response.','Los textos y bloques de código aparecen aquí tras la primera respuesta.')}</p>}
      <select aria-label={t('Abrir artefato','Open artifact','Abrir artefacto')} value="" onChange={e=>show(outputs[Number(e.target.value)].text)}><option value="">{t('Abrir resposta ou código…','Open response or code…','Abrir respuesta o código…')}</option>
        {outputs.map((a,i)=><option key={a.name} value={i}>{a.name.replace(/^Resposta (?=\d+$)/,t('Resposta ','Response ','Respuesta ')).replace(/^Código · /,t('Código · ','Code · ','Código · '))}</option>)}</select>
    </>}
    {(tab==='Plugins'||tab==='Skills') && <>
      <small>{tab==='Skills'?t('Importe um SKILL.md. As instruções entram no rascunho quando você escolher.','Import a SKILL.md file. Its instructions go into the draft when you choose.','Importa un archivo SKILL.md. Las instrucciones se añaden al borrador cuando tú lo decidas.'):t('Plugins locais em JSON. Etapas disponíveis — trim, compact, number, sort, unique, uppercase, lowercase e template com {{rascunho}}.','Local JSON plugins. Available steps — trim, compact, number, sort, unique, uppercase, lowercase and template with {{rascunho}}.','Plugins locales en JSON. Pasos disponibles — trim, compact, number, sort, unique, uppercase, lowercase y template con {{rascunho}}.')}</small>

      <PickFiles label={t('Importar ','Import ','Importar ')+tab} accept={tab==='Skills'?'.md,.txt':'.json'} more={tab==='Skills'?t('Markdown ou texto','Markdown or text','Markdown o texto'):t('Manifesto JSON','JSON manifest','Manifiesto JSON')} add={files=>void run(async()=>loadEditor((await readFile(files[0])).data))}/>
      <div className="vcs-choices">{preset.map(([name,...steps])=><button key={name} aria-label={t('Modelo de ','Template for ','Plantilla de ')+name}
        onClick={()=>void loadEditor(tab==='Skills'?name+'\n'+steps[0]:JSON.stringify({name,steps},null,2))}>{name}</button>)}</div>
      <textarea rows={4} aria-label={tab} value={manifest} onChange={e=>edit(e.target.value)}/>
      <div className="row">
      <button disabled={busy||!manifest.trim()} onClick={()=>run(async()=>show(tab==='Skills'?useTemplate(manifest,draft):tool(manifest,draft).output))}>{t('Testar no rascunho','Try on draft','Probar con borrador')}</button>
      <button className="primary" disabled={busy||!manifest.trim()} onClick={()=>run(async()=>{
        const name=tab==='Plugins'?tool(manifest,'').name:manifest.match(/^name:\s*(.+)$/m)?.[1]??manifest.split('\n')[0].slice(0,70)
        if(!name.trim())throw Error(t('Dê um título à Skill na primeira linha.','Give the Skill a title on the first line.','Escribe el título de la Skill en la primera línea.'))
        save([{id:crypto.randomUUID(),name,text:manifest},...items]);edit('')
      })}>{t('Adicionar à biblioteca','Add to library','Añadir a la biblioteca')}</button>
      </div>
      {!!items.length && <input type="search" value={filter} onChange={e=>find(e.target.value)} placeholder={t('Buscar na biblioteca','Search library','Buscar en la biblioteca')}/>}
      {items.filter(item=>!filter.trim() || fold(item.name).includes(fold(filter.trim()))).sort((a,b)=>Number(pins.includes(b.id))-Number(pins.includes(a.id))).map(x=><div className="row" key={x.id}>
        <button onClick={()=>run(async()=>show(tab==='Skills'?useTemplate(x.text,draft):tool(x.text,draft).output))}>{pins.includes(x.id)?'★ ':''}{x.name}</button>
        <IconButton label={t('Adaptar uma cópia de ','Customize a copy of ','Adaptar una copia de ')+x.name} onClick={()=>void loadEditor(x.text)}><Copy size={15}/></IconButton>
        <IconButton label={t('Remover ','Remove ','Quitar ')+x.name} onClick={()=>run(async()=>{if(await ask(t('Remover “','Remove “','¿Quitar “')+x.name+t('” da biblioteca?','” from the library?','” de la biblioteca?'),t('Remover','Remove','Quitar'),t('Remover item?','Remove item?','¿Quitar elemento?')))save(items.filter(i=>i!==x))})}><Trash2 size={15}/></IconButton>
      </div>)}
    </>}
    {tab==='MCP' && <>
      <label className="field">{t('Servidor HTTP','HTTP server','Servidor HTTP')}<input disabled={busy} type="url" value={url} onChange={e=>{change(e.target.value);connect(undefined)}} placeholder={t('https://servidor/mcp','https://server/mcp','https://servidor/mcp')}/></label>
      <small>{t('URL local ao aparelho. Use um endereço sem segredos e com CORS. Somente os argumentos informados serão enviados ao executar.','The URL stays on this device. Use an address with CORS and no secrets. Only the provided arguments are sent when you run the tool.','La URL se guarda en este dispositivo. Usa una dirección con CORS y sin secretos. Al ejecutar la herramienta solo se envían los argumentos indicados.')}</small>
      <button disabled={busy || !url} onClick={()=>run(async()=>{
        const client=await connectMcp(url,abort.signal)
        abort.signal.throwIfAborted()
        localStorage.setItem(serverKey,url);connect(client);pick(0);write('{}')
      })}>{t('Conectar e listar ferramentas','Connect and list tools','Conectar y listar herramientas')}</button>
      {!!grants.length && <button disabled={busy} onClick={()=>run(async()=>{localStorage.removeItem(permissionKey(serverKey));grant([])})}>{t('Revogar permissões automáticas (','Revoke automatic permissions (','Revocar permisos automáticos (')}{grants.length})</button>}
      {client && !selected && <small>{t('Nenhuma ferramenta disponível.','No tools available.','No hay herramientas disponibles.')}</small>}
      {client && selected && <>
        <select aria-label={t('Ferramenta','Tool','Herramienta')} value={which} onChange={e=>{pick(Number(e.target.value));write('{}')}}>{client.tools.map((t,i)=><option key={i} value={i}>{t.name}</option>)}</select>
        <small>{selected.description}</small><details><summary>{t('Esquema','Schema','Esquema')}</summary><pre>{JSON.stringify(selected.inputSchema,null,2)}</pre></details>
        {target && readOnly(selected)?<Switch title={t('Permitir consultas automáticas','Allow automatic queries','Permitir consultas automáticas')} text={t('Neste aparelho e VCS. O servidor deve ser confiável. Argumentos podem conter dados da conversa.','On this device and VCS. Only use trusted servers. Arguments may contain chat data.','En este dispositivo y VCS. El servidor debe ser de confianza. Los argumentos pueden contener datos del chat.')}
          on={grants.includes(permission(url,selected))} disabled={busy} change={on=>void run(async()=>{
            if(on && !await ask(t('Permitir ao VCS '+target.name+' consultar '+selected.name+' em '+url+' durante as respostas? O modelo define os argumentos e recebe os resultados. Autorize apenas leituras em servidores confiáveis.',
              'Allow VCS '+target.name+' to query '+selected.name+' at '+url+' while responding? The model sets the arguments and receives the results. Only authorize reads on trusted servers.',
              '¿Permitir que el VCS '+target.name+' consulte '+selected.name+' en '+url+' durante las respuestas? El modelo define los argumentos y recibe los resultados. Autoriza solo lecturas en servidores de confianza.'),t('Permitir','Allow','Permitir'),t('Autorizar ferramenta MCP?','Authorize MCP tool?','¿Autorizar herramienta MCP?')))return
            const value=permission(url,selected)
            const next=on?[...grants,value]:grants.filter(x=>x!==value)
            if(localStorage.getItem(serverKey)!==url || JSON.stringify(list<string>(permissionKey(serverKey)))!==JSON.stringify(grants))
              throw Error(t('Permissões alteradas em outra aba. Reabra a Oficina.','Permissions changed in another tab. Reopen the Workshop.','Permisos modificados en otra pestaña. Vuelve a abrir el Taller.'))
            localStorage.setItem(permissionKey(serverKey),JSON.stringify(next))
            grant(next)
          })}/>:<small>{target?t('A execução automática exige uma ferramenta declarada somente leitura.','Automatic execution requires a tool declared as read-only.','La ejecución automática requiere una herramienta declarada de solo lectura.'):t('Selecione um VCS para configurar o uso automático.','Select a VCS to configure automatic use.','Selecciona un VCS para configurar el uso automático.')}</small>}
        <label className="field">{t('Argumentos JSON','JSON arguments','Argumentos JSON')}<textarea value={args} rows={4} onChange={e=>write(e.target.value)}/></label>
        <button disabled={busy} onClick={()=>run(async()=>{
          if(await ask(t('Executar '+selected.name+' em '+url+' com estes argumentos?\n','Run '+selected.name+' at '+url+' with these arguments?\n','¿Ejecutar '+selected.name+' en '+url+' con estos argumentos?\n')+args,t('Executar','Run','Ejecutar'),t('Confirmar chamada MCP','Confirm MCP call','Confirmar llamada MCP'))) show(await client.call(selected.name,args))
        })}>{t('Executar ferramenta','Run tool','Ejecutar herramienta')}</button>
      </>}
    </>}
    {busy && <small role="status">{t('Processando…','Processing…','Procesando…')}</small>}
    {error && <p role="alert">{error}</p>}
    {out!=='' && <>
      <label className="field">{t('Resultado editável','Editable result','Resultado editable')}<textarea rows={9} value={out} onChange={e=>show(e.target.value)}/></label>
      <div className="row">
        <button onClick={()=>{
          const link=document.createElement('a')
          link.href=URL.createObjectURL(new Blob([out],{type:'text/plain'}));link.download='lume-artefato.txt'
          document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),1000)
        }}><FileText size={15}/>{t('Baixar','Download','Descargar')}</button>
        <button className="primary" onClick={()=>insert(tab==='Skills'||tab==='Plugins'?out:joinDraft(draft,out))}>
          {tab==='Plugins'?t('Aplicar no editor','Apply in editor','Aplicar en el editor'):t('Inserir no editor','Insert in editor','Insertar en el editor')}</button>
      </div>
    </>}
  </>
}
