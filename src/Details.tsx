import { useEffect, useRef, useState, type RefObject } from 'react'
import { Download, TextQuote } from 'lucide-react'
import type { Attachment } from '../shared/types.ts'
import { Dialog, data } from './common.tsx'

// Only offer quoting inside a single message, never across metadata or hidden panels.
export function SelectionQuote({ log, quote }: { log:RefObject<HTMLElement|null>, quote:(text:string)=>void }) {
  const [selected, set] = useState('')
  const button = useRef<HTMLButtonElement>(null)
  useEffect(()=>{
    function update() {
      const sel = document.getSelection()
      if (document.activeElement === button.current) return
      if (!sel || sel.isCollapsed || !sel.rangeCount) return set('')
      const root = sel.getRangeAt(0).commonAncestorContainer
      const el = root instanceof Element ? root : root.parentElement
      const message = el?.closest('.markdown, .question > div:not(.files)')
      set(message && log.current?.contains(message) ? sel.toString().trim() : '')
    }
    document.addEventListener('selectionchange', update)
    return ()=>document.removeEventListener('selectionchange', update)
  }, [log])
  if (!selected) return null
  return <div className="selection-quote">
    <button ref={button} onMouseDown={e=>e.preventDefault()} onClick={()=>{
      quote(selected)
      set('')
      document.getSelection()?.removeAllRanges()
    }}><TextQuote size={16}/>Citar trecho</button>
  </div>
}

export function Picture({ file, close }: { file:Attachment, close:()=>void }) {
  const [size, setSize] = useState('')
  const [zoom, setZoom] = useState(0)
  const [failed, fail] = useState(false)
  const src = data(file)
  return <Dialog className="picture" heading={file.name} close={close}>
    <div className="picture-area" tabIndex={0} aria-label="Visualização da imagem">
      {failed ? <p role="alert">Não foi possível exibir a imagem.</p> :
        <img className={zoom?'zoomed':'fit'} src={src} alt={file.name} style={zoom ? {width:zoom+'%'} : undefined} onError={()=>fail(true)}
          onLoad={e=>setSize(e.currentTarget.naturalWidth+' × '+e.currentTarget.naturalHeight+' px')}/>}
    </div>
    <div className="row picture-actions">
      <small>{size}</small>
      <button aria-pressed={!zoom} onClick={()=>setZoom(0)}>Ajustar</button>
      {[150,250].map(n=><button key={n} aria-pressed={zoom===n} onClick={()=>setZoom(n)}>{n}%</button>)}
      <a href={src} aria-label="Baixar imagem" data-hint="Baixar imagem" download={file.name}><Download size={17}/></a>
    </div>
  </Dialog>
}
