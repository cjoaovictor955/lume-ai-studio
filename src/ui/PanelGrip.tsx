import {createContext,useContext,useLayoutEffect,useRef,type ComponentProps} from 'react'
import {GripVertical,MoveDiagonal} from 'lucide-react'
import {t} from './i18n.ts'
import {panelSize} from './panelSize.ts'
import './resize.css'

type Kind='window'|'sidebar'|'field'
type Size={width:number,height:number}

// Only stable UI identifiers enter local storage. Never use a user-supplied
// heading, project name, prompt or field value as a preference key.
export const ResizeEnabled=createContext(true)
type GripProps={kind:Kind,slot:string}
export function PanelGrip(props:GripProps){
  return useContext(ResizeEnabled)?<Grip {...props}/>:null
}
function Grip({kind,slot}:GripProps){
  const ref=useRef<HTMLSpanElement>(null)
  useLayoutEffect(()=>{
    const grip=ref.current!
    const parent=grip.parentElement!
    const target=kind==='sidebar'?parent.parentElement:kind==='window'?grip.closest('dialog'):grip.previousElementSibling
    if(!(target instanceof HTMLElement))return
    const small=matchMedia('(max-width:820px)')
    const key=()=>'lume.resize.1.'+kind+'.'+slot+(small.matches?'.small':'.large')
    const horizontal=kind!=='field',vertical=kind!=='sidebar'
    let size:Size|undefined,frame=0,lastTap=-Infinity
    let preferred:Size|undefined
    let drag:{id:number,x:number,y:number,start:Size,previous?:Size,moved:boolean}|undefined
    const measure=()=>({width:kind==='sidebar'?parent.offsetWidth:target.offsetWidth,height:target.offsetHeight})
    function paint(){
      frame=0
      if(!(target instanceof HTMLElement))return
      const style=target.style
      const write=(name:string,n:number|undefined)=>n?style.setProperty(name,n+'px'):style.removeProperty(name)
      if(horizontal)write(kind==='sidebar'?'--team-width':'width',size?.width)
      if(vertical)write('height',size?.height)
      target.toggleAttribute('data-custom-size',!!size)
    }
    function store(){
      preferred=size
      try{
        if(size)localStorage.setItem(key(),JSON.stringify(size))
        else localStorage.removeItem(key())
      }catch{ /* Private storage unavailable. Keep this session's size. */ }
    }
    function fit(){
      end(true)
      lastTap=-Infinity
      // Keep the user's original size when the viewport temporarily shrinks.
      size=preferred && panelSize(kind,preferred,0,0,innerWidth,innerHeight)
      paint()
    }
    function load(){
      preferred=undefined
      try{
        const value=JSON.parse(localStorage.getItem(key())||'null')
        if(value&&[value.width,value.height].every(n=>Number.isInteger(n)&&n>0&&n<=32768))preferred=value
      }catch{ /* Ignore invalid saved dimensions. */ }
      fit()
    }
    function apply(start:Size,x:number,y:number){
      size=panelSize(kind,start,x,y,innerWidth,innerHeight)
      if(!frame)frame=requestAnimationFrame(paint)
    }
    function end(abort=false){
      if(!drag)return
      if(abort)size=drag.previous
      else if(drag.moved)store()
      const id=drag.id
      drag=undefined
      grip.removeAttribute('data-dragging')
      if(grip.hasPointerCapture(id))grip.releasePointerCapture(id)
      cancelAnimationFrame(frame)
      paint()
    }
    function reset(){size=undefined;paint();store()}
    const events=new AbortController(),opt={signal:events.signal}
    grip.addEventListener('pointerdown',e=>{
      if(e.button!==0||!e.isPrimary||drag)return
      e.preventDefault()
      e.stopPropagation()
      grip.setPointerCapture(e.pointerId)
      drag={id:e.pointerId,x:e.clientX,y:e.clientY,previous:size,start:measure(),moved:false}
    },opt)
    function move(e:PointerEvent){
      if(!drag||drag.id!==e.pointerId)return
      const dx=e.clientX-drag.x,dy=e.clientY-drag.y
      if(!drag.moved&&Math.max(horizontal?Math.abs(dx):0,vertical?Math.abs(dy):0)<3)return
      drag.moved=true
      lastTap=-Infinity
      grip.setAttribute('data-dragging','')
      apply(drag.start,kind==='window'?2*dx:dx,kind==='window'?-2*dy:dy)
    }
    grip.addEventListener('pointermove',move,opt)
    grip.addEventListener('pointerup',e=>{
      if(!drag||e.pointerId!==drag.id)return
      move(e)
      if(!drag.moved){
        if(e.timeStamp-lastTap<400){lastTap=-Infinity;reset()}
        else lastTap=e.timeStamp
      }
      end()
    },opt)
    grip.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();if(e.detail===0)reset()},opt)
    grip.addEventListener('keydown',e=>{
      if(drag||e.altKey||e.ctrlKey||e.metaKey)return
      const step=e.shiftKey?1:10
      const edge=e.key==='Home'?-1:e.key==='End'?1:0
      const x=horizontal?(edge?edge*innerWidth:e.key==='ArrowRight'?step:e.key==='ArrowLeft'?-step:0):0
      const down=kind==='window'?-step:step
      const y=vertical?(edge?edge*innerHeight:e.key==='ArrowDown'?down:e.key==='ArrowUp'?-down:0):0
      if(!x&&!y&&e.key!=='Enter'&&e.key!==' ')return
      e.preventDefault()
      e.stopPropagation()
      if(!x&&!y)reset()
      else {
        apply(size??measure(),x,y)
        cancelAnimationFrame(frame)
        paint()
        store()
      }
    },opt)
    document.addEventListener('keydown',e=>{
      if(e.key==='Escape'&&drag){e.preventDefault();e.stopPropagation();end(true)}
    },{...opt,capture:true})
    function cancel(e:PointerEvent){if(drag?.id===e.pointerId)end(true)}
    grip.addEventListener('lostpointercapture',cancel,opt)
    grip.addEventListener('pointercancel',cancel,opt)
    window.addEventListener('blur',()=>end(true),opt)
    window.addEventListener('pagehide',()=>end(true),opt)
    document.addEventListener('visibilitychange',()=>end(true),opt)
    small.addEventListener('change',load,opt)
    window.addEventListener('resize',fit,opt)
    window.addEventListener('lume-reset-sizes',load,opt)
    load()
    return ()=>{events.abort();cancelAnimationFrame(frame);size=undefined;paint()}
  },[kind,slot])
  const label=kind==='window'?t('Redimensionar janela','Resize window','Cambiar tamaño de ventana'):
    kind==='sidebar'?t('Largura do painel','Panel width','Ancho del panel'):t('Altura do campo','Field height','Altura del campo')
  const help=t('Arraste ou use as setas. Toque duas vezes ou use Enter para restaurar.','Drag or use arrows. Double tap or press Enter to reset.','Arrastra o usa las flechas. Doble toque o Intro para restablecer.')
  return <span ref={ref} role="button" tabIndex={0} className="panel-grip" data-axis={kind}
    aria-label={label} aria-description={help} data-hint={label+' · '+help}>
    {kind==='window'?<MoveDiagonal className="grip-mark" aria-hidden="true"/>:
      <GripVertical className="grip-mark" aria-hidden="true" viewBox="4 0 16 24"/>}
  </span>
}

export function TextArea({slot,...props}:ComponentProps<'textarea'>&{slot:string}){
  return <><textarea {...props}/><PanelGrip kind="field" slot={slot}/></>
}
