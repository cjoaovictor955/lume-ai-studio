import type {Root} from 'mdast'
import {markdown} from '../../native/modules.ts'
import {lazyWasm} from '../platform/wasm.ts'
import {logic} from '../platform/logic.ts'
import {appendMarkdownSlices,markdownSize} from './streamActivity.ts'

const load=lazyWasm(markdown)
const detachedLimit=32768

type Cursor={read:number,marker:number,width:number}
type Sample={text:string,blocks:string[],cursor?:Cursor|'unbroken'|'global'}

// Copying UTF-16 only pays off for a large backlog with many short lines.
function denseParts(text:string,blocks:string[],count:number,cursor?:Cursor):Cursor|undefined {
  const read=cursor?.read??0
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
  appendMarkdownSlices(text,blocks,output.subarray(4,4+output[0]))
  // Keep only numbers. Other concurrent messages reuse the same Wasm buffers.
  return {read:output[1],marker:output[2],width:output[3]}
}

export function sampleMarkdown(text:string,previous?:Sample):Sample {
  return sampleBlocks(text,previous)
}

function sampleBlocks(text:string,previous?:Sample,display?:string[]):Sample {
  if(text.length<markdownSize)return {text,blocks:[text]}
  const {markdown_window,MarkdownWindow}=logic()
  const [mode,start,count]=markdown_window(text,previous,markdownSize)
  if(mode===MarkdownWindow.Unbroken)return {text,blocks:[text],cursor:'unbroken'}
  if(mode===MarkdownWindow.Global)return {text,blocks:[text],cursor:'global'}
  const resume=mode===MarkdownWindow.Resume || mode===MarkdownWindow.Waiting
  const cursor=resume && typeof previous?.cursor==='object' ? previous.cursor : undefined
  const tail=text.slice(start)
  const blocks:string[]=[]
  // Rust confirmed the sealed prefix. Its small display fragments already
  // own their storage, so reuse them without comparing their content again.
  // Large slices still need to come from the current snapshot.
  if(previous && start){
    for(let i=0,offset=0;offset<start;i++){
      const end=offset+previous.blocks[i].length
      const old=display?.[i]
      blocks.push(old && old.length<=detachedLimit && old.length===end-offset ? old : text.slice(offset,end))
      offset=end+2
    }
  }
  if(mode===MarkdownWindow.Waiting && cursor){
    blocks.push(tail)
    return {text,blocks,cursor}
  }
  if(count){
    const next=denseParts(tail,blocks,count,cursor)
    if(next)return {text,blocks,cursor:next}
  }
  if(mode!==MarkdownWindow.Literal)appendMarkdownSlices(tail,blocks)
  else blocks.push(tail)
  return {text,blocks}
}

// React keeps the first equal string received by a memoized block. A slice
// can therefore pin a different full answer buffer at each refresh. Give
// small displayed fragments their own storage, including the open tail (it
// may become a closed block without ever changing again).
type ReplySample={sample:Sample,display:string[]}
export function sampleReply(text:string,previous?:ReplySample):ReplySample{
  const sample=sampleBlocks(text,previous?.sample,previous?.display)
  const parts=streamBlocks(sample.blocks,previous)
  if(parts.length===1)return {sample,display:parts}
  const display=parts.map((part,i)=>{
    const old=previous?.display[i]
    if(part===old)return old
    if(part.length<2 || part.length>detachedLimit)return part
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
  if(!text || text.length<markdownSize)return blocks
  const page=logic().stream_boundaries(text,markdownSize,last,previous)
  if(page.length<=2 && !page[0])return blocks
  const out=blocks.slice(0,last)
  if(previous){
    for(let i=last;i<last+page[0];i++)out.push(previous.display[i])
  }
  return appendMarkdownSlices(text,out,page.subarray(2),page[1])
}

// A top-level, unindented fence has literal contents. Let remark parse its
// opener and language, then restore the literal before HTML conversion. This
// preserves the normal Markdown component tree, escaping and code controls.
export function compactFence(text:string) {
  if(text.length<4096)return
  const bounds=logic().compact_fence(text)
  if(!bounds)return
  const [start,end]=bounds
  function restore(){
    return (tree:Root)=>{
      const code=tree.children.at(-1)
      if(code?.type!=='code')throw new Error('Expected fenced code')
      code.value=text.slice(start,end)
    }
  }
  return {source:text.slice(0,start),restore}
}
