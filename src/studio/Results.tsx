import {type ReactNode,useState,useEffect} from 'react'
import {ArrowUpRight,FilePlus2,Copy,Download,Check,LoaderCircle} from 'lucide-react'
import {Formatted} from '../chat/Transcript.tsx'
import {locale,t} from '../ui/i18n.ts'
import type {Report} from './team.ts'

function exportReport(report:Report,labels:Record<string,string>){
  const body=report.rows.map(r=>['## '+r.name+' · '+r.model+' · '+r.round+' · '+labels[r.status],r.text,...r.events].join('\n\n'))
  const url=URL.createObjectURL(new Blob([[report.task,...body].join('\n\n')],{type:'text/markdown;charset=utf-8'}))
  const a=document.createElement('a')
  a.href=url
  a.download='Lume-'+report.created+'.md'
  // Android intercepts downloads through a document click listener.
  a.hidden=true
  document.body.append(a)
  try{a.click()}
  finally{
    a.remove()
    setTimeout(()=>URL.revokeObjectURL(url),2000)
  }
}

export function Results({report,running,send,preview,source}:{source?:(name:string,text:string)=>void,report:Report,running:boolean,send:(text:string)=>void,preview?:(i:number)=>ReactNode}){
  const [copied,set]=useState<number>()
  const labels={
    running:t('Gerando','Generating','Generando'),done:t('Concluído','Done','Completado'),
    waiting:t('Na fila','Queued','En cola'),skipped:t('Dependência incompleta','Incomplete dependency','Dependencia incompleta'),
    cancelled:t('Cancelado','Cancelled','Cancelado'),error:t('Falha','Failed','Error')
  }
  const calls=report.rows.reduce((a,b)=>a+b.calls,0)
  const done=report.rows.filter(r=>r.status==='done').length
  const total=report.rows.length
  useEffect(()=>{
    if(!running||!total||location.origin==='https://lume.invalid')return
    const previous=document.title
    const progress=done+'/'+total+' · '+previous
    document.title=progress
    return ()=>{if(document.title===progress)document.title=previous}
  },[running,done,total])
  const title=t('Execução','Run','Ejecución')
  return <div className="desk-report" tabIndex={-1} role="region" aria-label={title}>
    <div className="desk-line">
      <strong>{title}</strong>
      <small role="status">{done}/{total} · {calls} {calls===1?t('chamada','call','llamada'):t('chamadas','calls','llamadas')}</small>
      <button disabled={running} onClick={()=>exportReport(report,labels)}><Download size={15}/> .md</button>
    </div>
    <details><summary>{new Date(report.created).toLocaleString()} · {report.task.slice(0,55)}</summary><pre>{report.task}</pre></details>
    {report.rows.map((r,i)=><article key={i}>
      <div className="desk-line">
        <strong>{r.name}</strong>
        <small>{r.model} · R{r.round}</small>
        <span data-status={r.status}>{r.status==='running'&&<LoaderCircle size={14}/>} {labels[r.status]}</span>
      </div>
      {r.text&&<Formatted text={r.text} stream={r.status==='running'} locale={locale()}/>}
      {preview?.(i)}
      {r.events.length>0&&<details open={r.status==='error'}><summary>{t('Atividade','Activity','Actividad')} · {r.events.length}</summary>
        {r.events.map((e,j)=><p key={j}>{e}</p>)}</details>}
      {r.measured>0&&<small>{r.measured<r.calls?'≈ ':''}{t('Entrada','Input','Entrada')} {r.input} · Cache {r.cached} · {t('Saída','Output','Salida')} {r.output}</small>}
      {!!r.text&&!running&&<div className="desk-actions">
        <button onClick={async()=>{try{await navigator.clipboard.writeText(r.text);set(i)}catch{set(-1)}}}>
          {copied===i?<Check size={15}/>:<Copy size={15}/>}{t('Copiar','Copy','Copiar')}</button>
        {source&&r.status==='done'&&<button onClick={()=>source(r.name,r.text)}><FilePlus2 size={15}/>{t('Usar como fonte','Use as source','Usar como fuente')}</button>}
        <button onClick={()=>send(r.text)}>{t('Novo chat','New chat','Nuevo chat')}<ArrowUpRight size={15}/></button>
      </div>}
    </article>)}
    {copied===-1&&<p role="alert">{t('Selecione o texto para copiar.','Select the text to copy.','Selecciona el texto para copiar.')}</p>}
  </div>
}
