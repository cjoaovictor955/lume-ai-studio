import {useMemo,useState} from 'react'
import {Download,TextWrap} from 'lucide-react'
import {Dialog,IconButton} from '../ui/common.tsx'
import {t} from '../ui/i18n.ts'

const tokens=/\/\/[^\n]*|#[^\n]*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\b(?:async|await|int|string|float|public|private|return|def|let|const|var|fn|struct|use|from|import|export|function|class|new|if|elif|else|for|while|match|try|catch|throw|true|false|null|None|True|False|void|end|local|then|SELECT|FROM|WHERE|\d+(?:\.\d+)?)\b/g
function colored(text:string) {
  const parts=[]
  let cursor=0
  for(const m of text.matchAll(tokens)){
    const token=m[0]
    parts.push(text.slice(cursor,m.index),<span key={m.index} className={'syntax-'+(/^[#/]/.test(token)?'comment':/^["']/.test(token)?'string':/^\d/.test(token)?'number':'keyword')}>{token}</span>)
    cursor=m.index+token.length
  }
  return [...parts,text.slice(cursor)]
}
export function CodeReader({text,name,close}:{text:string,name:string,close:()=>void}){
  const [wrap,toggle]=useState(false)
  const [query,search]=useState('')
  const lines=useMemo(()=>text.replace(/\n$/,'').split('\n'),[text])
  const found=useMemo(()=>{
    const term=query.trim().toLowerCase()
    return term?lines.flatMap((l,i)=>l.toLowerCase().includes(term)?[i]:[]):[]
  },[lines,query])
  const [index,select]=useState(0)
  const current=found[index%found.length]
  const body=useMemo(()=>text.length>160000?text:lines.map((line,i)=><span className="code-row" data-line={i+1} key={i}>{colored(line)}{i<lines.length-1?'\n':''}</span>),[lines,text])
  function download(){
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob([text],{type:'text/plain'}))
    link.download='Lume.'+(/^(js|ts|tsx|jsx|rs|cpp|java|py|go|sql|css|json|md|lua|c|cs)$/i.test(name)?name:'txt')
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
  return <Dialog heading={name+' · '+lines.length+' '+t('linhas','lines','líneas')} close={close} className="code-reader">
    <div className="row">
      {text.length<=160000 && <>
        <input type="search" className="space" aria-label={t('Buscar no código','Search code','Buscar en código')} placeholder={t('Buscar','Find','Buscar')} value={query} onChange={e=>{search(e.target.value);select(0)}} onKeyDown={e=>{if(e.key==='Enter'&&found.length)select(i=>(i+1)%found.length)}}/>
        {query && <button disabled={!found.length} onClick={()=>select(i=>(i+1)%found.length)}>{found.length?index%found.length+1:0}/{found.length} ↓</button>}
      </>}
      <IconButton label={t('Quebrar linhas','Wrap lines','Ajustar líneas')} aria-pressed={wrap} onClick={()=>toggle(!wrap)}><TextWrap size={17}/></IconButton>
      <IconButton label={t('Baixar código','Download code','Descargar código')} onClick={download}><Download size={17}/></IconButton>
    </div>
    <pre data-wrap={wrap} tabIndex={0} ref={el=>{
      if(!el)return
      el.querySelector('.found')?.classList.remove('found')
      const match=el.children[current]
      if(match){match.classList.add('found');match.scrollIntoView({block:'nearest'})}
    }}>{body}</pre>
  </Dialog>
}
