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
  const index=logic().version_index(rows)
  return (id:string,turn:number,via?:string):Choices|undefined=>index.at(id,turn,via)
}
