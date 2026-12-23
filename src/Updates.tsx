import { t } from './i18n.ts'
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
          if(manual) void ask(t("Você já está usando o Lume ", "You’re already using Lume ", "Ya estás usando Lume ")+version+'.','',t("Tudo atualizado", "Up to date", "Todo actualizado"))
          try {localStorage.setItem(key,String(Date.now()))} catch { /* Retry on next launch. */ }
        }
      } catch {
        if (manual) void ask(t("Confira sua conexão e tente de novo.", "Check your connection and try again.", "Comprueba tu conexión y vuelve a intentarlo."),'',t("GitHub indisponível", "GitHub unavailable", "GitHub no disponible"))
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
    <span>{status==='busy'?t("Preparando atualização…", "Preparing update…", "Preparando actualización…"):status==='failed'?t("Falha na atualização", "Update failed", "Error al actualizar"):status==='denied'?t("Instalação não autorizada", "Installation not authorized", "Instalación no autorizada"):'Lume '+release.version}</span>
    {windows?<a href={release.url} target="_blank" rel="noreferrer">{t("Baixar atualização", "Download update", "Descargar actualización")}</a>:
      <button disabled={disabled || status==='busy'} onClick={()=>run('install',release)}>
        {status==='ready'?t("Instalar", "Install", "Instalar"):status==='metered'?t("Baixar com dados móveis", "Download using mobile data", "Descargar con datos móviles"):t("Atualizar", "Update", "Actualizar")}</button>}
    <button aria-label={t("Lembrar depois", "Remind me later", "Recordármelo más tarde")} onClick={()=>hide(true)}><X size={15}/></button>
  </div>
}
