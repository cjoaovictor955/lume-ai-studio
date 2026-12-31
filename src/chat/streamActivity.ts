import type { Answer, Source } from './chat.ts'
import {logic} from '../platform/logic.ts'

// Project the same accumulated intervals used by applyEvent onto the live clock.
export function reasoningStart(start:number, answer:Answer) {
  return start+(answer.elapsed-answer.reasoningMs)
}

export function publicLink(raw?:string) {
  if(typeof raw!=='string' || !/^https?:\/\//i.test(raw))return
  try {
    const link=new URL(raw)
    if(!link.username && !link.password)return link
  }catch{ /* The provider can still be streaming a partial URL. */ }
}

type ResearchLink={url:string,host:string,title:string,cited:boolean}
export function researchLinks(sources:readonly Source[]):ResearchLink[]{
  return sources.length?logic().research_links(sources,publicLink):[]
}

// Short replies refresh quickly. Large replies still coalesce multiple chunks
// so a full Markdown parse doesn't compete with every animation frame.
export function markdownInterval(length:number) {
  return Math.min(360,45+Math.floor(length/105))
}

export function markdownNeedsContext(text:string) {
  return logic().markdown_needs_context(text)
}

export const markdownSize=1800
export function markdownParts(text:string) {
  if(text.length<markdownSize || markdownNeedsContext(text))return [text]
  return markdownPartsTypeScript(text)
}

// The sparse, dense and document scanners all return offsets after two LFs.
// Slice only the current snapshot and append directly to the retained prefix.
export function appendMarkdownSlices(text:string,blocks:string[],cuts?:Uint32Array,start=0){
  if(!cuts && text.includes('\n\n',markdownSize))cuts=logic().markdown_cuts(text,markdownSize)
  if(cuts)for(const end of cuts){
    blocks.push(text.slice(start,end-2))
    start=end
  }
  blocks.push(text.slice(start))
  return blocks
}

export function markdownPartsTypeScript(text:string) {
  return appendMarkdownSlices(text,[])
}
