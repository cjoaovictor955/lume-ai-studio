import {TextArea} from '../ui/PanelGrip.tsx'
import {useState,useEffect,useRef} from 'react'
import {Dialog} from '../ui/common.tsx'
import {specialMode,specialModels,type SpecialResult,type SpecialRequest} from '../../shared/special.ts'
import type {Expense} from '../../shared/media.ts'
import {t} from '../ui/i18n.ts'
import {pages,readFile} from '../chat/chat.ts'
import {PublicError} from '../../server/transport.ts'

async function request(body:SpecialRequest,signal:AbortSignal):Promise<SpecialResult>{
  if(pages)return (await import('./direct.ts')).directSpecial(body,signal)
  const res=await fetch('/api/special',{method:'POST',signal,redirect:'error',cache:'no-store',
    headers:{'X-Lume':'1','Content-Type':'application/json'},body:JSON.stringify(body)})
  const data=await res.json()
  if(!res.ok)throw new PublicError(data.message)
  return data
}
export default function Special({initial,ready,keys,charge,close}:{initial:string,ready:boolean,keys:()=>void,charge:(cost:Expense)=>void,close:()=>void}){
  const [model,select]=useState(initial)
  const [file,attach]=useState<File>()
  const [busy,wait]=useState(false)
  const [error,fail]=useState('')
  const [result,show]=useState<SpecialResult>()
  const active=useRef<AbortController|undefined>(undefined)
  useEffect(()=>()=>active.current?.abort(),[])
  const mod=specialMode(model)==='moderate'
  async function run(data:FormData){
    if(active.current)return
    const controller=new AbortController()
    active.current=controller
    wait(true);fail('');show(undefined)
    try{
      let image
      if(file && mod){
        if(file.size>10_000_000||!/^image\/(?:png|jpeg|webp)$/.test(file.type))throw new PublicError('PNG, JPEG, WebP · 10 MB')
        const f=await readFile(file)
        image='data:'+f.mime+';base64,'+f.data
      }
      controller.signal.throwIfAborted()
      const out=await request({model,text:String(data.get('text')??''),image,second:String(data.get('second')??''),
        dimensions:data.get('dimensions')?Number(data.get('dimensions')):undefined},AbortSignal.any([controller.signal,AbortSignal.timeout(90000)]))
      if(controller.signal.aborted)return
      if('vector' in out)charge({model,usage:out.usage,finishedAt:Date.now()})
      show(out)
    }catch(e){if(!controller.signal.aborted)fail(e instanceof PublicError?e.message:t('Confira os dados e a conexão.','Check inputs and connection.','Revisa los datos y la conexión.'))}
    finally{active.current=undefined;wait(false)}
  }
  return <Dialog heading={mod?t('Moderação','Moderation','Moderación'):'Embeddings'} close={close}>
    <form className="special-form" onSubmit={e=>{e.preventDefault();void run(new FormData(e.currentTarget))}} onChange={()=>{show(undefined);fail('')}}>
      <select aria-label={t('Modelo','Model','Modelo')} disabled={busy} value={model} onChange={e=>select(e.target.value)}>
        {specialModels.filter(id=>specialMode(id)===specialMode(model)).map(id=><option key={id}>{id}</option>)}
      </select>
      <label className="field">{t('Texto','Text','Texto')}<TextArea slot="Special1" rows={4} required={!mod||!file} name="text" maxLength={60000} disabled={busy}/></label>
      {mod?<label className="field">{t('Imagem opcional','Optional image','Imagen opcional')}<input type="file" disabled={busy} accept="image/png,image/jpeg,image/webp" onChange={e=>attach(e.target.files?.[0])}/></label>:<>
        <label className="field">{t('Comparar com outro texto','Compare with another text','Comparar con otro texto')}<TextArea slot="Special2" rows={3} name="second" maxLength={60000} disabled={busy}/></label>
        {model.startsWith('text-embedding-3-') && <label className="field">{t('Dimensões','Dimensions','Dimensiones')}<input name="dimensions" type="number" min="1" max={model.endsWith('large')?3072:1536} placeholder="Auto" disabled={busy}/></label>}
      </>}
      <small>{t('Somente o conteúdo acima vai para a OpenAI.','Only the content above goes to OpenAI.','Solo se envía el contenido de arriba a OpenAI.')}</small>
      {ready?<button className="primary" disabled={busy}>{busy?'…':mod?t('Analisar','Analyze','Analizar'):t('Gerar vetores','Generate embeddings','Generar vectores')}</button>:
        <button type="button" className="primary" onClick={keys}>{t('Configurar chave OpenAI','Set OpenAI key','Configurar clave OpenAI')}</button>}
    </form>
    {error && <small role="alert">{error}</small>}
    {result && ('flagged' in result?<><strong>{result.flagged?t('Conteúdo sinalizado','Flagged','Contenido marcado'):t('Sem sinalização','Not flagged','Sin alertas')}</strong>
      {result.scores.map(([name,n])=><div key={name} className="row"><span className="space">{name}</span><meter value={n}/>{(n*100).toFixed(2)}%</div>)}</>:<>
        {result.similarity!==undefined && <strong>{t('Similaridade de cosseno','Cosine similarity','Similitud del coseno')} · {result.similarity.toFixed(5)}</strong>}
        <TextArea slot="Special3" readOnly rows={3} aria-label="JSON" value={JSON.stringify(result.vector)}/>
        <a download="embedding.json" href={'data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(result.vector))}>{result.vector.length} · JSON ↓</a>
      </>)}
  </Dialog>
}
