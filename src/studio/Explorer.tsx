import {useDeferredValue,useEffect,useMemo,useRef,useState} from 'react'
import {ChevronLeft,ChevronRight,FileCode2,Files,FolderOpen,Plus,Search,X} from 'lucide-react'
import type {ProjectIndex} from '../../native/generated/logic.js'
import {logic} from '../platform/logic.ts'
import {installer} from '../platform/Downloads.tsx'
import {IconButton} from '../ui/common.tsx'
import {t} from '../ui/i18n.ts'
import './explorer.css'

type Source={path:string,language:string,text:string}
type Project={id:number,files:Source[],index:ProjectIndex,skipped:number}
type Props={onContext:(text:string)=>void}
const rows=100

function Preview({file,hit,onContext}:Props & {file:Source,hit:number}){
  const {text,path,language}=file
  const pages=useMemo(()=>logic().code_pages(text,rows),[text])
  const [page,turn]=useState(Math.floor(Math.max(0,hit-1)/rows))
  const [from,start]=useState('1')
  const [to,end]=useState(String(pages[0]))
  const first=Number(from),last=Number(to)
  const valid=Number.isInteger(first)&&Number.isInteger(last)&&first>=1&&last<=pages[0]&&first<=last
  const whole=first===1&&last===pages[0]
  const lines=useMemo(()=>text.slice(pages[page+1],pages[page+2]).replace(/\n$/,'').split('\n'),[text,pages,page])
  const viewer=useRef<HTMLPreElement>(null)
  useEffect(()=>{
    const pre=viewer.current
    if(pre)pre.scrollTo(0,pre.querySelector<HTMLElement>('[data-hit=true]')?.offsetTop??0)
  },[hit,page])
  function add(){
    if(!valid)return
    // Only slice the requested pages. A file may have a million short lines.
    const firstPage=Math.floor((first-1)/rows),lastPage=Math.floor((last-1)/rows)
    function offset(line:number,at:number){
      let pos=pages[at+1]
      for(let i=at*rows+1;i<line;i++)pos=text.indexOf('\n',pos)+1
      return pos
    }
    const source=whole?text:text.slice(offset(first,firstPage),last===pages[0]?text.length:offset(last+1,lastPage))
    onContext(JSON.stringify(path)+' · '+language+' · L'+first+'–'+last+'\n'+source)
  }
  return <div className="xp-preview">
    <div className="xp-file"><strong title={path}>{path}</strong><small>{language}</small></div>
    <pre ref={viewer} tabIndex={0} aria-label={path}>{lines.map((line,i)=>{
      const n=page*rows+i+1
      return <span key={n} data-hit={n===hit} data-selected={valid&&!whole&&n>=first&&n<=last}>
        <button type="button" aria-label={t('Selecionar linha ','Select line ','Seleccionar línea ')+n}
          onClick={e=>{
            if(e.shiftKey&&first>=1){start(String(Math.min(first,n)));end(String(Math.max(first,n)))}
            else {start(String(n));end(String(n))}
          }}>{n}</button>{line}{i<lines.length-1?'\n':''}
      </span>
    })}</pre>
    {pages.length>2&&<div className="xp-paging">
      <IconButton label={t('Página anterior','Previous page','Página anterior')} disabled={!page} onClick={()=>turn(page-1)}><ChevronLeft/></IconButton>
      {page+1} / {pages.length-1}
      <IconButton label={t('Próxima página','Next page','Página siguiente')} disabled={page===pages.length-2} onClick={()=>turn(page+1)}><ChevronRight/></IconButton>
    </div>}
    <div className="xp-range">
      {t('Linhas','Lines','Líneas')}
      <input type="number" aria-label={t('Linha inicial','First line','Línea inicial')} min={1} max={pages[0]} value={from} onChange={e=>start(e.target.value)}/>
      –
      <input type="number" aria-label={t('Linha final','Last line','Línea final')} min={1} max={pages[0]} value={to} onChange={e=>end(e.target.value)}/>
      <button type="button" disabled={whole} onClick={()=>{start('1');end(String(pages[0]))}}>{t('Tudo','All','Todo')}</button>
    </div>
    {!valid&&<small role="alert">{t('Intervalo inválido','Invalid range','Intervalo no válido')} (1–{pages[0]})</small>}
    <button type="button" className="xp-add" disabled={!valid} onClick={add}><Plus/>
      {whole?t('Incluir arquivo no contexto','Add file to context','Añadir archivo al contexto'):
        t('Incluir trecho no contexto','Add selection to context','Añadir fragmento al contexto')}
    </button>
  </div>
}

function Results({project,onContext}:Props & {project:Project}){
  const [query,search]=useState('')
  const [active,select]=useState<number>()
  const term=useDeferredValue(query)
  const hits=useMemo(()=>project.index.search(term),[project,term])
  const matches=[]
  for(let i=0;i<hits.length;i+=2)matches.push({id:hits[i],hit:hits[i+1]})
  const current=matches.find(row=>row.id===active)??matches[0]
  const find=t('Buscar nome ou código','Find name or code','Buscar nombre o código')
  return <>
    <label className="xp-search"><Search/>
      <input type="search" aria-label={find} value={query} placeholder={find} maxLength={256}
        onChange={e=>{search(e.target.value);select(undefined)}}/>
      <small role="status">{matches.length}/{project.files.length}</small>
    </label>
    <div className="xp-body" aria-busy={query!==term}>
      <div className="xp-list">
        {!matches.length&&<small>{t('Nada encontrado','No matches','Sin resultados')}</small>}
        {matches.map(({id,hit})=>{
          const {path}=project.files[id]
          return <button type="button" key={id} aria-pressed={current.id===id} title={path} onClick={()=>select(id)}>
            <FileCode2/><span>{path}</span>{hit>0&&<small>L{hit}</small>}
          </button>
        })}
      </div>
      {current&&<Preview key={current.id+':'+current.hit} file={project.files[current.id]} hit={current.hit} onContext={onContext}/>}
    </div>
  </>
}

export function Explorer({onContext}:Props){
  // Android's native chooser opens documents, not a directory tree.
  const directories=!(location.origin==='https://lume.invalid'&&installer==='apk')
  const folder=useRef<HTMLInputElement>(null)
  const files=useRef<HTMLInputElement>(null)
  const task=useRef<AbortController>(undefined)
  const [project,show]=useState<Project>()
  const [busy,loading]=useState(false)
  const [error,report]=useState(false)
  useEffect(()=>()=>task.current?.abort(),[])
  useEffect(()=>()=>project?.index.free(),[project])

  async function open(input:HTMLInputElement){
    const list=input.files
    if(!list?.length||busy)return
    const controller=new AbortController()
    task.current=controller
    controller.signal.addEventListener('abort',()=>{input.value=''}, {once:true})
    loading(true)
    report(false)
    let index:ProjectIndex|undefined
    try{
      index=new (logic().ProjectIndex)()
      const accepted:Source[]=[]
      const decoder=new TextDecoder('utf-8',{fatal:true})
      let bytes=0
      // Bound attempts too, even when all candidates are rejected after reading.
      for(let i=0;i<Math.min(list.length,50000)&&accepted.length<512;i++){
        if(controller.signal.aborted)return
        const file=list[i],path=file.webkitRelativePath||file.name
        if(!index.accepts(path,file.size))continue
        bytes+=file.size
        if(bytes>24*1024*1024)break
        let text:string
        try{ text=decoder.decode(await file.arrayBuffer()).replace(/\r\n?/g,'\n') }
        catch{ continue } // Unreadable files contribute to the skipped count.
        if(controller.signal.aborted)return
        const language=index.insert(path,text)
        if(language)accepted.push({path,text,language})
      }
      if(!accepted.length){report(true);return}
      show({id:(project?.id??0)+1,index,files:accepted,skipped:list.length-accepted.length})
      index=undefined // Ownership passes to the displayed project.
    }catch{if(!controller.signal.aborted)report(true)}
    finally{
      index?.free()
      if(!controller.signal.aborted){
        input.value=''
        task.current=undefined
        loading(false)
      }
    }
  }

  return <section className="xp" aria-label={t('Projeto local','Local project','Proyecto local')}>
    {directories&&<input hidden type="file" ref={folder} multiple webkitdirectory="" onChange={e=>void open(e.currentTarget)}/>}
    <input hidden type="file" ref={files} multiple onChange={e=>void open(e.currentTarget)}/>
    <div className="xp-actions">
      {directories&&<button type="button" disabled={busy} onClick={()=>folder.current?.click()}><FolderOpen/>{t('Abrir pasta','Open folder','Abrir carpeta')}</button>}
      <button type="button" disabled={busy} onClick={()=>files.current?.click()}><Files/>{t('Arquivos','Files','Archivos')}</button>
      {(project||busy)&&<IconButton label={busy?t('Cancelar','Cancel','Cancelar'):t('Fechar projeto','Close project','Cerrar proyecto')}
        onClick={()=>{if(busy){task.current?.abort();loading(false)}else show(undefined);report(false)}}><X/></IconButton>}
    </div>
    {busy&&<small role="status">{t('Lendo arquivos locais…','Reading local files…','Leyendo archivos locales…')}</small>}
    {error&&<small role="alert">{t('Nenhum arquivo pôde ser aberto. Tente outro projeto UTF-8.',
      'Could not open any files. Try another UTF-8 project.','No se pudo abrir ningún archivo. Prueba otro proyecto UTF-8.')}</small>}
    {project&&<Results key={project.id} project={project} onContext={onContext}/>}
    {!!project?.skipped&&<small role="status">{project.skipped} {t('ignorados por formato, filtro ou limite.',
      'skipped due to format, filters or limits.','omitidos por formato, filtro o límite.')}</small>}
    <small>{project?t('Revise dados privados antes de incluir.','Check for private data before adding.','Revisa los datos privados antes de añadir.'):
      t('A leitura é local. Só o que você incluir entra no contexto.','Files stay local. Only what you add enters the context.',
        'Lectura local. Solo lo que añadas entrará en el contexto.')}</small>
    <small>UTF-8 · 512 {t('arquivos','files','archivos')} · 1 MiB/{t('arquivo','file','archivo')} · 12 MiB {t('no total','total','en total')}</small>
  </section>
}
