import type { Answer, Source } from './chat.ts'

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

export function researchLinks(sources: readonly Source[]) {
  const links = new Map<string,{url:string,host:string,title:string,cited:boolean}>()
  for (const source of sources) {
    const link=publicLink(source?.url)
    if(!link)continue
    // A later round can cite an earlier source. Preserve the most useful title.
    const url=link.href
    const host=link.hostname.replace(/^www\./,'')
    const title=typeof source.title==='string'?source.title.trim():''
    const informative=title && title!==source.url && title!==host && title!==link.hostname
    const previous=links.get(url)
    links.set(url,{
      url,host,
      title:informative && (!previous?.title || source.cited) ? title : previous?.title || '',
      cited:!!(previous?.cited || source.cited)
    })
  }
  return [...links.values()].sort((a,b)=>Number(b.cited)-Number(a.cited))
}

// Short replies refresh quickly. Large replies still coalesce multiple chunks
// so a full Markdown parse doesn't compete with every animation frame.
export function markdownInterval(length:number) {
  return Math.min(360,45+Math.floor(length/105))
}

export function markdownNeedsContext(text:string) {
  // A definition nested inside a quote or list also resolves earlier links.
  return text.includes('\r') || (text.includes('[') &&
    (text.includes('[^') || /^[ \t]*(?:(?:>|[-+*][ \t]|\d+[.)][ \t])[^\r\n]*)?\[/m.test(text)))
}

export const markdownSize=1800
export function markdownParts(text:string) {
  if(text.length<markdownSize || markdownNeedsContext(text))return [text]
  return markdownPartsTypeScript(text)
}

// Split only at blank lines outside a top-level fence. Keep nested containers,
// HTML and their successors together. Check global links before calling.
export function markdownPartsTypeScript(text:string) {
  const blocks:string[]=[]
  let start=0,fence=''
  for(let cursor=0;cursor<text.length;){
    const end=text.indexOf('\n',cursor)
    if(end<0)break
    const line=text.slice(cursor,end)
    if(fence){
      const close=/^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
      if(close && close[1].startsWith(fence))fence=''
    }else{
      const open=/^(`{3,}|~{3,})/.exec(line)
      if(open){
        fence=open[1]
        if(fence[0]==='`' && line.includes('`',fence.length))break
      }else if(/^(?:[ \t>]|[-+*](?:[ \t]|$)|\d+[.)](?:[ \t]|$))|</.test(line))break
    }
    cursor=end+1
    if(!fence && end-start>=markdownSize && text[cursor]==='\n' && cursor+1<text.length){
      blocks.push(text.slice(start,end))
      cursor++
      start=cursor
    }
  }
  blocks.push(text.slice(start))
  return blocks
}
