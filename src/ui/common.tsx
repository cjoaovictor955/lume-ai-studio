import {PanelGrip} from './PanelGrip.tsx'
import { t } from './i18n.ts'
import { Component, useId, useLayoutEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { FileText, Server, X } from 'lucide-react'
import openai from '@lobehub/icons-static-svg/icons/openai.svg'
import anthropic from '@lobehub/icons-static-svg/icons/claude-color.svg'
import deepseek from '@lobehub/icons-static-svg/icons/deepseek-color.svg'
import openrouter from '@lobehub/icons-static-svg/icons/openrouter.svg'
import groq from '@lobehub/icons-static-svg/icons/groq.svg'
import gemini from '@lobehub/icons-static-svg/icons/gemini-color.svg'
import type { Attachment, Engine } from '../../shared/types.ts'

const icons = { openai, anthropic, gemini, groq, openrouter, deepseek }
export function Logo({ provider }: { provider: Engine }) {
  if(provider==='studio') return <Server size={19}/>
  return <img className={'provider ' + provider} alt="" src={icons[provider]} />
}

export function IconButton({ label, className = '', ...props }:
  ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button type="button" className={'icon ' + className} aria-label={label} data-hint={label} {...props}/>
}

export function Dialog({ heading, close, children, className = '' }: {
  heading: string, close: () => void, children: ReactNode, className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const title=useId()
  useLayoutEffect(() => {
    const dialog = ref.current!
    const previous=document.activeElement
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-focus]')?.focus()
    return () => {
      dialog.close()
      if(previous instanceof HTMLElement && previous.isConnected) previous.focus({preventScroll:true})
    }
  }, [])
  return <dialog ref={ref} className={className} aria-labelledby={title} onCancel={event => { event.preventDefault(); event.stopPropagation(); close() }}
    onClick={event => { if (event.target === ref.current) close() }}>
    <div className="dialog-body">
      <div className="row dialog-title"><h2 id={title}>{heading}</h2>
        <PanelGrip kind="window" slot={className||"default"}/>
        <IconButton label={t("Fechar", "Close", "Cerrar")} onClick={close}><X /></IconButton></div>
      {children}
    </div>
  </dialog>
}

// A failed on-demand import must not take down the chat or its draft.
export class PanelBoundary extends Component<{close:()=>void,children:ReactNode}> {
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  render(){
    if(!this.state.failed)return this.props.children
    return <Dialog close={this.props.close} heading={t('Painel indisponível','Panel unavailable','Panel no disponible')}>
      <p role="alert">{t('Não foi possível abrir este painel. Confira a conexão e recarregue o Lume quando for seguro sair da conversa.',
        'Could not open this panel. Check your connection and reload Lume when it is safe to leave the chat.',
        'No se pudo abrir este panel. Comprueba la conexión y recarga Lume cuando sea seguro salir del chat.')}</p>
    </Dialog>
  }
}

export function Switch({ title, text, on, change, disabled }: {
  title: string, text?: string, on: boolean, change: (value: boolean) => void, disabled?: boolean
}) {
  return <button type="button" className="switch-row row" role="switch" aria-checked={on}
    disabled={disabled} onClick={() => change(!on)}>
    <span>{title}{text && <small>{text}</small>}</span><span className="switch" />
  </button>
}

const dataUrls = new WeakMap<Attachment,string>()
export function data(file: Attachment) {
  let uri = dataUrls.get(file)
  if (!uri) {
    uri = 'data:' + file.mime + ';base64,' + file.data
    dataUrls.set(file,uri)
  }
  return uri
}

export function Files({ files, remove, edit, preview }: {
  files?: Attachment[], remove?: (i: number) => void, edit?:(i:number)=>void, preview?:(f:Attachment)=>void
}) {
  if (!files?.length) return null
  return <div className="files">
    {files.map((f, i) => <div className="attachment" key={i}>
      {f.mime.startsWith('image/') ? preview ?
        <button type="button" className="thumb" aria-label={t("Ampliar ", "Enlarge ", "Ampliar ") + f.name} onClick={()=>preview(f)}>
          <img src={data(f)} alt=""/>
        </button> : <img src={data(f)} alt={f.name}/> : <FileText size={18}/>}
      {edit && f.mime.startsWith('image/') ? <button type="button" className="mark-file" data-hint={t("Pintar a região para editar", "Paint over the area to edit", "Pinta la zona que quieras editar")} onClick={()=>edit(i)}>{f.mask?t("Editar seleção", "Edit selection", "Editar selección"):t("Marcar área", "Mark area", "Marcar zona")}</button> : <span data-hint={f.name}>{f.name}</span>}
      {remove && <IconButton label={t("Remover ", "Remove ", "Quitar ") + f.name} onClick={() => remove(i)}><X size={14}/></IconButton>}
    </div>)}
  </div>
}
