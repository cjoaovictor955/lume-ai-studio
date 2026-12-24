import {useLayoutEffect,useRef,type TouchEvent} from 'react'
import type {Side} from '../history/versions.ts'

type Zone='drawer'|'menu'|'search'|Side
type Start={x:number,y:number,time:number,id:number,chat:string,index:number,area:'drawer'|'intro'|'log'|Side}
type Options={
  enabled:boolean,mobile:boolean,drawer:boolean,chatId:string,
  onSwipe:(zone:Zone,direction:'left'|'right',index:number)=>void
}

export function swipeAction(start:Start,x:number,y:number,time:number,mobile:boolean) {
  const dx=x-start.x,dy=y-start.y
  if(time-start.time>700 || time<start.time || Math.abs(dx)<56 || Math.abs(dx)<Math.abs(dy)*2)return
  const direction=dx<0?'left' as const:'right' as const
  const {area,index}=start
  let zone:Zone
  if(area==='drawer'){
    if(direction!=='left')return
    zone='drawer'
  }else if(mobile && direction==='right' && (start.x<=42 || area==='intro'))zone='menu'
  else if(area==='intro' && direction==='left')zone='search'
  else if(area==='prompt' || area==='answer')zone=area
  else return
  return {zone,direction,index}
}

export function dragOffset(dx:number,width:number,open:boolean){
  return Math.min(0,Math.max(-width,dx-(open?0:width)))
}

// Only write to the moving elements, at most once per animation frame.
// Inherited variables on .app used to invalidate the entire transcript.
export function swipePreview(root:HTMLElement,message:HTMLElement|null,open:boolean){
  const rail=message?null:root.querySelector<HTMLElement>('.rail')
  const shade=rail && root.querySelector<HTMLElement>('.shade')
  const handle=rail && root.querySelector<HTMLElement>('[data-resize=rail]')
  const width=rail?.offsetWidth??0
  let frame:number|undefined,delta=0,painted=false
  function paint(){
    frame=undefined
    if(message){
      if(!painted)message.setAttribute('data-swiping','')
      message.style.setProperty('--swipe-x',Math.tanh(delta/105)*56+'px')
    }else if(rail && shade && width){
      if(!painted)root.setAttribute('data-tracking','')
      const x=dragOffset(delta,width,open)
      rail.style.transform='translate3d('+x+'px,0,0)'
      if(handle)handle.style.transform=rail.style.transform
      shade.style.opacity=String(1+x/width)
    }
    painted=true
  }
  return {
    width,
    move(dx:number){
      delta=dx
      if(frame===undefined)frame=requestAnimationFrame(paint)
    },
    stop(){
      if(frame!==undefined)cancelAnimationFrame(frame)
      if(!painted)return
      if(message){
        message.removeAttribute('data-swiping')
        message.style.removeProperty('--swipe-x')
      }else{
        root.removeAttribute('data-tracking')
        rail?.style.removeProperty('transform')
        handle?.style.removeProperty('transform')
        shade?.style.removeProperty('opacity')
      }
    }
  }
}

export function useSwipes({enabled,mobile,drawer,chatId,onSwipe}:Options){
  const start=useRef<Start|undefined>(undefined)
  const tracking=useRef<ReturnType<typeof swipePreview>|undefined>(undefined)
  function clear(){
    start.current=undefined
    tracking.current?.stop()
    tracking.current=undefined
  }
  useLayoutEffect(()=>{
    if(!enabled)return
    // A WebView can lose touchend when the app is backgrounded mid-gesture.
    window.addEventListener('blur',clear)
    window.addEventListener('pagehide',clear)
    document.addEventListener('visibilitychange',clear)
    return ()=>{
      clear()
      window.removeEventListener('blur',clear)
      window.removeEventListener('pagehide',clear)
      document.removeEventListener('visibilitychange',clear)
    }
  },[enabled,mobile,drawer,chatId])
  function onTouchStart(e:TouchEvent){
    clear()
    const node=e.target
    if(!enabled || e.touches.length!==1 || !(node instanceof Element) ||
        node.closest('dialog,[data-resize],textarea,select,input,pre,table,a,details,video,audio,[contenteditable],.files,.generated') ||
        window.getSelection()?.isCollapsed===false)return
    if(!drawer && node.closest('button'))return
    const area=drawer?'drawer':node.closest('.intro')?'intro':
      node.closest('.question,.prompt-actions .version-arrows')?'prompt':
      node.closest('.answer .markdown,.answer-foot .version-arrows')?'answer':
      node.closest('.log')?'log':undefined
    if(!area)return
    const t=e.touches[0]
    start.current={x:t.clientX,y:t.clientY,id:t.identifier,time:e.timeStamp,chat:chatId,area,
      index:Number(node.closest('[data-turn-index]')?.getAttribute('data-turn-index')??-1)}
  }
  function onTouchMove(e:TouchEvent<HTMLElement>){
    const from=start.current
    if(!from)return
    const t=e.touches[0]
    if(!enabled || e.touches.length!==1 || t.identifier!==from.id || from.chat!==chatId || window.getSelection()?.isCollapsed===false)return clear()
    const dx=t.clientX-from.x,dy=t.clientY-from.y
    if(!tracking.current){
      if(Math.max(Math.abs(dx),Math.abs(dy))<12)return
      if(Math.abs(dx)<Math.abs(dy)*1.7)return clear()
      const root=e.currentTarget
      const menu=mobile && (drawer || (dx>0 && (from.x<=42 || from.area==='intro')))
      const message=!menu && e.target instanceof Element ? e.target.closest<HTMLElement>('.question,.answer,.intro') : null
      if(!menu && !message)return clear()
      tracking.current=swipePreview(root,message,drawer)
    }
    tracking.current.move(dx)
  }
  function onTouchEnd(e:TouchEvent){
    const from=start.current
    const width=tracking.current?.width
    clear()
    if(!enabled || !from || chatId!==from.chat || drawer!==(from.area==='drawer') ||
        e.touches.length || e.changedTouches.length!==1 || window.getSelection()?.isCollapsed===false)return
    const t=e.changedTouches[0]
    if(t.identifier!==from.id)return
    if(width){
      const distance=(t.clientX-from.x)*(drawer?-1:1)
      const elapsed=e.timeStamp-from.time
      if(distance>=width*.38 || (distance>=48 && distance>=elapsed*.36))
        onSwipe(drawer?'drawer':'menu',drawer?'left':'right',-1)
      return
    }
    const result=swipeAction(from,t.clientX,t.clientY,e.timeStamp,mobile)
    if(result)onSwipe(result.zone,result.direction,result.index)
  }
  return enabled?{onTouchStart,onTouchMove,onTouchEnd,onTouchCancel:clear}:{}
}
