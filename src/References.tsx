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
  return <Dialog className="workshop" heading="Referências do VCS" close={close}>
    <small>{busy?'Consultando documentos…':results.length?'Os anexos aprovados ficam no histórico desta conversa.':'Nenhuma referência selecionada.'}</small>
    {status && <p role="status">{status}</p>}
    {results.map((file,i)=><div key={i} className="work-card"><details><summary>{file.name}</summary>
      {file.mime==='text/plain'?<pre>{file.data}</pre>:file.mime==='application/pdf'?<small>PDF completo</small>:
        <img alt={file.name} style={{maxWidth:'100%'}} src={'data:'+file.mime+';base64,'+file.data}/>}</details>
      <button onClick={()=>update(old=>old.filter(x=>x!==file))}>Remover deste envio</button></div>)}
    <div className="buttons"><button onClick={close}>Cancelar</button>
      <button onClick={()=>submit([])}>Enviar sem anexos</button>
      {!!results.length && <button className="primary" disabled={busy} onClick={()=>submit(results)}>Enviar com referências</button>}
    </div>
  </Dialog>
}
