import {t} from '../ui/i18n.ts'
import {useEffect,useRef,useState} from 'react'
import {CloudCheck,FileImage,FileText,FileUp,HardDrive,LoaderCircle,X} from 'lucide-react'
import {acceptFiles} from '../chat/chat.ts'
import {IconButton} from '../ui/common.tsx'
import {documentMark,documentFile,type Doc} from './extensions.ts'

export function PickFiles({accept,label,more,multiple,add}:{
  accept:string,label:string,more:string,multiple?:boolean,add:(files:File[])=>void
}) {
  const input=useRef<HTMLInputElement>(null)
  const [over,hover]=useState(false)
  return <>
    <button type="button" aria-label={label} className={'drop-files'+(over?' over':'')}
      onDragOver={e=>{e.preventDefault();hover(true)}} onDragLeave={()=>hover(false)}
      onDrop={e=>{e.preventDefault();hover(false);const files=Array.from(e.dataTransfer.files);if(files.length)add(multiple?files:files.slice(0,1))}}
      onClick={()=>input.current?.click()}>
      <FileUp size={21}/><span>{over?t('Solte aqui','Drop here','Suelta aquí'):label}<small>{more}</small></span>
    </button>
    <input ref={input} hidden type="file" accept={accept} multiple={multiple} onChange={e=>{
      const files=Array.from(e.target.files??[])
      if(files.length)add(files)
      e.target.value=''
    }}/>
  </>
}
function statusLabel(status:string){
  switch(status){
    case 'Pronto para salvar':return t(status,'Ready to save','Listo para guardar')
    case 'Verificando…':return t(status,'Checking…','Verificando…')
    case 'Aguardando arquivo':return t(status,'Waiting for file','Esperando el archivo')
    case 'Neste aparelho':return t(status,'On this device','En este dispositivo')
    case 'Sincronizado':return t(status,'Synced','Sincronizado')
    case 'Aguardando Drive':return t(status,'Waiting for Drive','Esperando a Drive')
    case 'Erro de leitura':return t(status,'Read error','Error de lectura')
    default:return status
  }
}
function FileRow({suffix,doc,staged,remove}:{suffix:string,doc:Doc,staged?:File,remove:()=>void}) {
  const [state,set]=useState({size:doc.size,status:staged?'Pronto para salvar':'Verificando…'})
  useEffect(()=>{
    if(staged)return
    let active=true
    const check=()=>documentFile(suffix,doc.id).then(file=>{
      if(active)set({size:file?.size,status:!file?'Aguardando arquivo':!suffix?'Neste aparelho':
        localStorage.getItem(documentMark(suffix,doc.id))===String(file.size)?'Sincronizado':'Aguardando Drive'})
    }).catch(()=>{if(active)set({size:doc.size,status:'Erro de leitura'})})
    void check()
    window.addEventListener('lume-synced',check)
    return ()=>{active=false;window.removeEventListener('lume-synced',check)}
  },[suffix,doc.id,doc.size,staged])
  const Graphic=/\.(png|jpe?g|webp)$/i.test(doc.name)?FileImage:FileText
  const Cloud=state.status==='Sincronizado'?CloudCheck:state.status.startsWith('Aguardando')?LoaderCircle:HardDrive
  return <div className="file-row"><Graphic size={19}/><div><strong data-hint={doc.name}>{doc.name}</strong>
    <small><Cloud size={12}/>{statusLabel(state.status)}{!!state.size && ' · '+(state.size>1048576?(state.size/1048576).toFixed(1)+' MB':Math.ceil(state.size/1024)+' KB')}</small></div>
    <IconButton label={t('Remover ','Remove ','Quitar ')+doc.name} onClick={remove}><X size={16}/></IconButton></div>
}
export function Documents({suffix,docs,pending,change,fail}:{
  suffix:string,docs:Doc[],pending:Map<string,File>,change:(docs:Doc[],pending:Map<string,File>)=>void,fail:(s:string)=>void
}) {
  return <>
    <PickFiles accept={acceptFiles} multiple label={t('Adicionar documentos','Add documents','Añadir documentos')} more={t('PDF, imagens, textos e código · Toque ou arraste','PDFs, images, text and code · Tap or drag','PDF, imágenes, texto y código · Toca o arrastra')} add={files=>{
      const next=new Map(pending),added:Doc[]=[]
      const rejected:string[]=[]
      for(const f of files) {
        if(!f.size || !(f.type.startsWith('text/') || acceptFiles.split(',').some(ext=>ext.startsWith('.')?
            f.name.toLowerCase().endsWith(ext):ext===f.type) || /\.(png|jpe?g|webp|pdf)$/i.test(f.name)) ||
            [...docs,...added].some(d=>d.name===f.name && d.size===f.size)) {
          rejected.push(f.name);continue
        }
        const id=crypto.randomUUID()
        next.set(id,f)
        added.push({id,name:f.name,size:f.size})
      }
      fail(rejected.length?t('Arquivos repetidos, vazios ou incompatíveis — ','Duplicate, empty or unsupported files — ','Archivos duplicados, vacíos o incompatibles — ')+rejected.join(', '):'')
      change([...docs,...added],next)
    }}/>
    {!!docs.length && <div className="document-stack">{docs.map(d=>
      <FileRow key={d.id} suffix={suffix} doc={d} staged={pending.get(d.id)} remove={()=>{
        const next=new Map(pending);next.delete(d.id);change(docs.filter(f=>f!==d),next)
      }}/>)}</div>}
    <small>{suffix?t('Após salvar, os arquivos serão sincronizados na área privada do Google Drive.','Once saved, files will sync to your private Google Drive storage.','Al guardar, los archivos se sincronizarán en el espacio privado de Google Drive.'):t('Entre com Google para sincronizar. Sem login, os arquivos ficam neste aparelho.','Sign in with Google to sync. Otherwise, files stay on this device.','Inicia sesión con Google para sincronizar. Sin iniciar sesión, los archivos quedan en este dispositivo.')}</small>
  </>
}
