export type Part='rail'|'chat'|'editor'|'comparison'
export type Bounds={min:number,max:number,vertical:boolean,direction:number}
type Layout={width:number,height:number,stageWidth:number,stageHeight:number,rail:number,stacked:boolean,split:boolean,drawer?:boolean}

export function bounds(part:Part,view:Layout):Bounds {
  const {width,height,stageWidth,stageHeight,rail,stacked,split}=view
  const range=(floor:number,ceiling:number,vertical:boolean,direction:number)=>{
    const max=Math.max(1,Math.floor(ceiling))
    return {min:Math.min(floor,max),max,vertical,direction}
  }
  switch(part){
    case 'rail':return view.drawer ?range(208,Math.min(380,width-42),true,1)
      :range(164,Math.min(420,width-(split && !stacked?680:354)),true,1)
    // A centred column gains one pixel at each edge.
    case 'chat':return range(248,stageWidth-24,true,2)
    case 'editor':return range(38,Math.max(38,Math.min(stageHeight*.62,stageHeight-112)),false,-1)
    case 'comparison':return stacked
      ?range(96,Math.max(60,Math.min(height*.63,height-218)),false,1)
      :range(272,width-rail-402,true,-1)
  }
}
export function within(value:number,limit:Bounds){
  return Math.round(Math.min(limit.max,Math.max(limit.min,value)))
}
export function keySize(key:string,value:number,limit:Bounds,step:number) {
  if(key==='Home')return limit.min
  if(key==='End')return limit.max
  const {vertical,direction}=limit
  const sign=Math.sign(direction)
  if(key===(vertical?'ArrowLeft':'ArrowUp'))return within(value-step*sign,limit)
  if(key===(vertical?'ArrowRight':'ArrowDown'))return within(value+step*sign,limit)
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
