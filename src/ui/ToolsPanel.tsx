import { useLayoutEffect, useRef, useState } from 'react'
import { AudioLines, Blocks, ChevronLeft, ChevronRight, CodeXml, FlaskConical, Globe, Image, ImagePlus, LockKeyhole, RefreshCw, Settings2, SlidersHorizontal, TextQuote } from 'lucide-react'
import { getModel, supportsPro, withModel } from '../../shared/models.ts'
import type { Settings } from '../../shared/types.ts'
import { EffortSlider } from './Panels.tsx'
import { Switch } from './common.tsx'
import { t } from './i18n.ts'
import './tools.css'

type Props = {
  value: Settings
  apply:(settings:Settings)=>void
  once:boolean
  scope:(once:boolean)=>void
  more:()=>void
  images:()=>void
  voice:()=>void
  prompts:()=>void
  workshop:()=>void
  lab:()=>void
  recover?:()=>void
}

function usePlacement(){
  const box=useRef<HTMLDivElement>(null)
  useLayoutEffect(()=>{
    const menu=box.current!
    const anchor=menu.parentElement!
    const composer=anchor.closest('.composer')??anchor
    const header=document.querySelector('main header')
    function position(){
      const parent=menu.offsetParent??anchor
      const rect=parent.getBoundingClientRect()
      const top=Math.max(header?.getBoundingClientRect().bottom??0,window.visualViewport?.offsetTop??0)
      // When a tall draft fills the screen the popup may cover the draft, not the toolbar.
      const room=rect.top-top-20
      const overlap=Math.max(0,Math.min(360-room,anchor.getBoundingClientRect().top-rect.top))
      menu.style.bottom='calc(100% + 7px - '+overlap+'px)'
      menu.style.maxHeight=Math.max(60,room+overlap)+'px'
      menu.style.left=Math.min(innerWidth-rect.left-menu.offsetWidth-10,Math.max(parent===anchor?-40:0,10-rect.left))+'px'
    }
    position()
    const observer=new ResizeObserver(position)
    observer.observe(composer)
    if(header)observer.observe(header)
    window.addEventListener('resize',position)
    window.visualViewport?.addEventListener('resize',position)
    return ()=>{
      observer.disconnect()
      window.removeEventListener('resize',position)
      window.visualViewport?.removeEventListener('resize',position)
    }
  },[])
  return box
}

export function ToolsPanel({value,apply,once,scope,more,images,voice,prompts,workshop,lab,recover}:Props){
  const box=usePlacement()
  const [limits,showLimits]=useState(false)
  const back=useRef<HTMLButtonElement>(null)
  const details=useRef<HTMLButtonElement>(null)
  const model=getModel(value.model)
  const change=(patch:Partial<Settings>)=>apply(withModel(model,{...value,...patch}))
  const locked=value.vcs?.locked
  const pro=supportsPro(model)&&!locked
  const effort=!model.picture && !locked && model.efforts.length>1
  const switches=([
    ['web',t('Pesquisar na web','Search the web','Buscar en la web'),Globe],
    ['code',t('Executar código','Run code','Ejecutar código'),CodeXml],
    ['image',t('Imagens no chat','Images in chat','Imágenes en el chat'),Image],
  ] as const).filter(([key])=>!model.picture && model[key])
  const tuning=!!switches.length || pro || effort
  const canLimit=switches.length>0 && model.provider==='openai'
  const limitLabel=t('Limites e memória','Limits and memory','Límites y memoria')
  function page(next:boolean){
    showLimits(next)
    requestAnimationFrame(()=>{
      if(box.current)box.current.scrollTop=0
      ;(next?back:details).current?.focus({preventScroll:true})
    })
  }
  return <div className="popup toolbox" id="tools" role="group" ref={box}
    aria-label={t('Ferramentas','Tools','Herramientas')}
    onKeyDown={e=>{
      if(e.key==='Escape' && limits){e.preventDefault();page(false)}
    }}>
    {limits ? <>
      <button ref={back} className="limits-back" onClick={()=>page(false)}><ChevronLeft size={16}/>{limitLabel}</button>
      <ToolLimits value={value} change={change} once={once}/>
    </> : <>
      {recover && <button className="tool-recover" onClick={recover}><RefreshCw size={16}/>{t('Recuperar texto interrompido','Recover interrupted text','Recuperar texto interrumpido')}<ChevronRight size={14}/></button>}
      <div className="tool-launch">
        <button onClick={images} aria-label={t('Criar ou editar imagem','Create or edit an image','Crear o editar una imagen')}><ImagePlus size={18}/>{t('Imagem','Image','Imagen')}</button>
        <button onClick={voice} aria-label={t('Áudio e voz','Audio & voice','Audio y voz')}><AudioLines size={19}/>{t('Voz','Voice','Voz')}</button>
        <button onClick={lab}><FlaskConical size={18}/>{t('Modo Teste','Test mode','Modo de prueba')}</button>
      </div>
      {tuning && <div className="tool-scope" role="group" aria-label={t('Duração dos ajustes','Settings scope','Duración de los ajustes')}>
        <button aria-pressed={!once} onClick={()=>scope(false)}>{t('Neste chat','This chat','Este chat')}</button>
        <button aria-pressed={once} onClick={()=>scope(true)}>{t('Próximo envio','Next message','Próximo envío')}</button>
      </div>}
      {locked && <small className="tool-lock"><LockKeyhole size={13}/>{t('Raciocínio definido pelo VCS','Reasoning set by VCS','Razonamiento definido por el VCS')}</small>}
      {effort && <EffortSlider model={model} value={value.effort} change={effort=>change({effort})} compact/>}
      {pro && <button className="tool-toggle" role="switch" aria-checked={!!value.pro} onClick={()=>change({pro:!value.pro})}>
        <span>Pro</span><small>{t('Pode custar mais','May cost more','Puede costar más')}</small><span className="switch"/>
      </button>}
      {switches.map(([key,name,Icon])=><button key={key} className="tool-toggle" role="switch" aria-checked={value[key]}
        aria-label={name} onClick={()=>change({[key]:!value[key]})}>
        <Icon size={16}/>{name}
        {key==='code' && value.code && model.provider==='openai' && <small>{parseInt(value.memory??'1g')} GB</small>}
        <span className="switch"/>
      </button>)}
      <div className="tool-links">
        <button onClick={prompts}><TextQuote size={16}/>Prompts</button>
        <button onClick={workshop} aria-label={t('VCS e extensões','VCS and extensions','VCS y extensiones')}><Blocks size={16}/>VCS</button>
        {canLimit && <button ref={details} onClick={()=>page(true)} aria-label={limitLabel}><SlidersHorizontal size={16}/>{t('Limites','Limits','Límites')}</button>}
        <button onClick={more} aria-label={t('Mais ajustes','More settings','Más ajustes')}><Settings2 size={16}/>{t('Ajustes','Settings','Ajustes')}</button>
      </div>
    </>}
  </div>
}

function ToolLimits({value,change,once}:{value:Settings,change:(patch:Partial<Settings>)=>void,once:boolean}){
  const model=getModel(value.model)
  return <div className="tool-limits">
    <small>{once?t('Só para o próximo envio','Next message only','Solo para el próximo envío'):t('Nesta conversa','In this chat','En este chat')}</small>
    <label>{t('Chamadas por resposta','Calls per reply','Llamadas por respuesta')}
      <select value={value.toolLimit??''} onChange={e=>change({toolLimit:Number(e.target.value)||undefined})}>
        <option value="">{t('Automático','Automatic','Automático')}</option>
        {Array.from({length:100},(_,i)=><option key={i+1}>{i+1}</option>)}
      </select>
    </label>
    <small>{t('Limite compartilhado por busca, código e imagem.','Shared by web search, code and images.','Límite compartido por búsqueda, código e imágenes.')}</small>
    {model.code && <>
      <label>{t('Memória do sandbox','Sandbox memory','Memoria del entorno')}
        <select value={value.memory??'1g'} onChange={e=>change({memory:e.target.value as Settings['memory']})}>
          {['1','4','16','64'].map(n=><option key={n} value={n+'g'}>{n} GB</option>)}
        </select>
      </label>
      <small>{t('Mais memória pode aumentar o custo da execução.','More memory may increase costs.','Más memoria puede aumentar el coste.')}</small>
      <Switch title={t('Reutilizar código e saída','Reuse code and output','Reutilizar código y resultados')}
        text={t('Com código ativo, reenvia trechos e logs do provedor.','When code is enabled, resends snippets and logs from this provider.','Con código activo, reenvía fragmentos y registros del proveedor.')}
        on={!!value.reuseCode} change={reuseCode=>change({reuseCode})}/>
    </>}
    {model.web && <Switch title={t('Reutilizar pesquisas','Reuse searches','Reutilizar búsquedas')}
      text={t('Inclui fontes anteriores mesmo com a busca desligada.','Includes previous sources even when search is off.','Incluye fuentes anteriores incluso sin búsqueda.')}
      on={value.recallWeb!==false} change={recallWeb=>change({recallWeb})}/>}
  </div>
}
