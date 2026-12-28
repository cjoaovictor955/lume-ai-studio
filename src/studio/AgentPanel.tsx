import {TextArea} from '../ui/PanelGrip.tsx'
import {useState} from 'react'
import {ChevronDown,Settings2,Library,LockKeyhole} from 'lucide-react'
import {engines,getModel,outputLimit,withModel,type Model} from '../../shared/models.ts'
import type {Settings} from '../../shared/types.ts'
import {storedSettings,type Keys} from '../chat/chat.ts'
import {PromptCache} from '../chat/cache.tsx'
import {Dialog,Switch} from '../ui/common.tsx'
import {EffortSlider,ModelList,ProMode,SamplingFields} from '../ui/Panels.tsx'
import {profiles} from '../models/connections.ts'
import {t} from '../ui/i18n.ts'
import type {Overrides} from '../usage/pricing.ts'
import type {Agent} from '../vcs/vcsHistory.ts'
import {member,configured,room,type Member} from './team.ts'

export function AgentPanel({value,others,update,agents,access,rates,skills,workshop}:{
  value:Member,others:Member[],update:(v:Member)=>void,agents:Agent[],access:Keys,rates:Overrides,
  skills:()=>void,workshop:()=>void
}){
  const [picker,choose]=useState(false)
  const [issue,error]=useState('')
  const active=agents.find(v=>v.id===value.vcs)
  const locked=active?.locked
  const edit=(patch:Partial<Member>)=>update({...value,...patch})
  const setPreset=(vcs?:Agent)=>{
    const template=member(value.name,value.settings,vcs)
    update({...template,id:value.id,name:vcs?.name??value.name,mission:value.mission,skills:value.skills})
  }
  let settings:Settings|undefined
  try{settings=configured(value,agents)}catch{/* Offer an explicit rebind instead of silently switching models. */}
  const selector=<div className="desk-split">
    <label>VCS<select value={value.vcs??''} onChange={e=>setPreset(agents.find(v=>v.id===e.target.value))}>
      <option value="">{t('Sem VCS','No VCS','Sin VCS')}</option>
      {value.vcs&&!active&&<option disabled value={value.vcs}>{t('Indisponível','Unavailable','No disponible')}</option>}
      {agents.map(v=><option key={v.id} value={v.id} disabled={others.some(m=>m.id!==value.id&&m.vcs===v.id)}>{v.name}</option>)}
    </select></label>
    <button type="button" onClick={workshop}><Settings2 size={16}/>{t('Oficina','Workshop','Taller')}</button>
  </div>
  if(!settings)return <>{selector}<p role="alert">{t('Confira o modelo e o VCS.','Check the model and VCS.','Revisa el modelo y VCS.')}</p>
    {!active&&<button onClick={()=>choose(true)}>{t('Escolher modelo','Choose model','Elegir modelo')}</button>}
    {!active&&picker&&<Dialog heading={t('Escolher modelo','Choose model','Elegir modelo')} close={()=>choose(false)}>
      <ModelList context={{turns:[],prompt:{role:'user',text:value.mission}}} settings={withModel(getModel())} rates={rates}
        current={getModel()} defaultId={getModel().id} access={access}
        select={model=>{if(!model.picture&&!model.unavailable){update({...member(value.name,withModel(model)),id:value.id,mission:value.mission,skills:value.skills});choose(false)}}}
        />
    </Dialog>}
    {active&&<button onClick={()=>setPreset(active)}>{t('Recarregar perfil','Reload profile','Recargar perfil')}</button>}</>
  const s=settings,model=getModel(s.model)
  const change=(patch:Partial<Settings>)=>edit({settings:storedSettings(withModel(model,{...s,...patch}))})
  const pick=(m:Model)=>{
    if(m.picture||m.unavailable){error(t('Escolha um modelo de texto.','Choose a text model.','Elige un modelo de texto.'));return}
    const next=withModel(m,s)
    next.maxTokens=Math.min(next.maxTokens??4096,outputLimit(m),Math.floor(m.context/2))
    edit({settings:storedSettings(next),window:m.context})
    choose(false)
  }
  return <div className="desk-fields">
    <label>{t('Nome do agente','Agent name','Nombre del agente')}<input value={value.name} maxLength={64} onChange={e=>edit({name:e.target.value})}/></label>
    {selector}
    {active&&<small>{active.docs.length} {t('documentos','documents','documentos')} · {active.skills?.length??0} Skills · {active.plugins?.length??0} plugins
      {active.automate&&' · '+t('Ações automáticas','Automatic actions','Acciones automáticas')}</small>}
    <label>{t('Função nesta equipe','Role in this team','Función en este equipo')}
      <TextArea slot="AgentPanel1" rows={3} value={value.mission} onChange={e=>edit({mission:e.target.value})}/></label>
    <button className="desk-selection" onClick={skills}><Library size={16}/>Skills {t('e Habilidades','and abilities','y habilidades')} · {value.skills.length}</button>
    <label>{t('Modelo','Model','Modelo')}
      <button type="button" className="desk-selection" disabled={locked} onClick={()=>{error('');choose(true)}}>
        {locked&&<LockKeyhole size={15}/>}<span>{engines[s.provider]} · {model.label}</span><ChevronDown size={16}/>
      </button>
    </label>
    {picker&&<Dialog heading={t('Modelo do agente','Agent model','Modelo del agente')} close={()=>choose(false)}>
      {issue&&<p role="alert">{issue}</p>}
      {profiles().filter(m=>m.kind==='chat').map(p=><button key={p.id} onClick={()=>pick(getModel(p.id))}>{p.name} · {p.model}</button>)}
      <ModelList context={{turns:[],prompt:{role:'user',text:value.mission}}} settings={s} rates={rates}
        current={model} defaultId={model.id} access={access} select={pick}/>
    </Dialog>}
    <div className="desk-pair">
      <label>{t('Janela de contexto','Context window','Ventana de contexto')}
        <input type="number" min={17} max={model.context} value={value.window||''} onChange={e=>edit({window:Number(e.target.value)})}/></label>
      <label>{t('Saída máxima','Max output','Salida máxima')}
        <input type="number" min={16} max={outputLimit(model)} value={s.maxTokens??''} onChange={e=>change({maxTokens:Number(e.target.value)||undefined})}/></label>
    </div>
    <small>{t('Entrada','Input','Entrada')} ≤ {room(value,s).toLocaleString()} · {t('Janela do modelo','Model window','Ventana del modelo')} {model.estimated?'≈ ':''}{model.context.toLocaleString()}</small>
    <div className="desk-cache"><PromptCache key={s.model} settings={s} change={change} chatOnly/></div>
    {locked?<small>{t('Raciocínio travado pelo VCS','Reasoning locked by VCS','Razonamiento bloqueado por VCS')} · {s.effort}</small>:
      <><EffortSlider model={model} value={s.effort} change={effort=>change({effort})}/><ProMode model={model} settings={s} change={change}/></>}
    <SamplingFields model={model} settings={s} change={change}/>
    {model.web&&(!active||active.settings.web)&&<Switch title={t('Pesquisa web','Web search','Búsqueda web')} on={s.web} change={web=>change({web})}/>}
    {model.code&&(!active||active.settings.code)&&<Switch title={t('Código do provedor','Provider code execution','Código del proveedor')} on={s.code} change={code=>change({code})}/>}
    <label>{t('Prompt do sistema','System prompt','Prompt del sistema')}{active&&' · VCS'}
      <TextArea slot="AgentPanel2" readOnly={!!active} rows={5} value={s.system} onChange={e=>change({system:e.target.value})}/></label>
    {active&&<small>{t('Edite o prompt e as permissões na Oficina.','Edit permissions and prompt in Workshop.','Edita el prompt y permisos en el Taller.')}</small>}
  </div>
}
