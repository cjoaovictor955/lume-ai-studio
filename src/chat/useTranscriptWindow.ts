import {useLayoutEffect,useMemo,useRef,useState,type RefObject} from 'react'
import {logic} from '../platform/logic.ts'
import {pageSize,type Conversation} from './chat.ts'

// Keep the page boundary local to this view. Switching chats, restoring a
// remote snapshot and jumping by absolute index must never inherit it.
export function useTranscriptWindow(log:RefObject<HTMLDivElement|null>,id:string,total:number){
  const [{page,viewKey},move]=useState({page:0,viewKey:0})
  const [held,hold]=useState<{id:string,from:number}>()
  const origin=held?.id===id?held.from:undefined
  const [first,end,latest]=useMemo(()=>logic().transcript_range(total,page,pageSize,origin),
    [total,page,origin])
  const anchor=useRef<{id:string,index:number,top:number}|undefined>(undefined)
  // Explicit page changes start a fresh scroll viewport. A rollover changes
  // the page number but must keep open readers, selections and focus intact.
  function setPage(value:number){
    move(current=>current.page===value?current:{page:value,viewKey:current.viewKey+1})
  }
  function resetPage(value=0){
    anchor.current=undefined
    hold(undefined)
    setPage(value)
  }

  // Only once per full page do we need a layout read. Keep the actual turn
  // being read even if it now belongs to the immediately preceding page.
  function beforeAppend(target:Pick<Conversation,'id'|'turns'>){
    // A regeneration displays a new prefix before the request finishes.
    // The async sender still closes over the original conversation.
    if(target.id!==id){
      const from=logic().transcript_range(target.turns.length,0,pageSize,undefined)[2]
      hold({id:target.id,from})
      return
    }
    hold({id,from:latest})
    if(total-latest<2*pageSize || !log.current)return
    const view=log.current
    const {top,bottom}=view.getBoundingClientRect()
    const next=logic().transcript_range(total+1,0,pageSize,latest)[0]
    // A small part of the preceding page can still be visible above the
    // selection or focused control. Preserve the user's actual target.
    const selection=window.getSelection()
    const focus=selection && !selection.isCollapsed ? selection.focusNode : document.activeElement
    const element=focus instanceof Element?focus:focus?.parentElement
    let reading=view.querySelector('dialog[open]')?.closest('[data-turn-index]')
    if(!reading && element && view.contains(element)){
      const bounds=element.getBoundingClientRect()
      if(bounds.bottom>top && bounds.top<bottom)reading=element.closest('[data-turn-index]')
    }
    for(const node of view.querySelectorAll<HTMLElement>('[data-turn-index]')){
      if(reading && reading!==node)continue
      const rect=node.getBoundingClientRect()
      if(!reading && rect.bottom<=top)continue
      const index=Number(node.dataset.turnIndex)
      if(index<next)move(current=>({...current,page:1}))
      anchor.current={id,index,top:rect.top-top}
      break
    }
  }
  useLayoutEffect(()=>{
    const reading=anchor.current
    anchor.current=undefined
    const view=log.current
    if(!view || !reading || reading.id!==id)return
    const node=view.querySelector<HTMLElement>('[data-turn-index="'+reading.index+'"]')
    if(node)view.scrollTop+=node.getBoundingClientRect().top-view.getBoundingClientRect().top-reading.top
  },[id,total])
  return {first,end,page,viewKey,setPage,resetPage,beforeAppend}
}
