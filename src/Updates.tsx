import {ask} from './interface.ts'
import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { desktop } from './oauth.ts'
import { latestRelease, version, type Release } from './updates.ts'

const delay=3600000
const key='lume.update.checked.'+version
export function Updates({disabled}:{disabled:boolean}) {
  const [release,setRelease]=useState<Release>()
  const [status,setStatus]=useState('')
  const [dismissed,hide]=useState(false)
  const checking=useRef(false)
  const windows=desktop()
  const found=useRef(false)

  function run(mode:'prepare'|'install',file:Release) {
    setStatus('busy')
    if(window.prompt('lume-update',[mode,file.version,file.hash].join(':'))!=='ok') {
      found.current=false
      setStatus('failed')
    }
  }
  useEffect(()=>{
    function receive(event:Event) {
      const state=(event as CustomEvent<string>).detail
      setStatus(state)
      if(state==='failed' || state==='metered') found.current=false
    }
    async function check(event?:Event) {
      const manual=event?.type==='lume-check'
      if(checking.current || (!manual && (document.hidden || found.current))) return
      if(!manual && event?.type!=='online') {
        try {
          const elapsed=Date.now()-Number(localStorage.getItem(key))
          if(elapsed>=0 && elapsed<delay) return
        } catch { /* Storage can be unavailable on first launch. */ }
      }
      checking.current=true
      try {
        const file=await latestRelease(windows)
        found.current=!!file
        setRelease(file)
        if(file) {
          hide(false)
          if(!windows) run('prepare',file)
        } else {
          if(manual) void ask('Você já está usando o Lume '+version+'.','','Tudo atualizado')
          try {localStorage.setItem(key,String(Date.now()))} catch { /* Retry on next launch. */ }
        }
      } catch {
        if (manual) void ask('Confira sua conexão e tente de novo.','','GitHub indisponível')
      } finally {checking.current=false}
    }
    window.addEventListener('lume-update',receive)
    window.addEventListener('lume-check',check)
    window.addEventListener('online',check)
    document.addEventListener('visibilitychange',check)
    const timer=setInterval(check,delay)
    const connection=(navigator as Navigator & {connection?:EventTarget}).connection
    connection?.addEventListener('change',check)
    void check()
    return ()=>{
      window.removeEventListener('lume-update',receive)
      window.removeEventListener('lume-check',check)
      window.removeEventListener('online',check)
      document.removeEventListener('visibilitychange',check)
      connection?.removeEventListener('change',check)
      clearInterval(timer)
    }
  },[windows])
  if(!release || dismissed) return null
  return <div className="upgrade row" role="status">
    <span>{status==='busy'?'Preparando atualização…':status==='failed'?'Falha na atualização':status==='denied'?'Instalação não autorizada':'Lume '+release.version}</span>
    {windows?<a href={release.url} target="_blank" rel="noreferrer">Baixar atualização</a>:
      <button disabled={disabled || status==='busy'} onClick={()=>run('install',release)}>
        {status==='ready'?'Instalar':status==='metered'?'Baixar com dados móveis':'Atualizar'}</button>}
    <button aria-label="Lembrar depois" onClick={()=>hide(true)}><X size={15}/></button>
  </div>
}
