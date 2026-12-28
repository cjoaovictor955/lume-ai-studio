import {useLayoutEffect,useState} from 'react'

// Making the whole document inert for a single frame forces a style pass
// through both transcripts. Gate input before paint, and use native inert
// as well if a read stalls (including an IndexedDB transaction in another tab).
const inputs=['click','auxclick','pointerdown','keydown','beforeinput','paste','drop','submit','cancel']
function block(event:Event){
  if(event.cancelable)event.preventDefault()
  event.stopImmediatePropagation()
}
export function useChatLock(){
  const [opening,hold]=useState(false)
  const [slow,setSlow]=useState(false)
  useLayoutEffect(()=>{
    if(!opening)return
    for(const name of inputs)window.addEventListener(name,block,true)
    const delay=setTimeout(()=>setSlow(true),100)
    return ()=>{
      clearTimeout(delay)
      for(const name of inputs)window.removeEventListener(name,block,true)
      setSlow(false)
    }
  },[opening])
  return {opening,hold,locked:opening && slow}
}
