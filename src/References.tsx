import {useEffect,useState} from 'react'
import {Dialog} from './common.tsx'
import {documentFile,list,passages,type Doc} from './extensions.ts'
import type {Attachment} from '../shared/types.ts'

export default function References({suffix,id,query,close,submit}:{
  suffix:string,id:string,query:string,close:()=>void,submit:(files:Attachment[])=>void
}) {
  const [results,update]=useState<Attachment[]>([])
  const [busy,set]=useState(true)
  const [status,message]=useState('')
  useEffect(()=>{
    const cancel=new AbortController()
    async function search() {
      const failed:string[]=[]
      const target=list<{id:string,docs:Doc[]}>('lume.vcs.1'+suffix).find(a=>a.id===id)
      if(!target) throw Error('VCS ausente. Abra a Oficina e confira os documentos.')
      for(const doc of target.docs) {
        cancel.signal.throwIfAborted()
        try {
          const file=await documentFile(suffix,doc.id)
          if(!file || file.type==='application/pdf' || file.type.startsWith('image/')) {
            failed.push(doc.name);continue
          }
          const matches=await passages(file,query,cancel.signal)
          cancel.signal.throwIfAborted()
          if(matches.length) update(old=>[...old,{mime:'text/plain',name:doc.name,data:matches.join('\n\n…\n\n')}])
        } catch{cancel.signal.throwIfAborted();failed.push(doc.name)}
      }
      if(failed.length) message('Verifique os arquivos locais ou anexe manualmente — '+failed.join(', '))
    }
    search().catch(e=>{if(!cancel.signal.aborted)message(e.message)}).finally(()=>{if(!cancel.signal.aborted)set(false)})
    return ()=>cancel.abort()
  },[suffix,id,query])
  return <Dialog className="workshop" heading="Referências do VCS" close={close}>
    <small>{busy?'Procurando trechos nos textos deste aparelho…':results.length?'Os trechos selecionados vão como anexos da pergunta e ficam no histórico.':'Nenhum trecho selecionado.'}</small>
    {status && <p role="status">{status}</p>}
    {results.map((file,i)=><div key={i} className="work-card"><details><summary>{file.name}</summary><pre>{file.data}</pre></details>
      <button onClick={()=>update(old=>old.filter(x=>x!==file))}>Remover deste envio</button></div>)}
    <div className="buttons"><button onClick={close}>Cancelar</button>
      <button onClick={()=>submit([])}>Enviar sem trechos</button>
      {!!results.length && <button className="primary" disabled={busy} onClick={()=>submit(results)}>Enviar com trechos</button>}
    </div>
  </Dialog>
}
