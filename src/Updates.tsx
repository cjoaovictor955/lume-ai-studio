import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { desktop } from './oauth.ts'
import { latestRelease, version, type Release } from './updates.ts'

const delay=12*3600000
const key='lume.update.checked'
export function Updates({disabled}:{disabled:boolean}) {
  const [release,setRelease]=useState<Release>()
  const [status,setStatus]=useState('')
  const [dismissed,hide]=useState(false)
  const checking=useRef(false)
  const windows=desktop()
  const found=useRef(false)

  function run(mode:'prepare'|'install',file:Release) {
    setStatus('busy')
    if(window.prompt('lume-update',[mode,file.version,file.hash].join(':'))!=='ok') setStatus('failed')
  }
  useEffect(()=>{
    function receive(event:Event) {setStatus((event as CustomEvent<string>).detail)}
    async function check(event?:Event) {
      const manual=event?.type==='lume-check'
      if(checking.current || (!manual && (document.hidden || found.current))) return
      if(!manual) {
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
          if(manual) window.alert('Você já está usando o Lume '+version+'.')
          try {localStorage.setItem(key,String(Date.now()))} catch { /* Retry on next launch. */ }
        }
      } catch {
        if (manual) window.alert('Não foi possível consultar as atualizações no GitHub.')
      } finally {checking.current=false}
    }
    window.addEventListener('lume-update',receive)
    window.addEventListener('lume-check',check)
    window.addEventListener('online',check)
    document.addEventListener('visibilitychange',check)
    const timer=setInterval(check,delay)
    void check()
    return ()=>{
      window.removeEventListener('lume-update',receive)
      window.removeEventListener('lume-check',check)
      window.removeEventListener('online',check)
      document.removeEventListener('visibilitychange',check)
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
