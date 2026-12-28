import {useDeferredValue,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react'
import {ArrowDown,ArrowUp,Check,ChevronLeft,ChevronRight,Copy,Download,TextWrap} from 'lucide-react'
import {logic} from '../platform/logic.ts'
import {Dialog,IconButton} from '../ui/common.tsx'
import {t} from '../ui/i18n.ts'

const pageSize=128
const tokens=/\/\/[^\n]*|#[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\b(?:async|await|int|string|float|public|private|return|def|let|const|var|fn|struct|use|from|import|export|function|class|new|if|elif|else|for|while|match|try|catch|throw|true|false|null|None|True|False|void|end|local|then|SELECT|FROM|WHERE|\d+(?:\.\d+)?)\b/g
function colored(text:string) {
  // Minified files can have millions of tokens in a single row.
  const parts=[]
  let cursor=0
  for(const m of text.slice(0,4096).matchAll(tokens)){
    if(parts.length>=96)break
    const token=m[0]
    parts.push(text.slice(cursor,m.index),<span key={m.index} className={'syntax-'+(/^[#/]/.test(token)?'comment':/^["']/.test(token)?'string':/^\d/.test(token)?'number':'keyword')}>{token}</span>)
    cursor=m.index+token.length
  }
  return [...parts,text.slice(cursor)]
}

// The first match anchors horizontal scrolling even in minified code.
// Folded offsets may differ from those of the displayed UTF-16 string.
function highlighted(line:string,term:string){
  const folded=line.toLowerCase()
  let start=folded.indexOf(term),end=start+term.length
  if(folded.length!==line.length){
    let raw=0,offset=0
    for(const char of line){
      const next=offset+char.toLowerCase().length
      if(offset<=start && start<next)start=raw
      raw+=char.length
      if(next>=end){end=raw;break}
      offset=next
    }
  }
  return <>{colored(line.slice(0,start))}<mark>{line.slice(start,end)}</mark>{colored(line.slice(end))}</>
}

function CopyCode({text}:{text:string}){
  const [copied,set]=useState<boolean>()
  const timeout=useRef<number>(undefined)
  useEffect(()=>()=>clearTimeout(timeout.current),[])
  const label=copied===undefined?t('Copiar código','Copy code','Copiar código'):
    copied?t('Copiado','Copied','Copiado'):t('Não foi possível copiar','Unable to copy','No se pudo copiar')
  return <IconButton label={label} onClick={async()=>{
    try{await navigator.clipboard.writeText(text);set(true)}catch{set(false)}
    clearTimeout(timeout.current)
    timeout.current=window.setTimeout(()=>set(undefined),1800)
  }}>{copied?<Check size={17}/>:<Copy size={17}/>}<span className="sr" role="status">{label}</span></IconButton>
}

export function CodeReader({text,name,close}:{text:string,name:string,close:()=>void}){
  const [wrap,toggle]=useState(false)
  const [query,search]=useState('')
  const [index,select]=useState(0)
  const [manual,turn]=useState<{page:number,align?:'bottom'|'keep'}>()
  const input=useRef<HTMLInputElement>(null)
  const pre=useRef<HTMLPreElement>(null)
  const pages=useMemo(()=>logic().code_pages(text,pageSize),[text])
  const term=useDeferredValue(query.trim())
  const hits=useMemo(()=>term?logic().code_match_index(text,pageSize,pages,term):undefined,[text,pages,term])
  const count=hits?.[0]??0
  const current=hits&&count?logic().code_match_at(hits,index%count):undefined
  const last=pages.length-2
  const page=Math.min(last,manual?.page??Math.floor((current??0)/pageSize))
  const first=page*pageSize
  const body=useMemo(()=>{
    const lines=text.slice(pages[page+1],pages[page+2]).replace(/\n$/,'').split('\n')
    return lines.map((line,i)=>{
      const active=first+i===current
      return <span className={active?'code-row found':'code-row'} data-line={first+i+1} key={first+i}>
        {active?highlighted(line,term.toLowerCase()):colored(line)}{i<lines.length-1?'\n':''}
      </span>
    })
  },[text,pages,page,first,current,term])

  useEffect(()=>{
    const dialog=pre.current?.closest('dialog')
    function shortcut(e:KeyboardEvent){
      if((e.ctrlKey||e.metaKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase()==='f'){
        e.preventDefault()
        input.current?.focus()
        input.current?.select()
      }
    }
    dialog?.addEventListener('keydown',shortcut)
    return ()=>dialog?.removeEventListener('keydown',shortcut)
  },[])
  useLayoutEffect(()=>{
    if(pre.current&&manual?.align!=='keep')pre.current.scrollTo(0,manual?.align==='bottom'?pre.current.scrollHeight:0)
  },[page,manual])
  function reveal(){
    pre.current?.querySelector('mark')?.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  useLayoutEffect(()=>{if(!manual)reveal()},[manual,page,current,term,wrap])
  function next(delta:number){
    if(!count||term!==query.trim())return
    if(count===1&&!manual)reveal()
    turn(undefined)
    select(i=>(i+delta+count)%count)
  }
  function download(){
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob([text],{type:'text/plain'}))
    link.download='Lume.'+(/^(js|ts|tsx|jsx|rs|cpp|java|py|go|sql|css|json|md|lua|c|cs)$/i.test(name)?name:'txt')
    // The Android download bridge listens on document, not on detached nodes.
    link.hidden=true
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
  return <Dialog heading={name+' · '+pages[0]+' '+t('linhas','lines','líneas')} close={close} className="code-reader">
    <div className="row code-tools">
      <input ref={input} type="search" className="space" aria-label={t('Buscar no código','Search code','Buscar en código')}
        placeholder={t('Buscar','Find','Buscar')} value={query}
        onChange={e=>{search(e.target.value);select(0);turn(e.target.value.trim()?undefined:{page,align:'keep'})}}
        onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)next(e.shiftKey?-1:1)}}/>
      <IconButton label={t('Quebrar linhas','Wrap lines','Ajustar líneas')} aria-pressed={wrap} onClick={()=>toggle(!wrap)}><TextWrap size={17}/></IconButton>
      <CopyCode text={text}/>
      <IconButton label={t('Baixar código','Download code','Descargar código')} onClick={download}><Download size={17}/></IconButton>
    </div>
    {(term||last>0)&&<div className="row code-nav">
      {term&&<div className="row">
        <IconButton label={t('Resultado anterior','Previous result','Resultado anterior')} disabled={!count} onClick={()=>next(-1)}><ArrowUp size={16}/></IconButton>
        <span role="status">{count?index%count+1:0}/{count}
          {current!==undefined&&<span className="sr"> · {t('Linha','Line','Línea')} {current+1}</span>}
        </span>
        <IconButton label={t('Próximo resultado','Next result','Siguiente resultado')} disabled={!count} onClick={()=>next(1)}><ArrowDown size={16}/></IconButton>
      </div>}
      {last>0&&<div className="row code-pages">
        <IconButton label={t('Página anterior','Previous page','Página anterior')} aria-disabled={!page} onClick={()=>page&&turn({page:page-1})}><ChevronLeft size={17}/></IconButton>
        <span role="status">{t('Página','Page','Página')} {page+1}/{last+1}</span>
        <IconButton label={t('Próxima página','Next page','Siguiente página')} aria-disabled={page===last} onClick={()=>page<last&&turn({page:page+1})}><ChevronRight size={17}/></IconButton>
      </div>}
    </div>}
    <pre data-wrap={wrap} tabIndex={0} ref={pre} role="region" aria-label={name}
      onKeyDown={e=>{
        const el=e.currentTarget
        const ctrl=e.ctrlKey||e.metaKey
        if(e.altKey||e.shiftKey)return
        if(ctrl&&e.key.toLowerCase()==='a')window.getSelection()?.selectAllChildren(el)
        else if(ctrl&&e.key==='Home')turn({page:0})
        else if(ctrl&&e.key==='End')turn({page:last,align:'bottom'})
        else if(e.key==='PageDown'&&page<last&&el.scrollTop+el.clientHeight>=el.scrollHeight-1)turn({page:page+1})
        else if(e.key==='PageUp'&&page>0&&el.scrollTop<=0)turn({page:page-1,align:'bottom'})
        else return
        e.preventDefault()
      }}
      onCopy={e=>{
        // Select all inside the reader copies the full original, including its final LF.
        const selection=window.getSelection()
        if(!selection?.rangeCount||selection.isCollapsed)return
        const range=selection.getRangeAt(0)
        if(!e.currentTarget.contains(range.commonAncestorContainer))return
        const all=range.startContainer===e.currentTarget&&range.endContainer===e.currentTarget&&
          range.startOffset===0&&range.endOffset===e.currentTarget.childNodes.length
        e.preventDefault()
        e.clipboardData.setData('text/plain',all?text:range.toString())
      }}>{body}</pre>
  </Dialog>
}
