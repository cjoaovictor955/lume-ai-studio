import {t} from './i18n.ts'
import {useEffect,useState} from 'react'
import {Dialog} from './common.tsx'
import {references} from './automation.ts'
import type {Attachment,Settings} from '../shared/types.ts'

export default function References({suffix,settings,query,close,submit}:{
  suffix:string,settings:Settings,query:string,close:()=>void,submit:(files:Attachment[])=>void
}) {
  const [results,update]=useState<Attachment[]>([])
  const [busy,set]=useState(true)
  const [status,message]=useState('')
  useEffect(()=>{
    const cancel=new AbortController()
    references(suffix,settings,query,cancel.signal).then(({files,notes})=>{
      if(!cancel.signal.aborted){update(files);message(notes.join(' · '))}
    }).catch(e=>{if(!cancel.signal.aborted)message(e.message)}).finally(()=>{if(!cancel.signal.aborted)set(false)})
    return ()=>cancel.abort()
  },[suffix,settings,query])
  return <Dialog className="workshop" heading={t('Referências do VCS','VCS references','Referencias del VCS')} close={close}>
    <small>{busy?t('Consultando documentos…','Searching documents…','Consultando documentos…'):results.length?t('Os anexos aprovados ficam no histórico desta conversa.','Approved attachments stay in this chat history.','Los archivos adjuntos aprobados se guardan en el historial de este chat.'):t('Nenhuma referência selecionada.','No references selected.','No se seleccionaron referencias.')}</small>
    {status && <p role="status">{status}</p>}
    {results.map((file,i)=><div key={i} className="work-card"><details><summary>{file.name}</summary>
      {file.mime==='text/plain'?<pre>{file.data}</pre>:file.mime==='application/pdf'?<small>{t('PDF completo','Full PDF','PDF completo')}</small>:
        <img alt={file.name} style={{maxWidth:'100%'}} src={'data:'+file.mime+';base64,'+file.data}/>}</details>
      <button onClick={()=>update(old=>old.filter(x=>x!==file))}>{t('Remover deste envio','Remove from this message','Quitar de este envío')}</button></div>)}
    <div className="buttons"><button onClick={close}>{t('Cancelar','Cancel','Cancelar')}</button>
      <button onClick={()=>submit([])}>{t('Enviar sem anexos','Send without attachments','Enviar sin adjuntos')}</button>
      {!!results.length && <button className="primary" disabled={busy} onClick={()=>submit(results)}>{t('Enviar com referências','Send with references','Enviar con referencias')}</button>}
    </div>
  </Dialog>
}
