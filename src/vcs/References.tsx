import {t} from '../ui/i18n.ts'
import {useEffect,useState} from 'react'
import {Dialog,data} from '../ui/common.tsx'
import {estimate,number} from '../chat/chat.ts'
import {references} from './automation.ts'
import type {Attachment,Settings} from '../../shared/types.ts'

export default function References({suffix,settings,query,room,bytes,close,submit}:{
  room:number,bytes:number,
  suffix:string,settings:Settings,query:string,close:()=>void,submit:(files:Attachment[])=>void
}) {
  const [results,update]=useState<Attachment[]>([])
  const [excluded,exclude]=useState(new Set<number>())
  const [busy,set]=useState(true)
  const [status,message]=useState('')
  const selected=results.filter((_,i)=>!excluded.has(i))
  useEffect(()=>{
    const cancel=new AbortController()
    set(true);update([]);exclude(new Set());message('')
    references(suffix,settings,query,cancel.signal,room,bytes).then(({files,notes})=>{
      if(!cancel.signal.aborted){update(files);message(notes.join(' · '))}
    }).catch(e=>{if(!cancel.signal.aborted)message(e.message)}).finally(()=>{if(!cancel.signal.aborted)set(false)})
    return ()=>cancel.abort()
  },[suffix,settings,query,room,bytes])
  return <Dialog className="workshop" heading={t('Referências do VCS','VCS references','Referencias del VCS')} close={close}>
    <small role="status">{busy?t('Consultando documentos…','Searching documents…','Consultando documentos…'):results.length?t('Os anexos aprovados ficam no histórico desta conversa.','Approved attachments stay in this chat history.','Los archivos adjuntos aprobados se guardan en el historial de este chat.'):t('Nenhuma referência selecionada.','No references selected.','No se seleccionaron referencias.')}</small>
    {status && <p role="status" className="reference-note">{status}</p>}
    {!!results.length && <div className="row reference-count">
      <span role="status">{selected.length} / {results.length} · ≈ {number(estimate('',selected))} tokens</span>
      {results.length>1 && <button onClick={()=>exclude(excluded.size?new Set():new Set(results.keys()))}>
        {excluded.size?t('Marcar todas','Select all','Seleccionar todas'):t('Desmarcar todas','Deselect all','Deseleccionar todas')}
      </button>}
    </div>}
    {results.map((file,i)=><div key={i} className="work-card reference-choice">
      <label><input type="checkbox" checked={!excluded.has(i)}
        aria-label={t('Incluir referência','Include reference','Incluir referencia')+' '+(i+1)+' · '+file.name}
        onChange={()=>exclude(previous=>{
          const next=new Set(previous)
          if(!next.delete(i))next.add(i)
          return next
        })}/></label>
      <details><summary>{file.name}</summary>
      {file.mime==='text/plain'?<pre>{file.data}</pre>:file.mime==='application/pdf'?<small>{t('PDF completo','Full PDF','PDF completo')}</small>:
        <img alt={file.name} loading="lazy" style={{maxWidth:'100%'}} src={data(file)}/>}</details>
    </div>)}
    <div className="buttons sticky-actions"><button onClick={close}>{t('Cancelar','Cancel','Cancelar')}</button>
      <button onClick={()=>submit([])}>{t('Enviar sem referências','Send without references','Enviar sin referencias')}</button>
      {!!results.length && <button className="primary" disabled={busy || !selected.length} onClick={()=>submit(selected)}>{t('Enviar com referências','Send with references','Enviar con referencias')}</button>}
    </div>
  </Dialog>
}
