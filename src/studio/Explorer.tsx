import {useDeferredValue,useEffect,useMemo,useRef,useState} from 'react'
import {ChevronLeft,ChevronRight,FileCode2,Files,FolderOpen,Plus,Search,X} from 'lucide-react'
import type {ProjectIndex} from '../../native/generated/logic.js'
import {logic} from '../platform/logic.ts'
import {installer} from '../platform/Downloads.tsx'
import {IconButton} from '../ui/common.tsx'
import {t} from '../ui/i18n.ts'
import {ProjectWelcome} from './CodeStart.tsx'
import './explorer.css'

type Source={path:string,language:string}
type Project={id:number,files:Source[],index:ProjectIndex,skipped:number}
type Props={onContext:(text:string)=>void}

function Preview({project,id,hit,onContext}:Props & {project:Project,id:number,hit:number}){
  const {index,files}=project
  const {path,language}=files[id]
  const [total,pages,initial,rows]=useMemo(()=>index.layout(id,hit),[index,id,hit])
  const [page,turn]=useState(initial)
  const [from,start]=useState('1')
  const [to,end]=useState(String(total))
  const first=Number(from),last=Number(to)
  const range=index.selection(id,first,last)
  const valid=range!==logic().ProjectRange.Invalid
  const whole=range===logic().ProjectRange.Whole
  const lines=useMemo(()=>index.preview(id,page),[index,id,page])
  const viewer=useRef<HTMLPreElement>(null)
  useEffect(()=>{
    const pre=viewer.current
    if(pre)pre.scrollTo(0,pre.querySelector<HTMLElement>('[data-hit=true]')?.offsetTop??0)
  },[hit,page])
  function add(){
    const snippet=index.snippet(id,first,last)
    if(snippet!==undefined)onContext(snippet)
  }
  return <div className="xp-preview">
    <div className="xp-file"><strong title={path}>{path}</strong><small>{language}</small></div>
    <pre ref={viewer} tabIndex={0} aria-label={path}>{lines.map((line,i)=>{
      const n=page*rows+i+1
      return <span key={n} data-hit={n===hit} data-selected={valid&&!whole&&n>=first&&n<=last}>
        <button type="button" aria-label={t('Selecionar linha ','Select line ','Seleccionar línea ')+n}
          onClick={e=>{
            const [lo,hi]=index.pick(id,first,n,e.shiftKey)
            start(String(lo));end(String(hi))
          }}>{n}</button>{line}{i<lines.length-1?'\n':''}
      </span>
    })}</pre>
    {pages>1&&<div className="xp-paging">
      <IconButton label={t('Página anterior','Previous page','Página anterior')} disabled={!page} onClick={()=>turn(page-1)}><ChevronLeft/></IconButton>
      {page+1} / {pages}
      <IconButton label={t('Próxima página','Next page','Página siguiente')} disabled={page===pages-1} onClick={()=>turn(page+1)}><ChevronRight/></IconButton>
    </div>}
    <div className="xp-range">
      {t('Linhas','Lines','Líneas')}
      <input type="number" aria-label={t('Linha inicial','First line','Línea inicial')} min={1} max={total} value={from} onChange={e=>start(e.target.value)}/>
      –
      <input type="number" aria-label={t('Linha final','Last line','Línea final')} min={1} max={total} value={to} onChange={e=>end(e.target.value)}/>
      <button type="button" disabled={whole} onClick={()=>{start('1');end(String(total))}}>{t('Tudo','All','Todo')}</button>
    </div>
    {!valid&&<small role="alert">{t('Intervalo inválido','Invalid range','Intervalo no válido')} (1–{total})</small>}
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
      {current&&<Preview key={current.id+':'+current.hit} project={project} id={current.id} hit={current.hit} onContext={onContext}/>}
    </div>
  </>
}

export function Explorer({onContext,work}:Props & {work?:boolean}){
  // Android's native chooser opens documents, not a directory tree.
  const directories=!(location.origin==='https://lume.invalid'&&installer==='apk')
  const folder=useRef<HTMLInputElement>(null)
  const files=useRef<HTMLInputElement>(null)
  const task=useRef<AbortController>(undefined)
  const [project,show]=useState<Project>()
  const [busy,loading]=useState(false)
  const [dragging,hover]=useState(false)
  const [error,report]=useState<'read'|'drop'>()
  useEffect(()=>()=>task.current?.abort(),[])
  useEffect(()=>()=>project?.index.free(),[project])

  async function open(list:FileList|File[]|null,input?:HTMLInputElement){
    if(!list?.length||busy||task.current)return
    const controller=new AbortController()
    task.current=controller
    controller.signal.addEventListener('abort',()=>{
      if(input)input.value=''
      task.current=undefined
    },{once:true})
    loading(true)
    report(undefined)
    let index:ProjectIndex|undefined
    try{
      const {ProjectIndex,ProjectRead}=logic()
      index=new ProjectIndex()
      const accepted:Source[]=[]
      for(const file of list){
        if(controller.signal.aborted)return
        const path=file.webkitRelativePath||file.name
        const plan=index.plan_read(path,file.size)
        if(plan===ProjectRead.Stop)break
        if(plan===ProjectRead.Skip)continue
        let bytes:Uint8Array
        try{ bytes=new Uint8Array(await file.arrayBuffer()) }
        catch{ continue } // Unreadable files contribute to the skipped count.
        if(controller.signal.aborted)return
        const language=index.insert_bytes(path,bytes)
        if(language)accepted.push({path,language})
      }
      if(controller.signal.aborted)return
      if(!accepted.length){report('read');return}
      show({id:(project?.id??0)+1,index,files:accepted,skipped:list.length-accepted.length})
      index=undefined // Ownership passes to the displayed project.
    }catch{if(!controller.signal.aborted)report('read')}
    finally{
      index?.free()
      if(!controller.signal.aborted){
        if(input)input.value=''
        task.current=undefined
        loading(false)
      }
    }
  }

  return <section className="xp" aria-label={t('Projeto local','Local project','Proyecto local')}
    data-dragging={dragging||undefined}
    onDragOver={e=>{
      if(!e.dataTransfer.types.includes('Files'))return
      e.preventDefault()
      e.dataTransfer.dropEffect=busy?'none':'copy'
      hover(!busy)
    }}
    onDragLeave={e=>{
      if(!(e.relatedTarget instanceof Node&&e.currentTarget.contains(e.relatedTarget)))hover(false)
    }}
    onDrop={e=>{
      const data=e.dataTransfer
      hover(false)
      if(!data.types.includes('Files'))return
      e.preventDefault()
      if(busy)return
      if(!data.files.length||Array.from(data.items).some(item=>item.kind!=='file'||item.webkitGetAsEntry?.()?.isDirectory)){
        report('drop')
        return
      }
      // The browser protects the drag data store as soon as this handler returns.
      void open(Array.from(data.files))
    }}>
    {directories&&<input hidden type="file" ref={folder} multiple webkitdirectory="" onChange={e=>void open(e.currentTarget.files,e.currentTarget)}/>}
    <input hidden type="file" ref={files} multiple onChange={e=>void open(e.currentTarget.files,e.currentTarget)}/>
    {!project&&!busy&&!work&&<ProjectWelcome/>}
    <div className="xp-actions">
      {directories&&<button type="button" disabled={busy} onClick={()=>folder.current?.click()}><FolderOpen/>{t('Abrir pasta','Open folder','Abrir carpeta')}</button>}
      <button type="button" disabled={busy} onClick={()=>files.current?.click()}><Files/>{t('Arquivos','Files','Archivos')}</button>
      {(project||busy)&&<IconButton label={busy?t('Cancelar','Cancel','Cancelar'):t('Fechar projeto','Close project','Cerrar proyecto')}
        onClick={()=>{if(busy){task.current?.abort();loading(false)}else show(undefined);report(undefined)}}><X/></IconButton>}
    </div>
    {busy&&<small role="status">{t('Lendo arquivos locais…','Reading local files…','Leyendo archivos locales…')}</small>}
    {error==='drop'&&<small role="alert">{t('Arraste somente arquivos, sem pastas ou texto.',
      'Drop only files, without folders or text.','Arrastra solo archivos, sin carpetas ni texto.')}</small>}
    {error==='read'&&<small role="alert">{t('Nenhum arquivo pôde ser aberto. Tente outro projeto UTF-8.',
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
