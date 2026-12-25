import {useState} from 'react'
import {ChevronRight} from 'lucide-react'
import {getModel} from '../../shared/models.ts'
import type {Message} from '../../shared/types.ts'
import type {Agent} from './vcsHistory.ts'
import {number,type Keys,type Turn} from '../chat/chat.ts'
import {previewContext} from '../chat/context.ts'
import {t} from '../ui/i18n.ts'
import {actionBounds} from './automation.ts'
import type {Extension} from './extensions.ts'

type Props={
  agent:Agent, access:Keys, turns:Turn[], prompt:Message, ceiling?:number
  libraries:{skills:Extension[],plugins:Extension[]}
  navigate:(step:number)=>void
}

// This inspection is local even when a provider key or MCP connection exists.
export function Preflight(props:Props) {
  const [open,toggle]=useState(false)
  return <details className="vcs-check" onToggle={e=>toggle(e.currentTarget.open)}>
    <summary>{t('Simular neste chat','Simulate in this chat','Simular en este chat')}</summary>
    {open && <Report {...props}/>}
  </details>
}

function Report({agent,access,turns,prompt,libraries,navigate,ceiling}:Props){
  const settings=agent.settings
  const model=getModel(settings.model)
  const plan=previewContext(turns,{...settings,vcs:{id:agent.id,name:agent.name,locked:agent.locked}},prompt,ceiling)
  const actions=agent.actionLimit??actionBounds.actionLimit.initial
  const rounds=agent.roundLimit??actionBounds.roundLimit.initial
  const missing=(['skills','plugins'] as const).flatMap(k=>
    (agent[k]??[]).filter(id=>!libraries[k].some(entry=>entry.id===id)))
  const warnings:[number,string][]=[]
  if(model.unavailable || model.picture)
    warnings.push([1,t('Escolha um modelo de conversa disponível.','Select an available chat model.','Elige un modelo de chat disponible.')])
  else if(settings.provider!=='studio' && !access[settings.provider])
    warnings.push([1,t('Sem chave para este provedor.','No key for this provider.','Falta la clave de este proveedor.')])
  if(plan.tooLarge || plan.needsChoice)
    warnings.push([1,plan.needsChoice?t('Escolha como lidar com o histórico excedente.','Choose how to handle excess history.','Elige cómo manejar el historial excedente.'):
      t('Reduza a entrada ou a saída reservada.','Reduce input or reserved output.','Reduce la entrada o la salida reservada.')])
  if(missing.length)warnings.push([3,t('Vínculos ausentes','Missing links','Vínculos ausentes')+' · '+missing.length])
  if((!actions || !rounds) && (agent.automate || (agent.deep && agent.retrieve && agent.automatic)))
    warnings.push([3,t('Limite zero desativa as ações.','A zero limit disables actions.','Un límite cero desactiva las acciones.')])
  if(agent.docs.length && !agent.retrieve)
    warnings.push([2,t('Consulta aos documentos desligada.','Document lookup is off.','Consulta de documentos desactivada.')])
  const mode=!agent.docs.length || !agent.retrieve?t('Desligada','Off','Desactivada'):agent.automatic?
    t('Automática','Automatic','Automática'):t('Revisar','Review','Revisar')
  return <>
    <small>{t('Estimativa local com o histórico, o rascunho e os anexos do chat. Antes da consulta aos documentos e às ferramentas.','Local estimate with chat history, draft and attachments, before document and tool lookup.','Estimación local con historial, borrador y adjuntos, antes de consultar documentos y herramientas.')}</small>
    <div className="check-usage">
      <span>{t('Entrada','Input','Entrada')} ≈ {number(plan.tokens)}</span>
      <span>{t('Margem de entrada','Input budget','Margen de entrada')} {model.estimated?'≈ ':''}{number(plan.budget)}</span>
    </div>
    <progress aria-label={t('Entrada','Input','Entrada')} value={Math.min(plan.tokens,plan.budget)} max={Math.max(1,plan.budget)}/>
    <dl>
      <dt>{t('Turnos omitidos','Turns omitted','Turnos omitidos')}</dt><dd>{plan.omitted} / {turns.length}</dd>
      <dt>{t('Consulta aos documentos','Document lookup','Consulta de documentos')}</dt><dd>{mode}</dd>
      <dt>{t('Limite de ações e rodadas','Action and round limits','Límite de acciones y rondas')}</dt><dd>{actions} · {rounds}</dd>
    </dl>
    {warnings.map(([i,label])=><button type="button" key={label} onClick={()=>navigate(i)}>{label}<ChevronRight size={15}/></button>)}
  </>
}
