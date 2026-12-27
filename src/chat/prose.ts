import {createElement,type ReactNode} from 'react'
import {Prose} from '../../native/generated/logic.js'
import {logic} from '../platform/logic.ts'

// Only these fixed elements can be emitted by the fast path. Every string is
// a slice of the original JS text and React handles all escaping.
const tags={
  [Prose.Bold]:'strong',[Prose.Em]:'em',[Prose.Code]:'code',[Prose.Paragraph]:'p',
  [Prose.H1]:'h1',[Prose.H2]:'h2',[Prose.H3]:'h3',[Prose.H4]:'h4',[Prose.H5]:'h5',[Prose.H6]:'h6',
  [Prose.List]:'ul',[Prose.Ordered]:'ol',[Prose.Item]:'li',[Prose.Quote]:'blockquote',
  [Prose.Head]:'thead',[Prose.Body]:'tbody',[Prose.Row]:'tr',[Prose.HeadingCell]:'th',[Prose.Cell]:'td'
} as const
const alignments=[undefined,'left','center','right'] as const
export type DocumentViews={
  link:(key:number,label:string,url:string)=>ReactNode
  table:(key:number,rows:ReactNode[])=>ReactNode
  code:(key:number,language:string,raw:string)=>ReactNode
}

export function prose(text:string,views?:DocumentViews):ReactNode[]|undefined{
  if(text.length>131072)return
  const plan=views?logic().document_plan(text):logic().prose_plan(text)
  if(!plan)return
  // The plan is immutable and self-contained. Traverse siblings once, with
  // inter-block whitespace matching the existing renderer.
  function read(words:Uint32Array,begin:number,end:number,level:'document'|'list'|'inline'):ReactNode[]{
    const nodes:ReactNode[]=[]
    for(let i=begin;i<end;){
      const kind=words[i] as Prose
      const limit=words[i+2]
      if(level==='list' || (level==='document' && i>begin))nodes.push('\n')
      if(kind===Prose.Text || kind===Prose.Link || kind===Prose.Fence){
        const part=text.slice(words[i+1],limit)
        if(kind===Prose.Text)nodes.push(part)
        else if(views && kind===Prose.Link){
          const at=part.indexOf('](')
          nodes.push(views.link(i,part.slice(0,at),part.slice(at+2)))
        }else if(views){
          const at=part.indexOf('\n')
          nodes.push(views.code(i,part.slice(0,at),part.slice(at+1)))
        }
        i+=3
        continue
      }
      if(kind===Prose.Table){
        if(views)nodes.push(views.table(i,read(words,i+3,limit,'inline')))
        i=limit
        continue
      }
      const list=kind===Prose.List || kind===Prose.Ordered || kind===Prose.Quote
      const leaf=kind===Prose.Code || kind===Prose.Bold || kind===Prose.Em
      const children=leaf?text.slice(words[i+1],limit):read(words,i+3,limit,list?'list':'inline')
      const cell=kind===Prose.HeadingCell || kind===Prose.Cell
      const textAlign=cell?alignments[words[i+1]]:undefined
      nodes.push(createElement(tags[kind],textAlign?{key:i,style:{textAlign}}:{key:i},children))
      i=leaf?i+3:limit
    }
    if(level==='list')nodes.push('\n')
    return nodes
  }
  return read(plan,0,plan.length,'document')
}
