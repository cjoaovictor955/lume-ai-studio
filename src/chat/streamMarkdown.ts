import type {Root} from 'mdast'
import {markdown} from '../../native/modules.ts'
import {lazyWasm} from '../platform/wasm.ts'
import {logic} from '../platform/logic.ts'
import {markdownNeedsContext,markdownPartsTypeScript,markdownSize} from './streamActivity.ts'

const load=lazyWasm(markdown)

type Cursor={read:number,marker:number,width:number}
type Sample={text:string,blocks:string[],cursor?:Cursor|'unbroken'|'global'}

// Copying UTF-16 only pays off for a large backlog with many short lines.
function denseParts(text:string,blocks:string[],cursor?:Cursor):Cursor|undefined {
  const read=cursor?.read??0
  // A cut needs a newline plus two units of lookahead. Don't repeatedly
  // send a growing unfinished line to Rust while waiting for either.
  const end=cursor ? text.lastIndexOf('\n',text.length-3)+3 : text.length
  if(cursor && end<=read+2){
    blocks.push(text)
    return cursor
  }
  const count=end-read
  if(count>131072)return
  let next=0
  for(let i=0;!cursor && i<16;i++){
    next=text.indexOf('\n',next)+1
    if(!next || next>512)return
  }
  const wasm=load()
  if(!wasm)return
  const {memory,INPUT,OUTPUT,capacity,run}=wasm
  if(!(memory instanceof WebAssembly.Memory) || !(INPUT instanceof WebAssembly.Global) ||
    !(OUTPUT instanceof WebAssembly.Global) || typeof capacity!=='function' || typeof run!=='function')
    throw new TypeError('Invalid Lume markdown module')
  if(count>capacity())return
  const input=new Uint16Array(memory.buffer,Number(INPUT.value),count)
  for(let i=0;i<count;i++)input[i]=text.charCodeAt(read+i)
  if(run(count,read,cursor?.marker??0,cursor?.width??0)!==1)return
  const output=new Uint32Array(memory.buffer,Number(OUTPUT.value),4+Math.ceil(count/markdownSize))
  let start=0
  for(let i=0;i<output[0];i++){
    const cut=output[4+i]
    blocks.push(text.slice(start,cut-2))
    start=cut
  }
  blocks.push(text.slice(start))
  // Keep only numbers. Other concurrent messages reuse the same Wasm buffers.
  return {read:output[1],marker:output[2],width:output[3]}
}

// Only a blank line outside a container seals a block. Confirm the entire
// prefix before reuse (version changes and edits need not be appends).
export function sampleMarkdown(text:string,previous?:Sample):Sample {
  if(text.length<markdownSize)return {text,blocks:[text]}
  let start=0,search=0
  let cursor:Cursor|undefined
  if(previous?.cursor && text.length>=previous.text.length &&
    text.slice(0,previous.text.length)===previous.text){
    if(previous.cursor==='global')return {text,blocks:[text],cursor:'global'}
    if(previous.cursor==='unbroken')search=previous.text.length-1
    else {
      start=previous.text.length-previous.blocks.at(-1)!.length
      cursor=previous.cursor
    }
  }else if(previous && previous.blocks.length>1){
    const offset=previous.text.length-previous.blocks.at(-1)!.length
    if(text.length>offset && text.slice(0,offset)===previous.text.slice(0,offset))start=offset
  }
  const tail=text.slice(start)
  // Until the first blank line no split is possible. When it arrives,
  // check the entire text, including definitions in the original prefix.
  const split=!!cursor || (tail.length>=markdownSize && tail.includes('\n\n',search))
  if(!start && !split)return {text,blocks:[text],cursor:'unbroken'}
  // Even a tiny new suffix may define a link referenced by an earlier block.
  if(markdownNeedsContext(cursor ? tail.slice(cursor.read) : tail))return {text,blocks:[text],cursor:'global'}
  const blocks:string[]=[]
  // Slice from this snapshot so old strings don't retain every past buffer.
  if(previous && start){
    for(let i=0,offset=0;offset<start;i++){
      const end=offset+previous.blocks[i].length
      blocks.push(text.slice(offset,end))
      offset=end+2
    }
  }
  const literal=split && !cursor && compactFence(tail)
  if(split && tail.length>=8192 && (previous || !literal)){
    const next=denseParts(tail,blocks,cursor)
    if(next)return {text,blocks,cursor:next}
  }
  if(split && !literal)for(const block of markdownPartsTypeScript(tail))blocks.push(block)
  else blocks.push(tail)
  return {text,blocks}
}

// React keeps the first equal string received by a memoized block. A slice
// can therefore pin a different full answer buffer at each refresh. Give
// small displayed fragments their own storage, including the open tail (it
// may become a closed block without ever changing again).
type ReplySample={sample:Sample,display:string[]}
export function sampleReply(text:string,previous?:ReplySample):ReplySample{
  const sample=sampleMarkdown(text,previous?.sample)
  const parts=streamBlocks(sample.blocks,previous)
  if(parts.length===1)return {sample,display:parts}
  const display=parts.map((part,i)=>{
    const old=previous?.display[i]
    if(part===old)return old
    if(part.length<2 || part.length>32768)return part
    // Join two pieces instead of allocating a temporary array per code unit.
    return [part[0],part.slice(1)].join('')
  })
  return {sample,display}
}

// The ordinary scanner stops at the first container. Let Rust validate
// pages within that final block, never sending a whole giant reply to Wasm.
export function streamBlocks(blocks:string[],previous?:ReplySample){
  const last=blocks.length-1
  const text=blocks[last]
  if(!text || text.length<markdownSize || !text.includes('\n\n') ||
    (text.length<8192 && !text.includes('\n\n#')))return blocks
  const out=blocks.slice(0,last)
  let start=0
  if(previous && previous.sample.blocks.length===blocks.length &&
    previous.display.length>blocks.length && text.startsWith(previous.sample.blocks[last])){
    for(let i=last;i<previous.display.length-1;i++){
      const end=start+previous.display[i].length
      out.push(text.slice(start,end))
      start=end+2
    }
  }
  while(text.length-start>=markdownSize){
    const offset=start
    const window=text.slice(offset,offset+131072)
    if(window.length<8192 && !window.includes('\n\n#'))break
    const cuts=logic().document_boundaries(window,markdownSize)
    if(!cuts.length)break
    for(const end of cuts){
      out.push(text.slice(start,offset+end-2))
      start=offset+end
    }
    if(offset+window.length===text.length)break
  }
  if(!start)return blocks
  out.push(text.slice(start))
  return out
}

// A top-level, unindented fence has literal contents. Let remark parse its
// opener and language, then restore the literal before HTML conversion. This
// preserves the normal Markdown component tree, escaping and code controls.
export function compactFence(text:string) {
  if(text.length<4096)return
  const open=/^(?:[A-Za-z][^<\n]{0,512}\n\n)?(`{3,}|~{3,})[^`~\n]*\n/.exec(text)
  if(!open || text.includes('\r') || text.includes('\0'))return
  const start=open[0].length
  const close=text.indexOf(open[1],start)
  // Multiple fences, indented closers or any ambiguous syntax use normal GFM.
  if(close>=0 && (text[close-1]!=='\n' || !/^[ \t]*\n?$/.test(text.slice(close+open[1].length))))return
  let end=close<0 ? text.length : close
  if(text[end-1]==='\n')end--
  function restore(){
    return (tree:Root)=>{
      const code=tree.children.at(-1)
      if(code?.type!=='code')throw new Error('Expected fenced code')
      code.value=text.slice(start,end)
    }
  }
  return {source:open[0],restore}
}
