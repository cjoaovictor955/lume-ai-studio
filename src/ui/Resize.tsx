import {useId,useLayoutEffect,useRef} from 'react'
import {GripVertical} from 'lucide-react'
import {bounds,frameSize,keySize,savedSize,sizeKey,within,type Part} from './dimensions.ts'
import {t} from './i18n.ts'
import './resize.css'

type Props={part:Part,suffix:string,preset?:number|'fluid',onReset?:(box:HTMLTextAreaElement)=>void}
const names={
  rail:()=>t('Largura da barra lateral','Sidebar width','Ancho de la barra lateral'),
  chat:()=>t('Largura da conversa','Chat width','Ancho de la conversación'),
  editor:()=>t('Altura da mensagem','Message box height','Altura del mensaje'),
  comparison:()=>t('Divisão das conversas','Chat split','División de conversaciones')
}
const targets={rail:'.rail',chat:'.compose-area',editor:'.composer > textarea',comparison:'.reference'}

export function Resize({part,suffix,preset,onReset}:Props){
  const grip=useRef<HTMLDivElement>(null)
  const targetId=useId()
  useLayoutEffect(()=>{
    const node=grip.current!
    const root=node.closest<HTMLElement>('.app')!
    const target=root.querySelector<HTMLElement>(targets[part])!
    const previousId=target.id
    if(!previousId)target.id=targetId
    node.setAttribute('aria-controls',target.id)
    const rail=root.querySelector<HTMLElement>('.rail')!
    const stage=root.querySelector<HTMLElement>('.stage')!
    const editor=stage.querySelector<HTMLTextAreaElement>('.composer > textarea')!
    const area=stage.querySelector<HTMLElement>('.compose-area')!
    const stacked=matchMedia('(max-width:980px)')
    const drawer=matchMedia('(max-width:539px)')
    const css=part==='rail'?'--open-rail':'--resize-'+part
    const sizeStyle=part==='editor'?editor.style:part==='chat'?stage.style:root.style
    const attr='data-sized-'+part
    const events=new AbortController()
    const options={signal:events.signal}
    let key='',custom:number|undefined
    let drag:{id:number,start:number,value:number,prior?:number,moved:boolean}|undefined
    let lastTap=-Infinity
    function editorHeight(){
      // On touch the automatic row uses margins instead of padding. A fixed
      // row includes that same space inside its height.
      const style=getComputedStyle(editor)
      return editor.offsetHeight+parseFloat(style.marginTop)+parseFloat(style.marginBottom)
    }
    function limits(){
      const style=getComputedStyle(root)
      return bounds(part,{
        width:root.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight),
        height:root.clientHeight-parseFloat(style.paddingTop)-parseFloat(style.paddingBottom),
        rail:drawer.matches?0:rail.offsetWidth,drawer:drawer.matches,split:root.classList.contains('split'),stacked:stacked.matches,
        stageWidth:stage.clientWidth,
        stageHeight:stage.clientHeight-Math.max(0,area.offsetHeight-editorHeight()-64)
      })
    }
    let limit=limits()
    function paint(size?:number){
      if(size===undefined){
        if(root.hasAttribute(attr)){
          sizeStyle.removeProperty(css)
          root.removeAttribute(attr)
        }
      }else{
        const value=within(size,limit)+'px'
        if(sizeStyle.getPropertyValue(css)!==value)sizeStyle.setProperty(css,value)
        if(!root.hasAttribute(attr))root.setAttribute(attr,'')
      }
    }
    function sync(){
      limit=limits()
      if(!drag?.moved)paint(custom)
      const value=part==='editor'?editorHeight():limit.vertical?target.offsetWidth:target.offsetHeight
      node.setAttribute('aria-orientation',limit.vertical?'vertical':'horizontal')
      node.setAttribute('aria-valuemin',String(Math.min(limit.min,value)))
      node.setAttribute('aria-valuemax',String(Math.max(limit.max,value)))
      node.setAttribute('aria-valuenow',String(value))
      node.setAttribute('aria-valuetext',value+' px')
    }
    function save(){
      try{
        if(custom===undefined)localStorage.removeItem(key)
        else localStorage.setItem(key,String(custom))
      }catch{ /* Private navigation can still resize until the next reload. */ }
    }
    function restore(){
      custom=undefined
      sync()
      if(part==='editor')onReset?.(editor)
    }
    function reset(){
      restore()
      save()
    }
    let frame=0,shown=0,lastFrame=0
    function animate(now:number){
      frame=0
      if(!drag || custom===undefined)return
      shown=frameSize(shown,custom,lastFrame?now-lastFrame:1000/60)
      lastFrame=shown===custom?0:now
      paint(shown)
      if(shown!==custom)frame=requestAnimationFrame(animate)
    }
    function end(cancel:boolean){
      if(!drag)return
      cancelAnimationFrame(frame)
      frame=0
      const current=drag
      drag=undefined
      node.removeAttribute('data-dragging')
      if(node.hasPointerCapture(current.id))node.releasePointerCapture(current.id)
      if(cancel){
        if(current.prior===undefined)restore()
        else {custom=current.prior;sync()}
      }else if(current.moved){sync();save()}
      document.removeEventListener('keydown',escape,true)
    }
    function escape(e:KeyboardEvent){
      if(e.key==='Escape'){
        e.preventDefault()
        e.stopPropagation()
        end(true)
      }
    }
    function load(){
      end(true)
      lastTap=-Infinity
      key=sizeKey(part,suffix,stacked.matches,preset,drawer.matches)
      try{custom=savedSize(localStorage.getItem(key))}
      catch{custom=undefined}
      sync()
      if(part==='editor' && custom===undefined)onReset?.(editor)
    }
    function position(e:PointerEvent){return limit.vertical?e.clientX:e.clientY}
    node.addEventListener('pointerdown',e=>{
      if(!e.isPrimary || e.button!==0 || drag)return
      e.preventDefault()
      e.stopPropagation()
      sync()
      node.setPointerCapture(e.pointerId)
      drag={id:e.pointerId,start:position(e),value:Number(node.getAttribute('aria-valuenow')),prior:custom,moved:false}
      shown=drag.value
      lastFrame=0
      document.addEventListener('keydown',escape,true)
    },options)
    function move(e:PointerEvent){
      if(!drag || drag.id!==e.pointerId)return
      const delta=position(e)-drag.start
      if(!drag.moved){
        if(Math.abs(delta)<3)return
        drag.moved=true
        lastTap=-Infinity
        node.setAttribute('data-dragging','')
      }
      custom=within(drag.value+delta*limit.direction,limit)
      // No synchronous layout read or React update in the pointer stream.
      if(root.dataset.motion==='false')paint(custom)
      else if(!frame)frame=requestAnimationFrame(animate)
    }
    node.addEventListener('pointermove',move,options)
    node.addEventListener('pointerup',e=>{
      if(!drag || drag.id!==e.pointerId)return
      move(e)
      const tapped=!drag.moved
      end(false)
      if(tapped){
        if(e.timeStamp-lastTap<400){reset();lastTap=-Infinity}
        else lastTap=e.timeStamp
      }
    },options)
    function cancel(e:PointerEvent){
      if(drag?.id===e.pointerId)end(true)
    }
    node.addEventListener('pointercancel',cancel,options)
    node.addEventListener('lostpointercapture',cancel,options)
    function interrupt(){
      lastTap=-Infinity
      end(true)
    }
    window.addEventListener('blur',interrupt,options)
    window.addEventListener('pagehide',interrupt,options)
    document.addEventListener('visibilitychange',interrupt,options)
    window.addEventListener('lume-reset-sizes',load,options)
    node.addEventListener('keydown',e=>{
      if(drag || e.ctrlKey || e.altKey || e.metaKey)return
      // The observer may still be waiting for the first frame after reflow.
      sync()
      const next=keySize(e.key,Number(node.getAttribute('aria-valuenow')),limit,e.shiftKey?1:10)
      if(next===undefined && e.key!=='Enter')return
      e.preventDefault()
      e.stopPropagation()
      if(next===undefined)reset()
      else {custom=next;sync();save()}
    },options)
    load()
    let pending=0
    const observer=new ResizeObserver(()=>{
      if(!pending)pending=requestAnimationFrame(()=>{pending=0;sync()})
    })
    observer.observe(root)
    observer.observe(stage)
    observer.observe(target)
    if(part==='comparison')observer.observe(rail)
    if(part==='editor')observer.observe(area)
    stacked.addEventListener('change',load,options)
    drawer.addEventListener('change',load,options)
    return ()=>{
      events.abort()
      cancelAnimationFrame(frame)
      drag=undefined
      node.removeAttribute('data-dragging')
      observer.disconnect()
      cancelAnimationFrame(pending)
      document.removeEventListener('keydown',escape,true)
      paint()
      if(!previousId && target.id===targetId)target.removeAttribute('id')
    }
  },[part,suffix,preset,onReset,targetId])
  const name=names[part]()
  const hint=t('Arraste ou use as setas. Dois toques ou Enter para restaurar.',
    'Drag or use arrow keys. Double tap or press Enter to reset.',
    'Arrastra o usa las flechas. Dos toques o Intro para restablecer.')
  return <div ref={grip} data-resize={part} role="separator" tabIndex={0}
    aria-label={name} aria-description={hint} data-hint={name+' · '+hint}>
    <GripVertical className="grip-mark" aria-hidden="true" viewBox="4 0 16 24"/>
  </div>
}
