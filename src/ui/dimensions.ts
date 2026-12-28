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

// Chat panes and the Work/Code sidebar belong to a profile. Fields and
// dialogs use device-wide preferences. No conversation data is stored here.
export function resetSizes(store:Storage,suffix:string) {
  const keys:string[]=[]
  for(let i=0;i<store.length;i++){
    const key=store.key(i)
    if(!key)continue
    const pane=/^lume\.size\.1\.(?:rail\.(?:drawer|small|large)|(?:editor|comparison)\.(?:small|large)|chat\.(?:small|large)\.(?:fluid|\d+))/.exec(key)
    const sidebar=/^lume\.resize\.1\.sidebar\.(?:work|code)(.*)\.(?:small|large)$/.exec(key)
    if((pane&&key.slice(pane[0].length)===suffix)||sidebar?.[1]===suffix||
      /^lume\.resize\.1\.(?:window|field)\..+\.(?:small|large)$/.test(key))keys.push(key)
  }
  for(const key of keys)store.removeItem(key)
}
