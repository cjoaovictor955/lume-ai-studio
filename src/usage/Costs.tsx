import {useMemo,useState} from 'react'
import {ChevronRight,ReceiptText} from 'lucide-react'
import {Dialog} from '../ui/common.tsx'
import {generations,modelTitle,number,pageSize,type Turn} from '../chat/chat.ts'
import {t} from '../ui/i18n.ts'
import {conversationCost,costLabel,dollars,incomplete,listedRates,rateFor,validRates,type Cost,type Overrides,type Rates} from './pricing.ts'
import {Available,type AccountProps} from './Balance.tsx'
import {resolveModel} from '../../shared/models.ts'
import type {Expense} from '../../shared/media.ts'
import './costs.css'

export function Spending({turns,custom,open,expenses}:{expenses?:Expense[],turns:Turn[],custom:Overrides,open:()=>void}) {
  const {last,total}=useMemo(()=>conversationCost(turns,custom,expenses),[turns,custom,expenses])
  return <button className="spending" onClick={open} aria-haspopup="dialog">
    <ReceiptText size={16} aria-hidden/>
    <span>{t('Custo e saldo','Cost & balance','Costo y saldo')} · USD
      {turns.length>1 && <small>{t('Último turno','Last turn','Último turno')} {costLabel(last)}</small>}
    </span>
    <strong>{total.priced?costLabel(total):t('Ver tarifas','View rates','Ver tarifas')}</strong>
    <ChevronRight size={15} aria-hidden/>
  </button>
}

function Lines({row}:{row:Cost}){
  const estimated=row.priced>row.reportedCount
  return <dl className="receipt">
    {estimated && <>
      <dt>{t('Entrada sem cache','Uncached input','Entrada sin caché')}</dt><dd>{dollars(row.input)}</dd>
      <dt>{t('Entrada em cache','Cached input','Entrada en caché')}</dt><dd>{dollars(row.cached)}</dd>
      <dt>{t('Saída com raciocínio','Output incl. reasoning','Salida con razonamiento')}</dt><dd>{dollars(row.output)}</dd>
    </>}
    {row.audio>0 && <><dt>{t('Áudio e voz','Audio & voice','Audio y voz')}</dt><dd>{dollars(row.audio)}</dd></>}
    {row.image>0 && <><dt>{t('Geração de imagens','Image generation','Generación de imágenes')}</dt><dd>{dollars(row.image)}</dd></>}
    {!!row.calls && <><dt>{t('Chamadas de busca','Search calls','Llamadas de búsqueda')} ({number(row.calls)})</dt><dd>{dollars(row.web)}</dd></>}
    {row.reportedCount>0 && <><dt>OpenRouter · {t('informado','reported','informado')}</dt><dd>{dollars(row.reported)}</dd></>}
  </dl>
}

function RatesEditor({id,custom,save}:{id:string,custom?:Rates,save:(rates?:Rates)=>boolean}) {
  const preset=listedRates(id)
  const fields={
    input:t('Entrada','Input','Entrada'),cached:t('Entrada em cache','Cached input','Entrada en caché'),
    output:t('Saída','Output','Salida'),web:t('Por busca','Per search','Por búsqueda'),
  }
  const keys=Object.keys(fields) as (keyof Rates)[]
  const [edited,set]=useState<Partial<Record<keyof Rates,string>>>({})
  const [message,notify]=useState('')
  function update(value?:Rates){
    if(!save(value)){ notify(t('Falha ao salvar a tarifa. Reabra o painel.','Could not save the rate. Reopen the panel.','No se pudo guardar la tarifa. Abre de nuevo el panel.')); return }
    set({})
    notify(t('Valores atualizados.','Amounts updated.','Valores actualizados.'))
  }
  return <details className="rate-editor">
    <summary>{custom?t('Tarifa personalizada','Custom rate','Tarifa personalizada'):preset?t('Ver e ajustar tarifas','View and edit rates','Ver y ajustar tarifas'):t('Definir tarifa','Set rate','Definir tarifa')}</summary>
    <form onSubmit={e=>{
      e.preventDefault()
      const data=new FormData(e.currentTarget)
      const rates=Object.fromEntries(keys.map(key=>[key,Number(data.get(key))]))
      if(validRates(rates))update(rates)
    }}>
      <p>{t('USD por milhão de tokens. A busca é por chamada. As tarifas fixas valem para todo o histórico deste modelo neste aparelho.','USD per million tokens. Search is per call. Fixed rates apply to this model’s entire history on this device.','USD por millón de tokens. La búsqueda es por llamada. Las tarifas fijas se aplican al historial de este modelo en este dispositivo.')}</p>
      {!custom && preset?.long && <p>{t('Acima de 272.000 tokens de entrada na mesma chamada, entrada e cache custam 2× e saída 1,5×.','Above 272,000 input tokens per request, input and cache cost 2× and output 1.5×.','Por encima de 272.000 tokens de entrada por solicitud, entrada y caché cuestan 2× y salida 1,5×.')}</p>}
      {!custom && preset?.peak && <p>{t('Preço dobrado em horário de pico estimado pelo fim do turno. Feriados não considerados.','Double rates during peak hours estimated at turn end. Holidays excluded from calculation.','Precio doble en horas punta según el final del turno. No se consideran festivos.')}</p>}
      <div className="rate-fields">{keys.map(key=><label key={key}>{fields[key]}
        <input type="number" name={key} min="0" max="1000000" inputMode="decimal" step="any" required
          value={edited[key]??custom?.[key]??preset?.[key]??(key==='web'?0:'')}
          onChange={e=>{notify('');set({...edited,[key]:e.target.value})}}/>
      </label>)}</div>
      <div className="buttons">
        {custom && <button type="button" onClick={()=>update()}>{t('Restaurar','Reset','Restaurar')}</button>}
        <button type="button" onClick={()=>update({input:0,cached:0,output:0,web:0})}>{t('Plano gratuito','Free plan','Plan gratuito')}</button>
        <button className="primary">{t('Salvar tarifa','Save rate','Guardar tarifa')}</button>
      </div>
      <small role="status">{message}</small>
    </form>
  </details>
}

function TurnCosts({turns,model,custom}:{turns:Turn[],model:string,custom:Overrides}) {
  const [expanded,expand]=useState(false)
  const [page,setPage]=useState(0)
  const matches=useMemo(()=>{
    if(!expanded)return []
    const ids:number[]=[]
    for(let i=turns.length-1;i>=0;i--){
      if(generations(turns[i]).some(g=>g.model===model))ids.push(i)
    }
    return ids
  },[expanded,turns,model])
  return <details className="turn-costs" onToggle={e=>expand(e.currentTarget.open)}>
    <summary>{t('Por turno deste modelo','Turns with this model','Turnos de este modelo')}</summary>
    {expanded && <>
      <ol>{matches.slice(page*pageSize,(page+1)*pageSize).map(index=>{
        const turn=turns[index]
        const cost=conversationCost([turn],custom).models.get(model)
        if(!cost)return null
        return <li key={index}>
          <span>#{number(index+1)}</span>
          <bdi>{turn.prompt.text.trimStart().slice(0,100)||t('Anexo','Attachment','Adjunto')}</bdi>
          <strong>{costLabel(cost)}</strong>
        </li>
      })}</ol>
      {matches.length>pageSize && <div className="buttons">
        <button disabled={!page} onClick={()=>setPage(page-1)}>{t('Mais recentes','Newer','Más recientes')}</button>
        <button disabled={(page+1)*pageSize>=matches.length} onClick={()=>setPage(page+1)}>{t('Anteriores','Older','Anteriores')}</button>
      </div>}
    </>}
  </details>
}

export function Costs({turns,expenses,active,custom,save,close,nextInput,storageId,quota}:AccountProps & {
  expenses?:Expense[],turns:Turn[],active:string,custom:Overrides,save:(id:string,rate?:Rates)=>boolean,close:()=>void,nextInput?:number
}) {
  const {models,total}=useMemo(()=>conversationCost(turns,custom,expenses),[turns,custom,expenses])
  const ids=[active,...[...models.keys()].filter(id=>id!==active)]
  const [selected,select]=useState(active)
  const provider=resolveModel(active)?.provider
  const row=models.get(selected)
  const rate=rateFor(active,nextInput??0,custom,Date.now())
  return <Dialog className="costs" heading={t('Custo da conversa','Chat cost','Costo del chat')} close={close}>
    <div className="cost-overview">
      <strong>{costLabel(total)} <small>USD</small></strong>
      <span>{number(total.priced)} {total.priced===1?t('chamada com preço','priced call','llamada con precio'):t('chamadas com preço','priced calls','llamadas con precio')}</span>
    </div>
    {provider && provider!=='studio' && <Available key={provider+storageId} provider={provider} storageId={storageId} quota={quota} models={models}/>}
    <Lines row={total}/>
    {total.saved>0 && <p className="cache-savings">{t('Economia estimada com cache','Estimated cache savings','Ahorro estimado con caché')} · {dollars(total.saved)}</p>}
    {incomplete(total) && <p className="cost-warning">{t('* Parcial. Pode faltar uso, tarifa ou cobrança de ferramentas e chaves próprias.','* Partial. Usage, pricing, tools or BYOK charges may be missing.','* Parcial. Pueden faltar datos, tarifas o cargos de herramientas y claves propias.')}</p>}
    {total.unknownCache && <p>{t('Sem dados de cache, aplicamos a entrada normal.','Without cache data, standard input rates apply.','Sin datos de caché, se aplica la tarifa normal de entrada.')}</p>}
    <div className="cost-models">
      {ids.map(id=><button aria-pressed={selected===id} key={id} onClick={()=>select(id)}>
        <span>{modelTitle(id)||t('Modelo desconhecido','Unknown model','Modelo desconocido')}{id===active && <small> {t('Atual','Current','Actual')}</small>}</span>
        <strong>{models.has(id)?costLabel(models.get(id)!):'—'}</strong>
      </button>)}
    </div>
    {row && ids.length>1 && <Lines row={row}/>}
    {row && turns.length>1 && turns.some(turn=>generations(turn).some(g=>g.model===selected&&g.usage)) && <TurnCosts key={selected} turns={turns} model={selected} custom={custom}/>}
    {selected===active && rate && nextInput!==undefined && nextInput>0 &&
      <p>{t('Próxima entrada sem cache','Next uncached input','Próxima entrada sin caché')} · ≈ {dollars(rate.input*nextInput/1e6)}</p>}
    {selected && !row?.audio && !row?.image && <RatesEditor key={'rate-'+selected} id={selected} custom={custom[selected]} save={rates=>save(selected,rates)}/>}
    <p>{t('Estimativa pelas tarifas atuais para os turnos salvos neste ramo, incluindo chamadas do VCS. Confira a fatura no provedor.','Current-rate estimate for saved turns in this branch, including VCS calls. Check the provider’s invoice.','Estimación a tarifas actuales para los turnos guardados en esta rama, incluidas las llamadas de VCS. Consulta la factura del proveedor.')}</p>
  </Dialog>
}
