import {t} from '../ui/i18n.ts'
import {hasSelection} from '../platform/native.ts'
import {useEffect,useRef,useState,type PointerEvent} from 'react'
import {Brush,Eraser,Undo2,Redo2,Trash2,ZoomIn,ZoomOut,Contrast,Move} from 'lucide-react'
import {Dialog,IconButton,data} from '../ui/common.tsx'
import type {Attachment} from '../../shared/types.ts'
import {png,raster,surface} from './pixels.ts'

type Point={x:number,y:number}
type Stroke={mode:'paint'|'erase'|'clear'|'invert',size:number,points:Point[]}
function draw(ctx:CanvasRenderingContext2D,op:Stroke) {
  const {width,height}=ctx.canvas
  if(op.mode==='clear') {ctx.clearRect(0,0,width,height);return}
  ctx.fillStyle=ctx.strokeStyle='#65bdff'
  if(op.mode==='invert') {
    ctx.globalCompositeOperation='xor'
    ctx.fillRect(0,0,width,height)
    return
  }
  ctx.globalCompositeOperation=op.mode==='erase'?'destination-out':'source-over'
  ctx.lineCap=ctx.lineJoin='round'
  ctx.lineWidth=op.size
  const [first,...rest]=op.points
  ctx.beginPath()
  if(!rest.length) {
    ctx.arc(first.x,first.y,op.size/2,0,2*Math.PI)
    ctx.fill()
  } else {
    ctx.moveTo(first.x,first.y)
    for(const p of rest) ctx.lineTo(p.x,p.y)
    ctx.stroke()
  }
}
export function MaskEditor({file,apply,close}:{file:Attachment,apply:(file:Attachment)=>void,close:()=>void}) {
  const canvas=useRef<HTMLCanvasElement>(null)
  const image=useRef<HTMLImageElement>(null)
  const viewport=useRef<HTMLDivElement>(null)
  const drag=useRef<Point|null>(null)
  const cursor=useRef<HTMLDivElement>(null)
  const originalMask=useRef<HTMLImageElement|null>(null)
  const stroke=useRef<Stroke|null>(null)
  const [mode,tool]=useState<'paint'|'erase'|'pan'>('paint')
  const [size,brush]=useState(32)
  const [zoom,scale]=useState(1)
  const [ops,set]=useState<Stroke[]>([])
  const [index,seek]=useState(0)
  const [ready,loaded]=useState(false)
  const [error,fail]=useState('')
  useEffect(()=>{
    let cancelled=false
    void Promise.all([image.current!.decode(),file.mask?raster(file.mask):null]).then(([,mask])=>{
      if(cancelled) return
      const c=canvas.current!,img=image.current!
      originalMask.current=mask
      c.width=img.naturalWidth;c.height=img.naturalHeight
      if(!c.getContext('2d')) throw Error()
      loaded(true)
    }).catch(()=>fail(t('Não foi possível abrir a imagem.', 'Could not open the image.', 'No se pudo abrir la imagen.')))
    return ()=>{cancelled=true}
  },[file])
  useEffect(()=>{
    if(!ready) return
    const ctx=canvas.current!.getContext('2d')!
    ctx.clearRect(0,0,ctx.canvas.width,ctx.canvas.height)
    if(originalMask.current) {
      ctx.globalCompositeOperation='source-over'
      ctx.drawImage(originalMask.current,0,0)
      draw(ctx,{mode:'invert',points:[],size:0})
    }
    for(let i=0;i<index;i++) draw(ctx,ops[i])
  },[ops,index,ready])
  function commit(op:Stroke) {
    set([...ops.slice(0,index),op]);seek(index+1);fail('')
  }
  function point(e:PointerEvent<HTMLCanvasElement>) {
    const c=e.currentTarget,rect=c.getBoundingClientRect()
    const x=e.clientX-rect.left,y=e.clientY-rect.top
    Object.assign(cursor.current!.style,{left:x+'px',top:y+'px',width:size+'px',height:size+'px',display:'block'})
    return {x:x*c.width/rect.width,y:y*c.height/rect.height}
  }
  function finish() {
    drag.current=null
    if(stroke.current) {commit(stroke.current);stroke.current=null}
  }
  function save() {
    try {
      const c=canvas.current!,img=image.current!,ctx=surface(img)
      ctx.drawImage(img,0,0)
      const source=file.mime==='image/png'?file.data:png(ctx)
      ctx.globalCompositeOperation='copy'
      ctx.fillStyle='#000'
      ctx.fillRect(0,0,c.width,c.height)
      ctx.globalCompositeOperation='destination-out'
      ctx.drawImage(c,0,0)
      const rows=Math.max(1,Math.floor(262144/c.width))
      let selected=false
      for(let y=0;y<c.height && !selected;y+=rows)
        selected=hasSelection(ctx.getImageData(0,y,c.width,Math.min(rows,c.height-y)).data)
      if(!selected) {fail(t('Pinte a região que deseja alterar.', 'Paint over the area you want to change.', 'Pinta el área que quieras cambiar.'));return}
      const mask=png(ctx)
      apply({name:file.name.replace(/\.[^.]+$/,'')+'.png',mime:'image/png',data:source,mask})
    } catch {fail(t('Não foi possível salvar a máscara. Reduza a imagem e tente novamente.', 'Could not save the mask. Reduce the image size and try again.', 'No se pudo guardar la máscara. Reduce el tamaño de la imagen e inténtalo de nuevo.'))}
  }
  return <Dialog heading={t('Marcar área', 'Mark area', 'Marcar área')} className="mask-editor" close={close}>
    <div className="painting-tools row">
      <IconButton label={t('Pincel', 'Brush', 'Pincel')} aria-pressed={mode==='paint'} onClick={()=>tool('paint')}><Brush/></IconButton>
      <IconButton label={t('Borracha', 'Eraser', 'Borrador')} aria-pressed={mode==='erase'} onClick={()=>tool('erase')}><Eraser/></IconButton>
      <IconButton label={t('Mover imagem', 'Move image', 'Mover imagen')} aria-pressed={mode==='pan'} onClick={()=>tool('pan')}><Move/></IconButton>
      <IconButton label={t('Desfazer', 'Undo', 'Deshacer')} disabled={!index} onClick={()=>seek(index-1)}><Undo2/></IconButton>
      <IconButton label={t('Refazer', 'Redo', 'Rehacer')} disabled={index===ops.length} onClick={()=>seek(index+1)}><Redo2/></IconButton>
      <IconButton label={t('Inverter seleção', 'Invert selection', 'Invertir selección')} onClick={()=>commit({mode:'invert',points:[],size:0})}><Contrast/></IconButton>
      <IconButton label={t('Limpar seleção', 'Clear selection', 'Borrar selección')} onClick={()=>commit({mode:'clear',points:[],size:0})}><Trash2/></IconButton>
    </div>
    <div className="paint-scroll" ref={viewport}>
      <div className="paint-space" style={{width:zoom*100+'%'}}>
        <img ref={image} alt={t('Imagem para edição', 'Image to edit', 'Imagen para editar')} draggable={false} src={data(file)}/>
        <canvas ref={canvas} aria-label={t('Pinte a região para editar', 'Paint over the area to edit', 'Pinta el área que quieras editar')} style={{touchAction:'none',cursor:mode==='pan'?'grab':'none'}}
          onPointerDown={e=>{
            if(!ready || e.button!==0 || !e.isPrimary) return
            const c=e.currentTarget
            c.setPointerCapture(e.pointerId)
            if(mode==='pan') {
              drag.current={x:e.clientX+viewport.current!.scrollLeft,y:e.clientY+viewport.current!.scrollTop}
              return
            }
            stroke.current={mode,size:size*c.width/c.getBoundingClientRect().width,points:[point(e)]}
            draw(c.getContext('2d')!,stroke.current)
          }}
          onPointerMove={e=>{
            if(!e.isPrimary) return
            if(mode==='pan') {
              if(drag.current) viewport.current!.scrollTo(drag.current.x-e.clientX,drag.current.y-e.clientY)
              return
            }
            const p=point(e),op=stroke.current
            if(!op || !e.currentTarget.hasPointerCapture(e.pointerId)) return
            draw(e.currentTarget.getContext('2d')!,{...op,points:[op.points.at(-1)!,p]})
            op.points.push(p)
          }} onLostPointerCapture={finish} onPointerLeave={()=>{cursor.current!.style.display='none'}}/>
        <div ref={cursor} className="brush-cursor"/>
      </div>
    </div>
    <div className="row zoom-tools">
      <label className="row">{t('Pincel', 'Brush', 'Pincel')} <input type="range" aria-label={t('Tamanho do pincel', 'Brush size', 'Tamaño del pincel')} min={2} max={140} value={size} onChange={e=>brush(+e.target.value)}/>{size}</label>
      <IconButton label={t('Reduzir zoom', 'Zoom out', 'Alejar')} disabled={zoom<=1} onClick={()=>scale(zoom-.5)}><ZoomOut/></IconButton>
      <small>{zoom*100}%</small>
      <IconButton label={t('Ampliar', 'Zoom in', 'Acercar')} disabled={zoom>=5} onClick={()=>scale(zoom+.5)}><ZoomIn/></IconButton>
    </div>
    <p>{ready && image.current?.naturalWidth+' × '+image.current?.naturalHeight+' px · '}{t('Em azul, a área que será editada. Descreva a mudança na mensagem.', 'The blue area will be edited. Describe the change in your message.', 'Se editará el área azul. Describe el cambio en tu mensaje.')}</p>
    {error && <p role="alert" className="error">{error}</p>}
    <div className="buttons">
      {file.mask && <button onClick={()=>apply({...file,mask:undefined})}>{t('Remover máscara', 'Remove mask', 'Eliminar máscara')}</button>}
      <button className="primary" disabled={!ready} onClick={save}>{t('Aplicar seleção', 'Apply selection', 'Aplicar selección')}</button>
    </div>
  </Dialog>
}
