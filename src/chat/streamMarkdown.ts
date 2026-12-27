import type {Root} from 'mdast'
import {markdown} from '../../native/modules.ts'
import {lazyWasm} from '../platform/wasm.ts'
import {markdownNeedsContext,markdownPartsTypeScript,markdownSize} from './streamActivity.ts'

const load=lazyWasm(markdown)

// Copying UTF-16 only pays off for a large backlog with many short lines.
function denseParts(text:string) {
  if(text.length<8192 || text.length>131072)return
  let next=0
  for(let i=0;i<16;i++){
    next=text.indexOf('\n',next)+1
    if(!next || next>512)return
  }
  const wasm=load()
  if(!wasm)return
  const {memory,INPUT,OUTPUT,capacity,run}=wasm
  if(!(memory instanceof WebAssembly.Memory) || !(INPUT instanceof WebAssembly.Global) ||
    !(OUTPUT instanceof WebAssembly.Global) || typeof capacity!=='function' || typeof run!=='function')
    throw new TypeError('Invalid Lume markdown module')
  if(text.length>capacity())return
  const input=new Uint16Array(memory.buffer,Number(INPUT.value),text.length)
  for(let i=0;i<text.length;i++)input[i]=text.charCodeAt(i)
  if(run(text.length)!==1)return
  const output=new Uint32Array(memory.buffer,Number(OUTPUT.value),1+Math.floor(text.length/markdownSize))
  const parts:string[]=[]
  let start=0
  for(let i=1;i<=output[0];i++){
    parts.push(text.slice(start,output[i]-2))
    start=output[i]
  }
  parts.push(text.slice(start))
  return parts
}

type Sample={text:string,blocks:string[]}

// Only a blank line outside a container seals a block. Confirm the entire
// prefix before reuse (version changes and edits need not be appends).
export function sampleMarkdown(text:string,previous?:Sample):Sample {
  if(text.length<markdownSize)return {text,blocks:[text]}
  let start=0
  if(previous && previous.blocks.length>1){
    const offset=previous.text.length-previous.blocks.at(-1)!.length
    if(text.length>offset && text.slice(0,offset)===previous.text.slice(0,offset))start=offset
  }
  const tail=text.slice(start)
  // Even a tiny new suffix may define a link referenced by an earlier block.
  if(markdownNeedsContext(tail))return {text,blocks:[text]}
  const blocks:string[]=[]
  // Slice from this snapshot so old strings don't retain every past buffer.
  if(previous && start){
    for(let i=0,offset=0;offset<start;i++){
      const end=offset+previous.blocks[i].length
      blocks.push(text.slice(offset,end))
      offset=end+2
    }
  }
  if(tail.length<markdownSize || !tail.includes('\n\n') || compactFence(tail))blocks.push(tail)
  else for(const block of denseParts(tail) ?? markdownPartsTypeScript(tail))blocks.push(block)
  return {text,blocks}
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
