import { t } from '../ui/i18n.ts'
import {ask} from '../ui/interface.ts'
import { useEffect, useRef, useState } from 'react'
import { Download, LoaderCircle, RefreshCw, ShieldCheck, X } from 'lucide-react'
import { desktop } from '../account/oauth.ts'
import { checkDue, latestRelease, minute, siteUpdate, version, type Release } from './updates.ts'
import './downloads.css'

const key='lume.update.checked.'+version
export function Updates({disabled,web,idle}:{disabled:boolean,web:boolean,idle:boolean}) {
  const [release,setRelease]=useState<Release>()
  const [status,setStatus]=useState('')
  const [checkingManually,setCheckingManually]=useState(false)
  const [dismissed,hide]=useState(false)
  const windows=!web && desktop()
  const busy=useRef(false)
  const remind=useRef(0)
  const interacted=useRef(false)

  useEffect(()=>{
    if(!web) return
    const mark=()=>{interacted.current=true}
    const events=['pointerdown','keydown','input','paste','drop','wheel']
    for(const event of events) window.addEventListener(event,mark,true)
    return ()=>{for(const event of events) window.removeEventListener(event,mark,true)}
  },[web])
  useEffect(()=>{
    // Never interrupt an editing session. A versioned URL also guards against a stale CDN.
    if(web && release && idle && !disabled && !document.hidden && !interacted.current && release.url!==location.href)
      location.replace(release.url)
  },[release,idle,disabled,web])

  function run(mode:'prepare'|'install',file:Release) {
    if(busy.current) return
    busy.current=true
    setStatus('busy')
    if(window.prompt('lume-update',[mode,file.version,file.hash].join(':'))!=='ok') {
      busy.current=false
      setStatus('failed')
    }
  }
  useEffect(()=>{
    let stopped=false, checking=false, manual=false, last=0
    let current:Release|undefined
    let retry=false, metered=false, failures=0
    try { last=Number(localStorage.getItem(key)) } catch { /* In-memory schedule. */ }
    function receive(event:Event) {
      const state=(event as CustomEvent<string>).detail
      busy.current=false
      retry=state==='failed' || state==='metered'
      metered=state==='metered'
      setStatus(state)
    }
    async function check(event?:Event) {
      if(event?.type==='lume-check') {
        hide(false)
        remind.current=0
        if(busy.current) return
        manual=true
        setCheckingManually(true)
      }
      const now=Date.now()
      if(checking || busy.current || (!manual && (document.hidden || !navigator.onLine))) return
      if(current && now>=remind.current) hide(false)
      // Reuse the validated release on a network change. Android rechecks cost
      // before opening a connection, even if the browser reports Wi-Fi.
      if(!manual && metered && current && (event?.type==='change' || event?.type==='online')) {
        metered=retry=false
        run('prepare',current)
        return
      }
      if(!manual && !checkDue(last,now,!!event,failures)) return
      checking=true
      last=now
      try {
        const file=web ? await siteUpdate() : await latestRelease(windows)
        if(stopped || busy.current) return
        failures=0
        const changed=file?.version!==current?.version || file?.hash!==current?.hash
        current=file
        setRelease(file)
        if(file) {
          if(changed || manual) {remind.current=0;hide(false)}
          if(!web && !windows && (changed || retry || manual)) {
            retry=metered=false
            run('prepare',file)
          }
        } else {
          if(manual) void ask(t("Você já está usando o Lume ", "You’re already using Lume ", "Ya estás usando Lume ")+version+'.','',t("Tudo atualizado", "Up to date", "Todo actualizado"))
          try {localStorage.setItem(key,String(Date.now()))} catch { /* Retry on next launch. */ }
        }
      } catch {
        failures++
        if (!stopped && manual) void ask(t("Confira sua conexão e tente de novo.", "Check your connection and try again.", "Comprueba tu conexión y vuelve a intentarlo."),'',t("GitHub indisponível", "GitHub unavailable", "GitHub no disponible"))
      } finally {
        if(manual && !stopped) setCheckingManually(false)
        checking=false
        manual=false
      }
    }
    window.addEventListener('lume-update',receive)
    window.addEventListener('lume-check',check)
    window.addEventListener('focus',check)
    window.addEventListener('online',check)
    document.addEventListener('visibilitychange',check)
    const timer=setInterval(check,minute)
    const connection=(navigator as Navigator & {connection?:EventTarget}).connection
    connection?.addEventListener('change',check)
    void check(new Event('startup'))
    return ()=>{
      stopped=true
      window.removeEventListener('focus',check)
      window.removeEventListener('lume-update',receive)
      window.removeEventListener('lume-check',check)
      window.removeEventListener('online',check)
      document.removeEventListener('visibilitychange',check)
      connection?.removeEventListener('change',check)
      clearInterval(timer)
    }
  },[windows,web])
  if(dismissed || (!release && !checkingManually)) return null
  const waiting=checkingManually || status==='busy'
  const problem=status==='failed' || status==='denied'
  const Icon=waiting?LoaderCircle:status==='ready'?ShieldCheck:web || problem?RefreshCw:Download
  const detail=checkingManually?t('Buscando atualizações…','Checking for updates…','Buscando actualizaciones…')
    :status==='busy'?t('Preparando atualização…','Preparing update…','Preparando actualización…')
    :status==='failed'?t('Falha na atualização','Update failed','Error al actualizar')
    :status==='denied'?t('Instalação não autorizada','Installation not authorized','Instalación no autorizada')
    :status==='metered'?t('Aguardando Wi-Fi','Waiting for Wi-Fi','Esperando Wi-Fi')
    :status==='ready'?t('APK verificado','APK verified','APK verificado')
    :windows?'Windows x64 · EXE':t('Nova versão disponível','New version available','Nueva versión disponible')
  return <div className="upgrade release-bar" data-problem={problem || undefined}>
    <div className="release-info" role="status" aria-atomic="true">
      <i aria-hidden="true" className={waiting?'release-busy':undefined}><Icon size={18}/></i>
      <span>{release && !checkingManually && <strong>Lume {release.version}</strong>}{detail}</span>
    </div>
    {release && !checkingManually && (windows?
      <a className="release-action" href={release.url} target="_blank" rel="noreferrer">{t('Baixar atualização','Download update','Descargar actualización')}</a>:
      <button className="release-action" disabled={disabled || waiting} onClick={()=>web?location.replace(release.url):run('install',release)}>
        {web?t('Atualizar site','Refresh site','Actualizar sitio')
          :status==='ready'?t('Instalar','Install','Instalar')
          :status==='metered'?t('Baixar com dados móveis','Download using mobile data','Descargar con datos móviles')
          :status==='denied'?t('Autorizar','Allow','Autorizar')
          :status==='failed'?t('Tentar de novo','Retry','Reintentar')
          :t('Atualizar','Update','Actualizar')}
      </button>)}
    {!checkingManually && <button className="release-dismiss" aria-label={t('Lembrar depois','Remind me later','Recordármelo más tarde')}
      onClick={()=>{remind.current=Date.now()+30*minute;hide(true)}}><X size={16}/></button>}
  </div>
}
