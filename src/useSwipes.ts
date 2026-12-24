import {useRef,type TouchEvent} from 'react'
import type {Side} from './versions.ts'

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

// Pointer travel is painted on the compositor. React only receives the
// committed action, never one state update per pixel.
export function useSwipes({enabled,mobile,drawer,chatId,onSwipe}:Options){
  const start=useRef<Start|undefined>(undefined)
  const tracking=useRef<{root:HTMLElement,width:number,message?:HTMLElement} | undefined>(undefined)
  function clear(){
    start.current=undefined
    const drag=tracking.current
    if(!drag)return
    drag.root.removeAttribute('data-tracking')
    drag.root.style.removeProperty('--drag-shade')
    drag.root.style.removeProperty('--drag-x')
    drag.message?.style.removeProperty('--swipe-x')
    tracking.current=undefined
  }
  function onTouchStart(e:TouchEvent){
    clear()
    const node=e.target
    if(!enabled || e.touches.length!==1 || !(node instanceof Element) ||
        node.closest('dialog,[data-resize],textarea,select,input,pre,table,a,details,video,audio,[contenteditable],.files,.generated') ||
        window.getSelection()?.toString())return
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
    if(!enabled || e.touches.length!==1 || t.identifier!==from.id || from.chat!==chatId || window.getSelection()?.toString())return clear()
    const dx=t.clientX-from.x,dy=t.clientY-from.y
    if(!tracking.current){
      if(Math.max(Math.abs(dx),Math.abs(dy))<7)return
      if(Math.abs(dx)<Math.abs(dy)*1.7)return clear()
      const root=e.currentTarget
      const menu=mobile && (drawer || (dx>0 && (from.x<=42 || from.area==='intro')))
      const message=!menu && e.target instanceof Element && e.target.closest<HTMLElement>('.question,.answer,.intro')
      if(!menu && !message)return clear()
      tracking.current={root,width:menu?root.querySelector<HTMLElement>('.rail')!.offsetWidth:0,message:message||undefined}
      if(menu)root.setAttribute('data-tracking','')
    }
    const {root,width,message}=tracking.current
    if(message)message.style.setProperty('--swipe-x',Math.tanh(dx/105)*56+'px')
    else if(width){
      const x=dragOffset(dx,width,drawer)
      root.style.setProperty('--drag-x',x+'px')
      root.style.setProperty('--drag-shade',String(1+x/width))
    }
  }
  function onTouchEnd(e:TouchEvent){
    const from=start.current
    const width=tracking.current?.width
    clear()
    if(!enabled || !from || chatId!==from.chat || drawer!==(from.area==='drawer') ||
        e.touches.length || e.changedTouches.length!==1 || window.getSelection()?.toString())return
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
  return {onTouchStart,onTouchMove,onTouchEnd,onTouchCancel:clear}
}
