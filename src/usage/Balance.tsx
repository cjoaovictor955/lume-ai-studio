import {useEffect,useRef,useState} from 'react'
import {audioMode} from '../../shared/audio.ts'
import {specialMode} from '../../shared/special.ts'
import {providers,resolveModel} from '../../shared/models.ts'
import type {Provider} from '../../shared/types.ts'
import type {Balance} from '../../server/providers/balance.ts'
import {pages,number} from '../chat/chat.ts'
import {locale,t} from '../ui/i18n.ts'
import {dollars,incomplete,type Cost} from './pricing.ts'

const links={
  openai:'https://platform.openai.com/settings/organization/billing/overview',
  anthropic:'https://platform.claude.com/settings/billing',
  gemini:'https://aistudio.google.com/usage',
  groq:'https://console.groq.com/settings/limits',
  deepseek:'https://platform.deepseek.com/usage',
  openrouter:'https://openrouter.ai/settings/credits'
}
type Baseline={amount:number,spent:number}
type Quota={time:number,requests?:number,tokens?:number}
export type AccountProps={storageId?:string,quota?:Quota}
function restore(key?:string):Baseline|undefined{
  if(!key)return
  try{
    const value=JSON.parse(localStorage.getItem(key)??'null')
    if(Number.isFinite(value?.amount)&&value.amount>=0&&Number.isFinite(value.spent)&&value.spent>=0)return value
  }catch{ return }
}
export function estimateAvailable(base:Baseline,spent:number){
  return spent<base.spent?undefined:Math.max(0,base.amount-(spent-base.spent))
}

function LiveFunds({provider}:{provider:Provider}){
  const [result,set]=useState<Balance>()
  const [busy,loading]=useState(false)
  const pending=useRef<AbortController|null>(null)
  useEffect(()=>()=>pending.current?.abort(),[])
  async function refresh(){
    if(pending.current)return
    const task=pending.current=new AbortController()
    const signal=AbortSignal.any([task.signal,AbortSignal.timeout(12000)])
    loading(true)
    set(undefined)
    try{
      if(pages)set(await (await import('../models/direct.ts')).balance(provider,signal))
      else{
        const res=await fetch('/api/balance',{method:'POST',headers:{'X-Lume':'1','Content-Type':'application/json'},body:JSON.stringify({provider}),signal})
        if(!res.ok)throw Error()
        set(await res.json())
      }
    }catch{if(!task.signal.aborted)set({status:'unavailable',funds:[]})}
    finally{pending.current=null;loading(false)}
  }
  const errors={
    denied:t('Sem permissão para consultar.','Access denied.','Sin permiso para consultar.'),
    limited:t('Limite de consultas. Tente mais tarde.','Rate limited. Try later.','Demasiadas consultas. Inténtalo más tarde.'),
    uncapped:t('Chave sem teto próprio. Saldo da conta indisponível.','Key has no cap. Account balance unavailable.','Clave sin límite propio. Saldo no disponible.'),
    unavailable:t('Saldo indisponível. Confira a chave ou abra o painel.','Balance unavailable. Check the key or open the dashboard.','Saldo no disponible. Revisa la clave o abre el panel.'),
  }
  return <>
    <button className="funds-check" disabled={busy} onClick={refresh}>{busy?t('Consultando…','Checking…','Consultando…'):result?t('Atualizar','Refresh','Actualizar'):t('Consultar saldo','Check balance','Consultar saldo')}</button>
    <div role="status">
      {result?.funds.map((f,i)=><div className="funds-row" key={i}>
        <span>{f.scope==='account'?t('Saldo da conta','Account balance','Saldo de la cuenta'):t('Restante da chave','Key allowance left','Disponible en la clave')}</span>
        <strong>{f.currency} {f.amount.toLocaleString(locale(),{minimumFractionDigits:2,maximumFractionDigits:6})}</strong>
      </div>)}
      {result && result.status!=='ok' && <small>{errors[result.status]}</small>}
    </div>
  </>
}

export function Available({provider,models,storageId,quota}:AccountProps & {provider:Provider,models:Map<string,Cost>}){
  const key=storageId && 'lume.balance.1.'+provider+'.'+storageId
  const [base,save]=useState(()=>restore(key))
  const [failed,fail]=useState(false)
  const rows=[...models].filter(([id])=>resolveModel(id)?.provider===provider || provider==='openai' && !!(audioMode(id)||specialMode(id)||id.startsWith('gpt-image-')))
  const spent=rows.reduce((sum,[,row])=>sum+row.total,0)
  const left=base && estimateAvailable(base,spent)
  function change(value?:Baseline){
    try{
      if(key){
        if(value)localStorage.setItem(key,JSON.stringify(value))
        else localStorage.removeItem(key)
      }
      save(value)
      fail(false)
    }catch{fail(true)}
  }
  return <section className="funds">
    <div className="funds-row"><b>{providers[provider]} · {t('Disponível','Available','Disponible')}</b>
      <a target="_blank" rel="noreferrer" href={links[provider]}>{t('Painel','Dashboard','Panel')} ↗</a>
    </div>
    {(provider==='deepseek'||provider==='openrouter') && <LiveFunds provider={provider}/>}
    {provider==='groq' && quota && <>
      <small>{t('Cota na resposta','Quota at response','Cuota al responder')} · {new Date(quota.time).toLocaleString(locale())}</small>
      {quota.requests!==undefined && <div className="funds-row">{t('Requisições no dia','Daily requests','Solicitudes del día')}<strong>{number(quota.requests)}</strong></div>}
      {quota.tokens!==undefined && <div className="funds-row">{t('Tokens no minuto','Minute tokens','Tokens del minuto')}<strong>{number(quota.tokens)}</strong></div>}
    </>}
    {provider!=='deepseek' && provider!=='openrouter' && <small>{t('Consulte o saldo oficial no painel do provedor.','Check the provider dashboard for the official balance.','Consulta el saldo oficial en el panel del proveedor.')}</small>}
    {base && <div className="funds-row">{t('Estimativa local','Local estimate','Estimación local')}<strong>{left===undefined?t('Redefinir','Reset','Restablecer'):'≈ '+dollars(left)+' USD'}</strong></div>}
    {base && rows.some(([,row])=>incomplete(row)) && <small className="cost-warning">{t('Gastos parciais. O saldo pode ser menor.','Partial costs. Balance may be lower.','Costos parciales. El saldo puede ser menor.')}</small>}
    {key && <details><summary>{t('Estimar por saldo informado','Estimate from current balance','Estimar con saldo actual')}</summary>
      <small>{t('Informe o saldo atual em USD. Só descontamos novos gastos calculados deste provedor neste chat e aparelho. Atualize após recargas, mudanças de tarifa ou uso externo.','Enter your current balance in USD. Only new calculated costs for this provider in this chat and device count. Update after top-ups, price changes or other usage.','Ingresa el saldo en USD. Solo se descuentan nuevos costos calculados de este proveedor en este chat y dispositivo. Actualiza tras recargas, cambios de tarifa o uso externo.')}</small>
      <form onSubmit={e=>{
        e.preventDefault()
        const field=e.currentTarget.querySelector('input')!
        const amount=field.valueAsNumber
        if(Number.isFinite(amount)&&amount>=0){change({amount,spent});field.value=''}
      }}>
        <input aria-label={t('Saldo atual em USD','Current balance in USD','Saldo actual en USD')} required type="number" placeholder="USD" min="0" step="any" inputMode="decimal"/>
        <button className="primary">{t('Salvar','Save','Guardar')}</button>
        {base && <button type="button" onClick={()=>change()}>{t('Limpar','Clear','Borrar')}</button>}
      </form>
      {failed && <small role="alert">{t('Falha ao salvar.','Save failed.','Error al guardar.')}</small>}
    </details>}
  </section>
}
