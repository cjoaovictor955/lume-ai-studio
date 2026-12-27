import type {HistoryEntry} from '../chat/chat.ts'
import type {Side} from './versions.ts'
import {ancestorLayers} from './branchGraph.ts'

// The sidebar index holds navigation coordinates only, never message contents.
export type Link={parent:string,at:number,index:number,side:Side,created:number}
type Row={id:string,link?:Link|null}
export type Point={id:string,index:number}
export type VersionTarget=Point & {side:Side}
export type Step={position:number,count:number,previous?:VersionTarget,next?:VersionTarget}
export type Choices=Partial<Record<Side,Step>>

export function versionLink(chat:Pick<HistoryEntry,'id'|'updated'|'branch'> & {turns:{answer:{finishedAt?:number,text:string}}[]}):Link|null {
  const b=chat.branch
  if(!b || b.manual || typeof b.parent!=='string' || b.parent===chat.id || !Number.isSafeInteger(b.at) || b.at<0)return null
  // Before 1.9.3 only the localized action was persisted. VCS and manual
  // branches have their own context and stay in the full tree.
  const side=b.change??(
    ['Pergunta editada','Edited question','Pregunta editada'].includes(b.kind)?'prompt':
    ['Nova resposta','New response','Nueva respuesta','Trecho regenerado','Resposta editada'].includes(b.kind)?'answer':undefined)
  if(side!=='answer' && side!=='prompt')return null
  const index=b.fresh || (!b.change && side==='prompt' && b.at>=chat.turns.length)?0:b.at
  if(!chat.turns[index])return null
  return {parent:b.parent,at:b.at,index,side,created:b.created??chat.turns[index].answer.finishedAt??chat.updated}
}

// A fresh edit can map (chat A, turn 6) to (chat B, turn 0). The slot
// stays on A even when browsing a chain of alternatives on B.
export function versionSlot(at:ReturnType<typeof versionIndex>,origin:Point,shown?:Point){
  return shown?at(shown.id,shown.index,origin.id):at(origin.id,origin.index)
}

const key=(p:Point,side:Side)=>p.id+'/'+p.index+'/'+side

// A regenerated answer shares the prompt at its own turn. Encoding the
// prompt immediately before the answer makes both cutoffs strict.
function indexedOwner(links:Map<string,Link>){
  const ids=Array.from(links.keys())
  const positions=new Map<string,number>()
  for(let i=0;i<ids.length;i++)positions.set(ids[i],i)
  const first=new Uint32Array(2*ids.length)
  let i=0
  for(const link of links.values()){
    if(!Number.isInteger(link.index) || link.index<0 || link.index>0x7fffffff)return
    first[2*i]=positions.get(link.parent)??ids.length
    first[2*i+1]=2*link.index+Number(link.side==='answer')
    i++
  }
  const layers=ancestorLayers(first)
  return (point:Point,side:Side):Point|undefined=>{
    const position=positions.get(point.id)
    if(position===undefined)return point
    const slot=2*point.index+Number(side==='answer')
    if(slot>=first[2*position+1])return point
    let cursor=position
    for(let i=layers.length-1;i>=0;i--){
      const layer=layers[i]
      if(slot<layer[2*cursor+1] && layer[2*cursor]<ids.length)cursor=layer[2*cursor]
    }
    // The last edge can lead outside the link table, e.g. to a manual
    // branch or to an original that has not yet arrived via sync.
    const id=ids[cursor]
    if(slot>=first[2*cursor+1])return {id,index:point.index}
    if(first[2*cursor]===ids.length)return {id:links.get(id)!.parent,index:point.index}
    // Still sharing after more jumps than links implies a cycle. Resolve
    // just this coordinate with the original first-visit semantics below.
  }
}

// Edits at a later turn share their earlier messages. A new answer shares
// the question, while an edited question starts its own set of answers.
export function versionIndex(rows:readonly Row[]) {
  const links=new Map<string,Link>()
  for(const row of rows)if(row.link)links.set(row.id,row.link)
  if(!links.size)return ()=>undefined
  const ids=new Set<string>()
  for(const row of rows)ids.add(row.id)
  const indexed=indexedOwner(links)
  const owners=new Map<string,Point>()
  function owner(point:Point,side:Side) {
    if(indexed && Number.isSafeInteger(point.index) && point.index>=0){
      const source=indexed(point,side)
      if(source)return source
    }
    let cursor=point
    const seen=new Set<string>()
    for(;;){
      const k=key(cursor,side)
      if(seen.has(k))break
      const known=owners.get(k)
      if(known){cursor=known;break}
      const link=links.get(cursor.id)
      if(!link || cursor.index>link.index || (cursor.index===link.index && (side==='answer' || link.side==='prompt')))break
      seen.add(k)
      cursor={id:link.parent,index:cursor.index}
    }
    for(const k of seen)owners.set(k,cursor)
    return cursor
  }
  const parent=new Map<string,Point>()
  const groups=new Map<string,Point[]>()
  const roots=new Map<string,Point>()
  function root(point:Point,side:Side) {
    const path=new Set<string>()
    let cursor=point
    for(;;){
      const k=key(cursor,side)
      const known=roots.get(k)
      if(known){cursor=known;break}
      const previous=parent.get(k)
      if(!previous || path.has(k))break
      path.add(k)
      cursor=previous
    }
    for(const k of path)roots.set(k,cursor)
    return cursor
  }
  for(const [id,link] of links){
    parent.set(key({id,index:link.index},link.side),owner({id:link.parent,index:link.at},link.side))
  }
  for(const [id,link] of links){
    const point={id,index:link.index}
    const first=root(point,link.side)
    const k=key(first,link.side)
    const group=groups.get(k)??(ids.has(first.id)?[first]:[])
    if(id!==first.id)group.push(point)
    groups.set(k,group)
  }
  const steps=new Map<string,Step>()
  for(const [k,group] of groups){
    if(group.length<2)continue
    const side=k.endsWith('/answer')?'answer':'prompt'
    const time=(p:Point)=>key(p,side)===k?-Infinity:links.get(p.id)!.created
    group.sort((a,b)=>time(a)-time(b)||a.id.localeCompare(b.id))
    group.forEach((point,i)=>steps.set(key(point,side),{
      position:i+1,count:group.length,
      previous:i?{...group[i-1],side}:undefined,
      next:i+1<group.length?{...group[i+1],side}:undefined
    }))
  }
  return (id:string,index:number,via?:string):Choices|undefined=>{
    if(!steps.size)return
    function at(side:Side){
      const source=owner({id,index},side)
      const step=steps.get(key(source,side))
      if(!step)return
      // An edited question may have started from a regenerated answer.
      // Return through that exact continuation when the message is shared.
      function destination(to?:VersionTarget){
        if(!to)return
        for(const candidate of [via,links.get(source.id)?.parent]){
          if(!candidate || !ids.has(candidate))continue
          const shared=owner({id:candidate,index:to.index},side)
          if(shared.id===to.id && shared.index===to.index)return {...to,id:candidate}
        }
        return to
      }
      return {...step,previous:destination(step.previous),next:destination(step.next)}
    }
    const prompt=at('prompt')
    const answer=at('answer')
    if(prompt || answer)return {prompt,answer}
  }
}
