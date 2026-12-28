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

// Only accept a standalone table. Let the document parser validate the
// entire header and obtain cell alignments from its fixed-width triples.
export function streamTable(text:string,views:DocumentViews,previous?:StreamTable):StreamTable|undefined{
  if(text.length>131072 || !text.startsWith('|'))return
  const first=text.indexOf('\n')
  if(first<0 || text[first+1]!=='|')return
  const second=text.indexOf('\n',first+1)
  if(second<0)return
  const header=text.slice(0,second)
  let columns:Uint32Array,rows:ReactNode[]=[],start=second+1,used=0
  if(previous && previous.views===views && header===previous.header){
    columns=previous.columns
    // A line becomes immutable only at LF. Even an edit or a version
    // switch may reuse the rows if the whole sealed prefix still matches.
    const end=previous.text.lastIndexOf('\n')+1
    if(end<previous.text.length && text[previous.text.length]==='\n' && text.startsWith(previous.text)){
      start=previous.text.length+1
      rows=previous.rows.slice()
      used=previous.words
    }else if(text.startsWith(previous.text.slice(0,end))){
      start=end
      rows=previous.rows.slice(0,previous.rows.length-Number(end<previous.text.length))
      used=previous.stableWords
    }
  }else{
    const plan=logic().document_plan(header)
    if(!plan || plan[0]!==Prose.Table)return
    const align:number[]=[]
    for(let i=0;i<plan.length;i+=3){
      if(plan[i]===Prose.Link)return // Keep keyboard focus across GFM fallbacks.
      if(plan[i]===Prose.HeadingCell)align.push(plan[i+1])
    }
    columns=new Uint32Array(align)
  }
  const tail=text.slice(start)
  const plan=logic().stream_table_rows(tail,columns)
  if(!plan || used+plan.length>8192*3)return
  let stableWords=used+plan.length
  if(!text.endsWith('\n'))for(let i=0;i<plan.length;i=plan[i+2])stableWords=used+i
  // Avoid retaining an entire old snapshot through each small text slice.
  const source=rows.length ? tail.split('').join('') : tail
  rows.push(...renderPlan(source,plan,views,rows.length))
  return {text,header,columns,rows,views,words:used+plan.length,stableWords}
}

type StreamItems={
  text:string,marker:number,units:number,words:number,items:ReactNode[],content:ReactNode
}

// A sealed list item includes LF, a quote includes two LFs. Revalidate the
// entire prefix even on a version switch and always reparse the open item.
export function streamItems(text:string,previous?:StreamItems):StreamItems|undefined{
  if(text.length<512 || text.length>131072 || !/^(?:[-+*>]|1[.)]) /.test(text))return
  const prior=previous?.units && text.startsWith(previous.text.slice(0,previous.units))?previous:undefined
  const start=prior?.units??0,used=prior?.words??0
  const tail=text.slice(start)
  if(text[0]!=='>' && tail.includes('\n\n'))return // Mixed content or loose list.
  const plan=logic().stream_items(tail,prior?.marker??0)
  if(!plan || used+plan.length-3>8192*3)return
  const marker=plan[plan.length-3],units=start+plan[plan.length-2],words=used+plan[plan.length-1]
  // Top-level nodes alternate with LF. Discard the separator and open item.
  const items=prior?prior.items.slice(0,prior.units===prior.text.length?undefined:-2):[]
  if(plan.length>3){
    // Detach new slices so each retained item cannot pin a full old reply.
    const source=start && tail.length>1?[tail[0],tail.slice(1)].join(''):tail
    const added=renderPlan(source,plan.subarray(0,-3),undefined,Math.ceil(items.length/2))
    for(const item of added){
      if(items.length)items.push('\n')
      items.push(item)
    }
  }
  const token=String.fromCharCode(marker)
  const content=token==='>'?items:createElement(token==='.' || token===')'?'ol':'ul',null,'\n',items,'\n')
  return {text,marker,units,words,items,content}
}

function renderPlan(text:string,plan:Uint32Array,views?:DocumentViews,firstRow?:number){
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
      const key=firstRow!==undefined && begin===0 ? firstRow+nodes.length : i
      nodes.push(createElement(tags[kind],textAlign?{key,style:{textAlign}}:{key},children))
      i=leaf?i+3:limit
    }
    if(level==='list')nodes.push('\n')
    return nodes
  }
  return read(plan,0,plan.length,firstRow===undefined?'document':'inline')
}
