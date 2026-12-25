import {useEffect,useRef,useState} from 'react'
import {Search,Square} from 'lucide-react'
import {estimate,number} from '../chat/chat.ts'
import {t} from '../ui/i18n.ts'
import type {Doc} from './extensions.ts'
import {probeDocuments,termsFor} from './vcsSearch.ts'
import {fold} from '../history/versions.ts'

const saved=new Map<string,File>()
type Results=Awaited<ReturnType<typeof probeDocuments>>
export function DocumentProbe({suffix,docs,pending=saved,active=true,initial='',useExcerpt,excerptLabel,onQuery}:{
  suffix:string,docs:Doc[],pending?:ReadonlyMap<string,File>,active?:boolean,initial?:string,useExcerpt?:(text:string)=>void,excerptLabel?:string,onQuery?:(query:string)=>void
}) {
  const [query,search]=useState(initial)
  const [result,show]=useState<Results>()
  const [processed,progress]=useState<number>()
  const [error,fail]=useState(false)
  const request=useRef<AbortController|null>(null)
  const busy=processed!==undefined
  const terms=termsFor(query)
  const allowed=terms.length>0
  function stop(){
    request.current?.abort()
    request.current=null
    progress(undefined)
  }
  useEffect(()=>{
    show(undefined);fail(false)
  },[docs,pending])
  useEffect(()=>{
    progress(undefined)
    return ()=>{request.current?.abort();request.current=null}
  },[active,docs,pending])
  async function run(){
    if(!active || !allowed || request.current)return
    const controller=new AbortController()
    request.current=controller
    progress(0);show(undefined);fail(false)
    try{
      const response=await probeDocuments(suffix,docs,pending,query,controller.signal,progress)
      if(!controller.signal.aborted)show(response)
    }catch{
      if(!controller.signal.aborted)fail(true)
    }finally{
      if(request.current===controller){request.current=null;progress(undefined)}
    }
  }
  return <div className="vcs-probe">
    <small>{t('Teste uma busca local em textos e PDFs. Nada é enviado à IA.',
      'Try a local search in text and PDFs. Nothing is sent to AI.',
      'Prueba la búsqueda local en textos y PDF. No se envía nada a la IA.')}</small>
    <div className="vcs-query">
      <input type="search" aria-label={t('Pesquisar nos documentos','Search documents','Buscar en documentos')}
        placeholder={t('Palavra ou pergunta','Keyword or question','Palabra o pregunta')}
        value={query} readOnly={busy} onChange={e=>{search(e.target.value);onQuery?.(e.target.value);show(undefined);fail(false)}}
        onKeyDown={e=>{if(e.key==='Enter' && !e.nativeEvent.isComposing){e.preventDefault();void run()}}}/>
      <button type="button" disabled={!busy&&!allowed} onClick={()=>busy?stop():void run()}>
        {busy?<><Square size={14}/>{t('Parar','Stop','Detener')}</>:<><Search size={15}/>{t('Buscar','Search','Buscar')}</>}
      </button>
    </div>
    {query.trim() && !allowed && <small>{t('Use pelo menos duas letras ou números.','Use at least two letters or digits.','Usa al menos dos letras o números.')}</small>}
    {busy && <small role="status">{processed} / {docs.length} {t('arquivos','files','archivos')}</small>}
    {error && <small role="alert">{t('Falha na busca local. Tente novamente.','Local search failed. Try again.','Falló la búsqueda local. Vuelve a intentarlo.')}</small>}
    {result && <>
      <small role="status">
        {result.matches?t('Fontes encontradas','Sources found','Fuentes encontradas')+' · '+result.hits.length+' / '+result.matches:
          t('Sem trechos correspondentes.','No matching passages.','Sin fragmentos coincidentes.')}
        {!!result.missing && ' · '+t('Ausentes','Missing','Ausentes')+' '+result.missing}
        {!!result.images && ' · '+t('Imagens ignoradas','Images skipped','Imágenes omitidas')+' '+result.images}
        {!!result.failed && ' · '+t('Falhas de leitura','Read errors','Errores de lectura')+' '+result.failed}
      </small>
      {result.hits.map((hit,i)=><details key={i}>
        <summary>{hit.name} <small>{hit.score}/{terms.length} {t('termos','terms','términos')} · ≈ {number(estimate(hit.text))} tokens</small></summary>
        <pre className="vcs-readout" tabIndex={0}>{hit.text.split(/([\p{L}\p{M}\d_-]+)/u).map((part,index)=>{
          if(index%2===0)return part
          const word=fold(part)
          return terms.some(term=>word.includes(term))?<mark key={index}>{part}</mark>:part
        })}</pre>
        {useExcerpt && <button type="button" className="vcs-insert" onClick={()=>useExcerpt(hit.name+'\n\n'+hit.text)}>
          {excerptLabel??t('Adicionar ao resultado','Add to result','Añadir al resultado')}
        </button>}
      </details>)}
    </>}
  </div>
}
