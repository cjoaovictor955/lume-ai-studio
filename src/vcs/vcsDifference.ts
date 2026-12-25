import {firstDifference} from './vcsPreview.ts'

// The line and column count code points, not UTF-16 units. Keep excerpts small
// even when an answer consists of a single long line.
export function differenceContext(actual:string,expected:string) {
  const position=firstDifference(actual,expected)
  if(!position)return
  const a=actual.replace(/\r\n?/g,'\n'),b=expected.replace(/\r\n?/g,'\n')
  let offset=0
  while(a.codePointAt(offset)===b.codePointAt(offset) && offset<a.length){
    offset+=a.codePointAt(offset)!>0xffff?2:1
  }
  const start=Math.max(0,offset-32)
  const prefix=(start?'…':'')+a.slice(start,offset).replace(/^[\uDC00-\uDFFF]/,'')
  function excerpt(value:string){
    const point=value.codePointAt(offset)
    const char=point===undefined?'':String.fromCodePoint(point)
    const end=offset+char.length+40
    const suffix=value.slice(offset+char.length,end).replace(/[\uD800-\uDBFF]$/,'')+(end<value.length?'…':'')
    return {prefix,char,suffix}
  }
  return {...position,actual:excerpt(a),expected:excerpt(b)}
}
