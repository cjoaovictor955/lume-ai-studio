import {getDocument,GlobalWorkerOptions} from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?worker&url'
import type {Attachment} from '../shared/types.ts'
import {fold} from './versions.ts'

GlobalWorkerOptions.workerSrc=worker

export async function pdfPassages(file:File,query:string,signal:AbortSignal,vision:boolean):Promise<string[]|Attachment[]> {
  signal.throwIfAborted()
  const data=new Uint8Array(await file.arrayBuffer())
  signal.throwIfAborted()
  const task=getDocument({data,useWorkerFetch:false,enableXfa:false,maxImageSize:16000000})
  const stop=()=>{void task.destroy().catch(()=>{})}
  signal.addEventListener('abort',stop,{once:true})
  try {
    const pdf=await task.promise
    const terms=[...new Set(fold(query.slice(0,2000)).match(/[\p{L}\d_-]{2,}/gu)??[])].slice(0,24)
    const ranked:{score:number,text:string}[]=[]
    const pages:number[]=[]
    const specific=Number(fold(query).match(/\b(?:pagina|pag|page)\.?\s*(\d+)/)?.[1])
    const exact=specific>=1 && specific<=pdf.numPages
    for(let n=exact?specific:1;n<=(exact?specific:pdf.numPages);n++) {
      signal.throwIfAborted()
      const page=await pdf.getPage(n)
      const content=await page.getTextContent()
      const raw=content.items.map(t=>'str' in t?t.str:'').join(' ').trim()
      if(!raw && pages.length<3)pages.push(n)
      for(let offset=0;offset<raw.length;offset+=2100) {
        const text=raw.slice(offset,offset+2350)
        const norm=fold(text)
        const score=terms.reduce((sum,t)=>sum+Number(norm.includes(t)),n===specific?30:0)
        ranked.push({score,text:'Página '+n+'\n'+text})
        ranked.sort((a,b)=>b.score-a.score)
        if(ranked.length>4) ranked.pop()
      }
      page.cleanup()
    }
    if(ranked.length)return ranked.map(t=>t.text)
    if(!vision)throw Error('PDF sem texto selecionável. Selecione um modelo com visão.')
    const images:Attachment[]=[]
    for(const n of pages) {
      signal.throwIfAborted()
      const page=await pdf.getPage(n)
      const base=page.getViewport({scale:1})
      const viewport=page.getViewport({scale:Math.min(2,1600/Math.max(base.width,base.height))})
      const canvas=document.createElement('canvas')
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height)
      await page.render({canvas,viewport}).promise
      images.push({mime:'image/jpeg',name:file.name+' · página '+n+'.jpg',data:canvas.toDataURL('image/jpeg',.85).split(',')[1]})
      canvas.width=0
      page.cleanup()
    }
    return images
  } finally {
    signal.removeEventListener('abort',stop)
    if(!signal.aborted) await task.destroy()
  }
}
