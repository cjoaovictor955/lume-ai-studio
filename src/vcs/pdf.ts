import {getDocument,GlobalWorkerOptions,PDFDataRangeTransport} from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url'
import type {Attachment} from '../../shared/types.ts'
import {fold} from '../history/versions.ts'
import {bestPassages} from './relevance.ts'
import {scanPage} from './pdfText.ts'

GlobalWorkerOptions.workerSrc=worker

export async function pdfPassages(file:File,query:string,signal:AbortSignal,vision:boolean,wholeOnly=false):Promise<string[]|Attachment[]> {
  signal.throwIfAborted()
  // PDF.js requests only byte ranges needed for the current page and its resources.
  const range=new PDFDataRangeTransport(file.size,null,true)
  let closed=false
  range.abort=()=>{closed=true}
  range.requestDataRange=(begin,end)=>{
    void file.slice(begin,end).arrayBuffer().then(data=>{
      if(!closed)range.onDataRange(begin,new Uint8Array(data))
    }).catch(()=>{if(!closed)stop()})
  }
  const task=getDocument({range,rangeChunkSize:262144,disableStream:true,disableAutoFetch:true,
    useWorkerFetch:false,enableXfa:false,maxImageSize:16000000})
  const stop=()=>{void task.destroy().catch(()=>{})}
  signal.addEventListener('abort',stop,{once:true})
  try {
    const pdf=await task.promise
    const top=bestPassages(query,wholeOnly)
    const pages:number[]=[]
    const specific=Number(fold(query).match(/\b(?:pagina|pag|page)\.?\s*(\d+)/)?.[1])
    if(specific>pdf.numPages)throw Error('PDF com '+pdf.numPages+' páginas. Escolha outra página.')
    const exact=specific>=1 && specific<=pdf.numPages
    for(let n=exact?specific:1;n<=(exact?specific:pdf.numPages);n++) {
      signal.throwIfAborted()
      const page=await pdf.getPage(n)
      try{
        const text=await scanPage(page.streamTextContent(),n,top,signal)
        if(!text && pages.length<3)pages.push(n)
      }finally{page.cleanup()}
      if(top.complete || (!exact && pages.length===3 && !top.terms.length && !top.results().length))break
    }
    signal.throwIfAborted()
    const ranked=top.results()
    if(ranked.length)return ranked
    if(wholeOnly)return []
    if(!vision)throw Error('PDF sem texto selecionável. Selecione um modelo com visão.')
    const images:Attachment[]=[]
    for(const n of pages) {
      signal.throwIfAborted()
      const page=await pdf.getPage(n)
      const base=page.getViewport({scale:1})
      const viewport=page.getViewport({scale:Math.min(2,1600/Math.max(base.width,base.height))})
      const canvas=document.createElement('canvas')
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height)
      try{
        await page.render({canvas,viewport}).promise
        signal.throwIfAborted()
        images.push({mime:'image/jpeg',name:file.name+' · página '+n+'.jpg',data:canvas.toDataURL('image/jpeg',.85).split(',')[1]})
      }finally{
        canvas.width=0
        page.cleanup()
      }
    }
    return images
  } finally {
    signal.removeEventListener('abort',stop)
    if(!signal.aborted) await task.destroy()
  }
}
