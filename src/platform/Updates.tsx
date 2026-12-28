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
  const [manualPanel,showManual]=useState(false)
  const [checkingManually,setCheckingManually]=useState(false)
  const [dismissed,hide]=useState(false)
  const windows=!web && desktop()
  const busy=useRef(false)
  const remind=useRef(0)
  const interacted=useRef(false)
  const [progress,percent]=useState<number>()
  const [applying,restarting]=useState(false)
  const request=useRef('')
  const alarm=useRef(0)
  const bridge=(window as Window & {chrome?:{webview?:{
    postMessage:(msg:string)=>void
    addEventListener:(type:'message',fn:(e:MessageEvent)=>void)=>void
    removeEventListener:(type:'message',fn:(e:MessageEvent)=>void)=>void
  }}}).chrome?.webview
  const snooze='lume.update.snooze.'+version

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

  useEffect(()=>{
    if(web||windows||status!=='automatic')return
    const signal=(state:string)=>window.prompt('lume-update-exit',state)
    signal(disabled?'defer':'allow')
    return ()=>{signal('defer')}
  },[disabled,web,windows,status])
  function run(mode:'prepare'|'install',file:Release) {
    if(busy.current) return
    busy.current=true
    setStatus('busy')
    percent(undefined)
    restarting(windows&&mode==='install')
    const data=[mode,file.version,file.hash].join(':')
    const fail=()=>window.dispatchEvent(new CustomEvent('lume-update',{detail:'failed'}))
    clearTimeout(alarm.current)
    alarm.current=window.setTimeout(fail,mode==='install' && windows?15000:165000)
    try{
      if(windows&&bridge){
        request.current='upgrade:'+crypto.randomUUID()+':'
        bridge.postMessage(request.current+data)
      }else if(window.prompt('lume-update',data)!=='ok')fail()
    }catch{fail()}
  }
  useEffect(()=>{
    let stopped=false, checking=false, manual=false, last=0
    let current:Release|undefined
    let retry=false, metered=false, failures=0
    try { last=Number(localStorage.getItem(key)) } catch { /* In-memory schedule. */ }
    function receive(event:Event) {
      const state=(event as CustomEvent<string>).detail
      if(/^progress:\d{1,2}$/.test(state)){
        if(busy.current)percent(Number(state.slice(9)))
        return
      }
      if(!['ready','automatic','failed','metered','portable','denied','permission'].includes(state))return
      clearTimeout(alarm.current)
      percent(undefined)
      request.current=''
      busy.current=false
      retry=state==='failed' || state==='metered'
      metered=state==='metered'
      setStatus(state)
    }
    function nativeMessage(e:MessageEvent){
      if(request.current && typeof e.data==='string' && e.data.startsWith(request.current))
        receive(new CustomEvent('lume-update',{detail:e.data.slice(request.current.length)}))
    }
    async function check(event?:Event) {
      if(event?.type==='lume-check') {
        showManual(true)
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
        if(changed){setStatus('');percent(undefined)}
        current=file
        setRelease(file)
        if(file) {
          if(changed || manual){
            remind.current=0
            try{
              const until=Number(localStorage.getItem(snooze+'.'+file.version))
              if(manual)localStorage.removeItem(snooze+'.'+file.version)
              else if(until>now && until<=now+30*minute)remind.current=until
            }catch{ /* The in-memory reminder still works. */ }
            hide(remind.current>now)
          }
          if(!web && (changed || retry || manual)) {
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
    bridge?.addEventListener('message',nativeMessage)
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
      clearTimeout(alarm.current)
      bridge?.removeEventListener('message',nativeMessage)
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
  const automatic=(windows&&status==='ready')||status==='automatic'
  if(!manualPanel && (windows && !problem && status!=='portable' || status==='automatic'))return null
  const Icon=waiting?LoaderCircle:status==='ready'||automatic?ShieldCheck:web || problem?RefreshCw:Download
  const detail=checkingManually?t('Buscando atualizações…','Checking for updates…','Buscando actualizaciones…')
    :status==='busy'&&applying?t('Reiniciando…','Restarting…','Reiniciando…')
    :status==='busy'&&progress!==undefined?t('Baixando','Downloading','Descargando')+' · '+progress+'%'
    :status==='permission'?t('Permita instalar pelo Lume','Allow installs from Lume','Permite instalar desde Lume')
    :status==='portable'?t('Instalador pronto','Installer ready','Instalador listo')
    :automatic?t('Atualização automática ao sair','Updates automatically on exit','Actualización automática al salir')
    :status==='busy'?t('Preparando atualização…','Preparing update…','Preparando actualización…')
    :status==='failed'?t('Falha na atualização','Update failed','Error al actualizar')
    :status==='denied'?t('Instalação não autorizada','Installation not authorized','Instalación no autorizada')
    :status==='metered'?t('Aguardando Wi-Fi','Waiting for Wi-Fi','Esperando Wi-Fi')
    :status==='ready'?t('APK verificado','APK verified','APK verificado')
    :windows?t('Atualização para Windows','Windows update','Actualización para Windows'):t('Nova versão disponível','New version available','Nueva versión disponible')
  return <div className="upgrade release-bar" data-problem={problem || undefined}>
    <div className="release-info" role="status" aria-atomic="true">
      <i aria-hidden="true" className={waiting?'release-busy':undefined}><Icon size={18}/></i>
      <span>{release && !checkingManually && <strong>Lume {release.version}</strong>}{detail}</span>
    </div>
    {progress!==undefined&&<div aria-hidden="true" className="update-progress" style={{width:progress+'%'}}/>}
    {release && !checkingManually && <button className="release-action" disabled={disabled || waiting} onClick={e=>{if(!e.isTrusted)return
        if(web)location.replace(release.url)
        else run(windows&&status!=='ready'&&status!=='portable'?'prepare':'install',release)
      }}>
        {web?t('Atualizar site','Refresh site','Actualizar sitio')
          :windows&&status==='ready'?t('Reiniciar e atualizar','Restart and update','Reiniciar y actualizar')
          :status==='portable'?t('Instalar no PC','Install on PC','Instalar en PC')
          :status==='automatic'?t('Atualizar agora','Update now','Actualizar ahora')
          :windows&&!problem?t('Baixar','Download','Descargar')
          :status==='ready'?t('Instalar','Install','Instalar')
          :status==='metered'?t('Baixar com dados móveis','Download using mobile data','Descargar con datos móviles')
          :status==='denied'?t('Autorizar','Allow','Autorizar')
          :status==='failed'?t('Tentar de novo','Retry','Reintentar')
          :t('Atualizar','Update','Actualizar')}
      </button>}
    {!checkingManually && <button className="release-dismiss" aria-label={t('Lembrar depois','Remind me later','Recordármelo más tarde')}
      onClick={()=>{
        remind.current=Date.now()+30*minute
        try{if(release)localStorage.setItem(snooze+'.'+release.version,String(remind.current))}catch{ /* Session only. */ }
        hide(true)
      }}><X size={16}/></button>}
  </div>
}
