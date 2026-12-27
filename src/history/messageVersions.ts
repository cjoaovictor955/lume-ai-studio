import type {HistoryEntry} from '../chat/chat.ts'
import type {Side} from './versions.ts'
import {logic} from '../platform/logic.ts'

// The sidebar index holds navigation coordinates only, never message contents.
export type Link={parent:string,at:number,index:number,side:Side,created:number}
type Row={id:string,link?:Link|null}
export type Point={id:string,index:number}
export type VersionTarget=Point & {side:Side}
export type Step={position:number,count:number,previous?:VersionTarget,next?:VersionTarget}
export type Choices=Partial<Record<Side,Step>>

export function versionLink(chat:Pick<HistoryEntry,'id'|'updated'|'branch'> & {turns:{answer:{finishedAt?:number,text:string}}[]}):Link|null {
  return logic().version_link(chat)
}

export function versionSlot(at:ReturnType<typeof versionIndex>,origin:Point,shown?:Point):Choices|undefined {
  return logic().version_slot(at,origin,shown)
}

export function versionIndex(rows:readonly Row[]) {
  const ids=new Map<string,number>(),values:string[]=[]
  function intern(id:string){
    let key=ids.get(id)
    if(key===undefined)ids.set(id,key=values.push(id)-1)
    return key
  }
  // Leave unrelated chats out of the ancestor table. An ID mentioned by
  // a link can be absent from the local snapshot during synchronization.
  let links:Float64Array|undefined, used=0
  for(const row of rows){
    const link=row.link
    if(!link)continue
    links??=new Float64Array(rows.length*6)
    links[used++]=intern(row.id)
    links[used++]=intern(link.parent)
    links[used++]=typeof link.at==='number'?link.at:NaN
    links[used++]=typeof link.index==='number'?link.index:NaN
    links[used++]=Number(link.side==='answer')
    links[used++]=typeof link.created==='number'?link.created:0
  }
  const present=new Uint8Array(ids.size)
  if(links)for(const row of rows){
    const id=ids.get(row.id)
    if(id!==undefined)present[id]=1
  }
  const index=logic().version_index(ids,values,present,links?.subarray(0,used)??new Float64Array())
  return (id:string,turn:number,via?:string):Choices|undefined=>index.at(id,turn,via)
}
