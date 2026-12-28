import {logic} from '../platform/logic.ts'

export function panelSize(kind:'sidebar'|'field'|'window',start:{width:number,height:number},
  dx:number,dy:number,viewportWidth:number,viewportHeight:number) {
  const dialog=kind==='window'
  const core=logic()
  return {
    width:kind==='field'?start.width:core.panel_width(start.width,dx,viewportWidth,dialog),
    height:kind==='sidebar'?start.height:core.panel_height(start.height,dy,viewportHeight,dialog)
  }
}
