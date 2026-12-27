import {useSyncExternalStore} from 'react'
import type {Turn} from './chat.ts'

type Frame=Readonly<{turn:Turn,tokens:number,omitted:number}>

// One store per reply. Only the active exchange and meter subscribe. The
// request owns checkpoints and commits even if no view is mounted or painted.
export function streamFrame(initial:Frame){
  let current=initial
  const listeners=new Set<()=>void>()
  return {
    read:()=>current,
    subscribe(listener:()=>void){
      listeners.add(listener)
      return ()=>{listeners.delete(listener)}
    },
    publish(next:Frame){
      current=next
      for(const listener of listeners)listener()
    }
  }
}

export type StreamFrame=ReturnType<typeof streamFrame>
const empty=()=>undefined
const inactive=()=>empty
export function useFrame(frame?:StreamFrame){
  const read=frame?.read??empty
  return useSyncExternalStore<Frame|undefined>(frame?.subscribe??inactive,read,read)
}
