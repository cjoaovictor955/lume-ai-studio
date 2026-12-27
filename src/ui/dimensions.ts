import {logic} from '../platform/logic.ts'

export type Part='rail'|'chat'|'editor'|'comparison'
export type Bounds={min:number,max:number,vertical:boolean,direction:number}
type Layout={width:number,height:number,stageWidth:number,stageHeight:number,rail:number,stacked:boolean,split:boolean,drawer?:boolean}

export function bounds(part:Part,view:Layout):Bounds {
  const flags=(view.stacked?1:0)|(view.split?2:0)|(view.drawer?4:0)
  return logic().pane_bounds(part,view.width,view.height,view.stageWidth,view.stageHeight,view.rail,flags)
}
export function within(value:number,limit:Bounds){
  return logic().pane_size(value,limit.min,limit.max)
}
export function keySize(key:string,value:number,limit:Bounds,step:number) {
  return logic().pane_key(key,value,limit.min,limit.max,limit.vertical,limit.direction,step)
}
export function frameSize(shown:number,target:number,elapsed:number) {
  return logic().pane_frame(shown,target,elapsed)
}

export function sizeKey(part:Part,suffix:string,stacked:boolean,preset?:number|'fluid',drawer=false) {
  const width=part==='chat'?'.'+(preset??'fluid'):''
  const layout=drawer && part==='rail'?'.drawer':stacked?'.small':'.large'
  return 'lume.size.1.'+part+layout+width+suffix
}
export function savedSize(raw:string|null) {
  if(!raw || !/^\d{1,5}$/.test(raw))return
  const value=Number(raw)
  if(value>0)return value
}
