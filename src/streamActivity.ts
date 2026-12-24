import type { Source } from './chat.ts'

export function researchLinks(sources: readonly Source[]) {
  const links = new Map<string,{url:string,host:string,title:string,cited:boolean}>()
  for (const source of sources) {
    if(typeof source?.url!=='string' || !/^https?:\/\//i.test(source.url)) continue
    let link:URL
    try { link=new URL(source.url) } catch { continue }
    if (link.username || link.password) continue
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

// Keep a stable prefix for React.memo during long streams. Only commit complete
// paragraphs. Definitions can change links in earlier paragraphs, and lists,
// HTML, quotes and code can span blank lines. Leave those to the full parser.
export function markdownParts(text:string) {
  const size=1800
  if(text.length<size || /^[ \t]*\[/m.test(text) || text.includes('[^'))return [text]
  const complex=/^(?:[ \t>]|[-+*](?:[ \t]|$)|\d+[.)](?:[ \t]|$)|```|~~~)|[<\r]/m.exec(text)
  const limit=complex?.index??text.length
  const blocks:string[]=[]
  let start=0
  while(start+size<limit) {
    const end=text.indexOf('\n\n',start+size)
    if(end<0 || end+2>=limit)break
    blocks.push(text.slice(start,end))
    start=end+2
  }
  blocks.push(text.slice(start))
  return blocks
}
