import {useMemo} from 'react'
import {ArrowUpRight} from 'lucide-react'
import type {Expense} from '../../shared/media.ts'
import type {Model} from '../../shared/models.ts'
import {locale,t} from '../ui/i18n.ts'
import {Spending} from '../usage/Costs.tsx'
import type {Overrides} from '../usage/pricing.ts'
import {contextWindow,estimate,number,short,usageTable,type Turn} from './chat.ts'
import type {previewContext} from './context.ts'
import {useFrame,type StreamFrame} from './streamFrame.ts'

type Props={
  model:Model,history:Turn[],preview:ReturnType<typeof previewContext>
  frame?:StreamFrame,expenses?:Expense[],rates:Overrides
  open:boolean,toggle:()=>void,costs:()=>void,manageContext:()=>void
}

export function ContextMeter({model,history,preview,frame,expenses,rates,open,toggle,costs,manageContext}:Props){
  const live=useFrame(frame)
  const language=locale()
  const totals=useMemo(()=>open?usageTable(history):null,[open,history,language])
  const tokens = live ? live.tokens + estimate('',live.turn.answer.files) : preview.tokens
  const {remaining,percent}=contextWindow(tokens,model.context)
  const omitted = live?.omitted ?? preview.omitted
  const fraction = model.estimated ? 0 : Math.min(tokens / model.context, 1)
  const windowLabel=model.picture?t('Imagem','Image','Imagen'):model.estimated?t('Não informada','Unknown','Desconocida'):number(model.context)
  return <div data-popup className="anchor meter">
    <button aria-label={`${t('Janela de contexto','Context window','Ventana de contexto')} · ${tokens>0?t('aproximadamente ','about ','aproximadamente '):''}${number(tokens)} ${t('de','of','de')} ${windowLabel}`} aria-expanded={open} data-hint={t('Janela de contexto','Context window','Ventana de contexto')} onClick={toggle} className={fraction > .9 ? 'warning' : ''}>
      <svg width="17" height="17" viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="7.6" fill="none" stroke="currentColor" opacity=".35" strokeWidth="2.4"/>
        <circle cx="10" cy="10" r="7.6" fill="none" stroke="var(--accent)" strokeWidth="2.4" pathLength="100" strokeDasharray={fraction * 100 + ' 100'} transform="rotate(-90 10 10)"/>
      </svg>
      <span>{tokens > 0 ? '≈' : ''}{short(tokens)} <span>/ {model.picture?t('Imagem','Image','Imagen'):model.estimated?'—':short(model.context)}</span></span>
      <span className="token-word">tokens</span>
    </button>
    {totals && <div className="popup context">
      <h3>{t('Janela de contexto','Context window','Ventana de contexto')}{!model.estimated && <span>{number(percent)}%</span>}</h3>
      {!model.estimated && <progress aria-label={t('Contexto usado','Context used','Contexto usado')} max={model.context} value={tokens}/>}
      {model.estimated && <small>{model.picture?t('Envio de imagem sem histórico.','Image request without history.','Imagen sin historial.'):t('Limite desconhecido. Orçamento local','Unknown limit. Local budget','Límite desconocido. Presupuesto local')+' · '+number(model.context)}</small>}
      <dl>
        <dt>{live?t('Gerando','Generating','Generando'):t('Próximo envio','Next input','Próximo envío')}</dt>
        <dd>{tokens>0?'≈ ':''}{number(tokens)} / {windowLabel}</dd>
        {!model.estimated && <><dt>{t('Janela livre','Free window','Ventana libre')}</dt><dd>≈ {number(remaining)}</dd></>}
        {!model.picture && <><dt>{t('Saída máxima','Max output','Salida máxima')}</dt><dd>{model.estimatedOutput || model.estimated?'—':number(model.maxOutput)}</dd></>}
        {!model.picture && !live && !!preview.reserved && <><dt>{t('Reserva de saída','Reserved output','Reserva de salida')}</dt><dd>{number(preview.reserved)}</dd></>}
        {!model.picture && !live && <><dt>{t('Margem de entrada','Input headroom','Margen de entrada')}</dt><dd>≈ {number(preview.inputRoom)}</dd></>}
        {omitted>0 && <><dt>{t('Turnos no contexto','Turns in context','Turnos en contexto')}</dt><dd>{history.length-omitted} / {history.length}</dd></>}
        {!live && !!preview.webNotes && <><dt>{t('Turnos com buscas','Turns with searches','Turnos con búsquedas')}</dt><dd>{preview.webNotes}</dd></>}
      </dl>
      {!live && !model.picture && tokens>0 && <details className="input-parts">
        <summary>{t('Composição da entrada','Input breakdown','Desglose de entrada')}{preview.calibrated?' · '+t('ajustada','adjusted','ajustada'):''}</summary>
        <dl>
          {preview.calibrated ? <><dt>{t('Sistema e histórico','System and history','Sistema e historial')}</dt><dd>≈ {number(preview.systemTokens+preview.historyTokens)}</dd></> :
            <><dt>{t('Sistema','System','Sistema')}</dt><dd>≈ {number(preview.systemTokens)}</dd>
              <dt>{t('Histórico','History','Historial')}</dt><dd>≈ {number(preview.historyTokens)}</dd></>}
          <dt>{t('Rascunho e anexos','Draft and files','Borrador y archivos')}</dt><dd>≈ {number(preview.draftTokens)}</dd>
          {!!preview.extraTokens && <><dt>{t('Referências extras','Extra references','Referencias extra')}</dt><dd>≈ {number(preview.extraTokens)}</dd></>}
        </dl>
        {preview.calibrated && <small>{t('Ajuste pela última entrada informada pelo provedor.','Adjusted using the last reported input.','Ajuste según la última entrada informada.')}</small>}
      </details>}
      {!!history.length && <>
        <table>
          <thead><tr><th scope="col">Tokens</th><th scope="col">{t('Último turno','Last turn','Último turno')}</th>
            <th scope="col">{t('Sessão','Session','Sesión')} ({history.length})</th></tr></thead>
          <tbody>
            <tr><th scope="row">{t('Entrada','Input','Entrada')}</th><td>{totals.last.input}</td><td>{totals.total.input}</td></tr>
            <tr className="subset"><th scope="row">{t('Em cache','Cached','En caché')}</th><td>{totals.last.cached}</td><td>{totals.total.cached}</td></tr>
            <tr><th scope="row">{t('Saída','Output','Salida')}</th><td>{totals.last.output}</td><td>{totals.total.output}</td></tr>
            <tr className="subset"><th scope="row">{t('Raciocínio','Reasoning','Razonamiento')}</th><td>{totals.last.reasoning}</td><td>{totals.total.reasoning}</td></tr>
          </tbody>
        </table>
        {totals.partial && <small>{t('* Dados parciais do provedor','* Partial provider data','* Datos parciales del proveedor')}</small>}
      </>}
      <Spending expenses={expenses} turns={history} custom={rates} open={costs}/>
      <button className="context-link" disabled={!!live} onClick={manageContext}>{t('Gerenciar contexto','Manage context','Gestionar contexto')}<ArrowUpRight size={15}/></button>
    </div>}
  </div>
}
