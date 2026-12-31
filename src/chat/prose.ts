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

export function prose(text:string,views?:DocumentViews,defer=false):ReactNode[]|undefined{
  if(text.length>131072)return
  if(views && defer){
    const page=logic().page_plan(text)
    if(!page)return
    const wide=page[page.length-2],narrow=page[page.length-1]
    const nodes=renderPlan(text,page.subarray(0,-2),views)
    if(!wide)return nodes
    const style={'--wide-lines':wide/10+'lh','--narrow-lines':narrow/10+'lh'}
    return [createElement('div',{className:'reply-page',style,key:0},nodes)]
  }
  const plan=views?logic().document_plan(text):logic().prose_plan(text)
  if(plan)return renderPlan(text,plan,views)
}

type StreamTable={
  text:string,header:string,columns:Uint32Array,rows:ReactNode[],views:DocumentViews
  words:number,stableWords:number
}

const noColumns=new Uint32Array()

// Retained rows or items must not pin each historical snapshot through
// the small strings referenced by their React nodes.
function openFragment(text:string,start:number,retained:boolean){
  const tail=text.slice(start)
  return retained && tail.length>1?[tail[0],tail.slice(1)].join(''):tail
}

export function streamTable(text:string,views:DocumentViews,previous?:StreamTable):StreamTable|undefined{
  if(text.length>131072 || !text.startsWith('|'))return
  const prior=previous?.views===views?previous:undefined
  const page=logic().table_snapshot(text,prior?.text??'',prior?.columns??noColumns,
    prior?.rows.length??0,prior?.words??0,prior?.stableWords??0)
  if(!page)return
  const [headerEnd,start,keep,words,stableWords,count]=page.subarray(-6)
  const columns=count?page.slice(-6-count,-6):prior!.columns
  const rows=keep?prior!.rows.slice(0,keep):[]
  if(page.length>6+count)renderPlan(openFragment(text,start,!!keep),page.subarray(0,-6-count),views,rows)
  return {text,header:text.slice(0,headerEnd),columns,rows,views,words,stableWords}
}

type StreamItems={
  text:string,marker:number,units:number,words:number,items:ReactNode[],content:ReactNode
}

export function streamItems(text:string,previous?:StreamItems):StreamItems|undefined{
  // Reject ordinary paragraphs before crossing the Wasm boundary on each frame.
  if(text.length<512 || text.length>131072 || !/^(?:[-+*>]|1[.)]) /.test(text))return
  const plan=logic().item_snapshot(text,previous?.text??'',previous?.units??0,
    previous?.marker??0,previous?.words??0)
  if(!plan)return
  const [marker,units,words,start,kind]=plan.subarray(-5)
  // Top-level nodes alternate with LF. Discard the separator and open item.
  const items=start && previous?previous.items.slice(0,start===previous.text.length?undefined:-2):[]
  if(plan.length>5)renderPlan(openFragment(text,start,!!start),plan.subarray(0,-5),undefined,items)
  const content=kind===Prose.Quote?items:createElement(kind===Prose.Ordered?'ol':'ul',null,'\n',items,'\n')
  return {text,marker,units,words,items,content}
}

function renderPlan(text:string,plan:Uint32Array,views?:DocumentViews,retained?:ReactNode[]){
  // The plan is immutable and self-contained. Traverse siblings once, with
  // inter-block whitespace matching the existing renderer.
  function read(words:Uint32Array,begin:number,end:number,level:'document'|'list'|'inline'):ReactNode[]{
    // Top-level item nodes alternate with LF. Table rows are contiguous.
    // Use the existing keys even when a single open item is replaced.
    const append=begin===0 && retained!==undefined
    const nodes:ReactNode[]=append?retained:[]
    let nextKey=append && !views?Math.ceil(nodes.length/2):nodes.length
    for(let i=begin;i<end;){
      const kind=words[i] as Prose
      const limit=words[i+2]
      if(level==='list' || (level==='document' && nodes.length))nodes.push('\n')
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
      const key=append?nextKey++:i
      nodes.push(createElement(tags[kind],textAlign?{key,style:{textAlign}}:{key},children))
      i=leaf?i+3:limit
    }
    if(level==='list')nodes.push('\n')
    return nodes
  }
  return read(plan,0,plan.length,retained && views?'inline':'document')
}
