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

// Only observe the first and last touches. Keep native scrolling, zoom, text
// selection, links, code blocks and horizontal tables under browser control.
export function useSwipes({enabled,mobile,drawer,chatId,onSwipe}:Options){
  const start=useRef<Start|undefined>(undefined)
  const clear=()=>{start.current=undefined}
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
  function onTouchEnd(e:TouchEvent){
    const from=start.current
    clear()
    if(!enabled || !from || chatId!==from.chat || drawer!==(from.area==='drawer') ||
        e.touches.length || e.changedTouches.length!==1 || window.getSelection()?.toString())return
    const t=e.changedTouches[0]
    if(t.identifier!==from.id)return
    const result=swipeAction(from,t.clientX,t.clientY,e.timeStamp,mobile)
    if(result)onSwipe(result.zone,result.direction,result.index)
  }
  return {onTouchStart,onTouchEnd,onTouchCancel:clear}
}
