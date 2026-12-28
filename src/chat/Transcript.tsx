import {CodeReader} from './CodeReader.tsx'
import {splitCitation} from './drafts.ts'
import { locale, t } from '../ui/i18n.ts'
import { createContext, Fragment, memo, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import Markdown, { type Components, type ExtraProps } from 'react-markdown'
import gfm from 'remark-gfm'
import { Maximize2, Ellipsis, Brain, Check, ChevronLeft, ChevronRight, Code2, Copy, Download, TextQuote, TextWrap, GitBranch, Globe, Image, Pencil, Pin, RotateCcw, Star } from 'lucide-react'
import type { Choices, Step, VersionTarget } from '../history/messageVersions.ts'
import '../styles/navigation.css'
import type { Attachment } from '../../shared/types.ts'
import { Files, data, IconButton } from '../ui/common.tsx'
import { modelTitle, type Answer, type Source, type Turn } from './chat.ts'
import { duration } from './timing.ts'
import { markdownInterval, publicLink, reasoningStart, researchLinks } from './streamActivity.ts'
import { compactFence, sampleMarkdown, sampleReply, streamBlocks } from './streamMarkdown.ts'
import {prose,streamItems,streamTable,type DocumentViews} from './prose.ts'
import {useFrame,type StreamFrame} from './streamFrame.ts'
import './activity.css'

type Reading={at:number,text:string,name:string}
// A late link definition can turn many fragments into one GFM document.
// Anchor the open reader to the fence's absolute UTF-16 offset, not the
// temporary React subtree. Only a running response needs this indirection.
const StreamCode=createContext<{start:number,active?:number,open:(next:Reading)=>void}|null>(null)

function CodeBlock({ children, node }: ExtraProps & { children?: ReactNode }) {
  const code=node?.children[0]
  const classes=code?.type==='element' && code.properties.className
  const lang=Array.isArray(classes) && classes[0]
  const raw=code?.type==='element'?code.children.map(c=>c.type==='text'?c.value:'').join(''):typeof children==='string'?children:''
  return <CodeView offset={node?.position?.start.offset} raw={raw} language={typeof lang==='string' && lang.startsWith('language-')?lang.slice(9,49):''}>{children}</CodeView>
}

function CodeView({language,raw,children,offset}:{language:string,raw:string,children:ReactNode,offset?:number}){
  const session=useContext(StreamCode)
  const at=session && offset!==undefined?session.start+offset:undefined
  const ref = useRef<HTMLPreElement>(null)
  const [expanded,expand]=useState(false)
  const [folded,fold]=useState(false)
  const [wrap,setWrap]=useState(false)
  const name=language || t('Código','Code','Código')
  const open=at!==undefined && session?.active===at ? session.open : undefined
  useLayoutEffect(()=>{
    if(open && at!==undefined)open({at,text:raw,name})
  },[open,at,raw,name])
  function readCode(){
    if(session && at!==undefined)session.open({at,text:raw,name})
    else expand(true)
  }
  const toggle=folded?t('Expandir código','Expand code','Expandir código'):t('Recolher código','Collapse code','Contraer código')
  return <div className="code-block">
    {expanded && <CodeReader text={raw} name={name} close={()=>expand(false)}/>}
    <div className="code-controls">
      <button className="code-fold" type="button" aria-expanded={!folded} aria-label={toggle+' · '+name}
        data-hint={toggle} onClick={()=>fold(!folded)}><ChevronRight size={14} aria-hidden/><bdi>{name}</bdi></button>
      <IconButton label={t('Ampliar código','Expand code viewer','Ampliar código')} onClick={readCode}><Maximize2 size={15}/></IconButton>
      {!folded && <IconButton label={t('Quebrar linhas','Wrap lines','Ajustar líneas')} aria-pressed={wrap}
        onClick={()=>setWrap(!wrap)}><TextWrap size={16}/></IconButton>}
      <CopyText label={t("Copiar código", "Copy code", "Copiar código")} value={() => ref.current?.textContent ?? ''}/>
    </div>
    <pre ref={ref} hidden={folded} data-wrap={wrap} tabIndex={0} role="region" aria-label={name}>{children}</pre>
  </div>
}

const plugins = [gfm]
const StreamRows=createContext<ReactNode[]|undefined>(undefined)
function Table({children}:{children?:ReactNode}){
  const rows=useContext(StreamRows)
  return <div className="table-scroll" role="region" aria-label={t('Tabela','Table','Tabla')} tabIndex={0}>
    <table>{children}{!!rows?.length && <tbody>{rows}</tbody>}</table>
  </div>
}
function Link({href,children}:{href?:string,children?:ReactNode}){
  return publicLink(href)?<a href={href} target="_blank" rel="noreferrer">{children}</a>:<>{children}</>
}
const views:DocumentViews={
  table:(key,rows)=><Table key={key}>{rows}</Table>,
  link:(key,label,url)=><Link key={key} href={url}>{label}</Link>,
  code:(key,language,raw)=><CodeView key={key} raw={raw} language={language}>
    <code className={language?'language-'+language:undefined}>{raw}</code>
  </CodeView>
}
// Stable component identities preserve links, focus and copy buttons between chunks.
const components: Components = {
  pre: CodeBlock,
  table: Table,
  img: ({ alt }) => <em>{alt || t("Imagem externa", "External image", "Imagen externa")}</em>,
  a: Link,
}
export function Text({ text }: { text: string, locale?: string }) {
  return <Markdown remarkPlugins={plugins} skipHtml components={components}>{text}</Markdown>
}
const stages = {
  reasoning: () => t("Raciocinando", "Reasoning", "Razonando"),
  web: () => t("Pesquisando", "Searching", "Buscando"),
  code: () => t("Executando código", "Running code", "Ejecutando código"),
  image: () => t("Criando imagem", "Creating image", "Creando imagen"),
  answer: () => t("Respondendo", "Responding", "Respondiendo")
}
const Research=memo(function Research({queries,sources,searching}:{
  queries:string[],sources:Source[],searching:boolean,language:string
}) {
  const links=researchLinks(sources)
  const searches=queries.flatMap(q=>typeof q==='string' && q.trim()?[q.trim()]:[])
  if (!searches.length && !links.length) return null
  const counts=[
    searches.length && searches.length+' '+(searches.length===1?t('consulta','query','consulta'):t('consultas','queries','consultas')),
    links.length && links.length+' '+(links.length===1?t('fonte','source','fuente'):t('fontes','sources','fuentes'))
  ].filter(Boolean).join(' · ')
  return <details className="activity research web-research">
    <summary data-hint={t('Pesquisas e fontes','Searches and sources','Búsquedas y fuentes')}>
      <Globe size={15} aria-hidden/>
      <span>{counts}</span>
      {searching && !!searches.length && <bdi className="current-query">{searches.at(-1)}</bdi>}
      <ChevronRight size={14} aria-hidden/>
    </summary>
    <div className="search-history" tabIndex={0} role="region" aria-label={t('Pesquisas e fontes','Searches and sources','Búsquedas y fuentes')}>
      {!!searches.length && <ol>{searches.map((q,i)=><li key={i}><bdi>{q}</bdi></li>)}</ol>}
      {!!links.length && <ul>{links.map(link=><li key={link.url}>
        <a target="_blank" rel="noreferrer" href={link.url}>
          <span>
            {link.title && <bdi>{link.title}</bdi>}
            <small dir="ltr">{link.title?link.host:link.url}</small>
          </span>
          {link.cited && <span className="source-mark"><Check size={13} aria-hidden/>{t('Citada','Cited','Citada')}</span>}
        </a>
      </li>)}</ul>}
    </div>
  </details>
})

const stamp = (ms: number) => new Date(ms).toLocaleString(locale(), {dateStyle:'short',timeStyle:'short'})
const rate = (n: number) => n.toLocaleString(locale(),{maximumFractionDigits:1})

type Average=(elapsed:number)=>number|undefined
const LiveClock = memo(function LiveClock({ start,average }: { start:number,average?:Average }) {
  const ref = useRef<HTMLSpanElement>(null)
  useLayoutEffect(() => {
    const node = ref.current!
    let frame = 0, last = -Infinity, sampled=-Infinity, suffix=''
    function update() {
      const now = performance.now()
      if (now - last >= 32) {
        if(now-sampled>=400){
          sampled=now
          const current=average?.(now-start)
          suffix=current===undefined?'':' · ≈'+rate(current)+' tok/s'
        }
        node.textContent = duration(now - start)+suffix
        last = now
      }
      frame = requestAnimationFrame(update)
    }
    update()
    // When reading older messages the live response may be far below the viewport.
    const observer = typeof IntersectionObserver !== 'undefined' && new IntersectionObserver(entries => {
      cancelAnimationFrame(frame)
      if (ref.current === node && entries.at(-1)?.isIntersecting) update()
    })
    if (observer) observer.observe(node)
    return () => {
      if (observer) observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [start,average])
  return <span ref={ref} role="timer" aria-live="off" className="live-time"/>
})

function hasReasoningUsage(a:Answer){
  return !!a.usage?.reasoning || (Array.isArray(a.priorUsage) && a.priorUsage.some(item=>item?.reasoning))
}

function Reasoning({ a, live, justCompleted }: { a:Answer, live:boolean, justCompleted?:boolean }) {
  const [choice, choose] = useState<boolean>()
  // Completion can commit the first summary before the next streaming frame.
  const open = choice ?? ((live || !!justCompleted) && !!a.summary)
  useEffect(() => {
    if (open && choice === undefined) choose(true)
  }, [open, choice])
  if (!a.summary && !hasReasoningUsage(a) && (!a.reasoningMs || (live && a.stage==='reasoning'))) return null
  return <div className="reasoning">
    <button aria-expanded={open} onClick={() => choose(!open)}>
      <Brain size={16}/>{t("Raciocínio", "Reasoning", "Razonamiento")}
      {a.reasoningMs > 0 && a.stage !== 'reasoning' && <small>≈ {duration(a.reasoningMs)}</small>}
      <ChevronRight size={14}/>
    </button>
    {open && <div className="reasoning-body">
      <div className="reasoning-head">
        {a.summary ? t("Texto fornecido pelo modelo", "Text provided by the model", "Texto proporcionado por el modelo") : t("O provedor não enviou um resumo.", "The provider did not send a summary.", "El proveedor no envió un resumen.")}
        {a.summary && <CopyText label={t("Copiar raciocínio", "Copy reasoning", "Copiar razonamiento")} value={a.summary}/>}
      </div>
      {a.summary && <div className="reasoning-text" tabIndex={0}>{a.summary}</div>}
    </div>}
  </div>
}

function Signal({stage}:{stage:Answer['stage']}) {
  if(stage==='web')return <span className="stage-icon scan" aria-hidden><Globe size={17}/></span>
  if(stage==='code')return <span className="stage-icon compile" aria-hidden><Code2 size={17}/></span>
  if(stage==='image')return <span className="stage-icon paint" aria-hidden><Image size={17}/></span>
  return <span className="signal" aria-hidden><i/><i/><i/></span>
}

function Activity({ a, start, average, justCompleted }: { a: Answer, start?: number, average?:Average, justCompleted?:boolean }) {
  const live = start !== undefined
  return <>
    {live && <div className="progress" data-stage={a.stage ?? 'waiting'}>
      <Signal stage={a.stage}/>
      <span role="status"><span key={a.stage} className="stage-label">{a.stage ? stages[a.stage]() : t("Aguardando", "Waiting", "Esperando")}</span></span>
      {a.stage==='reasoning' ? <LiveClock start={reasoningStart(start,a)}/> :
        <LiveClock start={start} average={average}/>}
    </div>}
    <Research queries={a.queries} sources={a.sources} searching={live && a.stage==='web'} language={locale()}/>
    {!!a.activities?.length && <details className="activity vcs-report">
      <summary>{t("Oficina · ", "Workshop · ", "Taller · ")}{a.activities.length} <ChevronRight size={14}/></summary>
      {a.activities.map((text,i)=><small key={i}>{text}</small>)}
    </details>}
    <Reasoning a={a} live={live} justCompleted={justCompleted}/>
    {!!a.scripts.length && <details className="activity research">
      <summary><Code2 size={15}/>{t("Código executado", "Executed code", "Código ejecutado")} <ChevronRight size={14}/></summary>
      <div>{a.scripts.map((s, i) => <div key={i}><CodeBlock>{s.code}</CodeBlock>{s.output && <pre>{s.output}</pre>}</div>)}</div>
    </details>}
  </>
}

function Stats({ a }: { a:Answer }) {
  if(!a.model && !a.finishedAt && !a.elapsed)return <small>{t('Texto importado','Imported text','Texto importado')}</small>
  const first = a.firstTextMs
  return <details className="activity stats">
    <summary data-hint={t("Detalhes da resposta", "Response details", "Detalles de la respuesta")}>
      <ChevronRight size={14}/>
      {a.finishedAt && <span className="sent-at">{stamp(a.finishedAt)}</span>}
      <span>{duration(a.elapsed)}</span>
      {a.speed && <span>≈{rate(a.delivery?.average??a.speed.median)} tok/s</span>}
    </summary>
    <div>
      <strong>{modelTitle(a.model)}</strong>
      {a.servedModel && <p>{t("Modelo informado · ", "Reported model · ", "Modelo indicado · ")}{a.servedModel}</p>}
      {first !== undefined && <>
        <div className="timeline" aria-hidden="true"><i style={{width:Math.min(100,100*first/Math.max(1,a.elapsed))+'%'}}/></div>
        <p className="phase-labels"><span>{t("Primeiro texto · ", "First text · ", "Primer texto · ")}{duration(first)}</span><span>{t("Restante · ", "Remaining · ", "Restante · ")}{duration(a.elapsed-first)}</span></p>
      </>}
      <p>{t("Tempo total · ", "Total time · ", "Tiempo total · ")}{duration(a.elapsed)}</p>
      {a.speed ? <>
        {a.delivery && <p>{t('Média de entrega','Delivery average','Media de entrega')} ≈ {rate(a.delivery.average)} tok/s · {duration(a.delivery.duration)}</p>}
        {a.delivery?.measured && <small>{t('Ajustada à saída informada, descontado o raciocínio.','Adjusted to reported output excluding reasoning.','Ajustada a la salida informada sin razonamiento.')}</small>}
        {(!a.delivery || a.delivery.duration>=1000) && <p>{t("Mediana ≈ ", "Median ≈ ", "Mediana ≈ ")}{rate(a.speed.median)} tok/s · {t("Pico ≈ ", "Peak ≈ ", "Pico ≈ ")}{rate(a.speed.peak)} tok/s</p>}
        <small>{t("Estimativa por segundo de texto recebido, incluindo pausas. A rede pode afetar os valores.", "Estimate per second of text received, including pauses. Network conditions may affect these values.", "Estimación por segundo de texto recibido, incluidas las pausas. La red puede afectar los valores.")}</small>
      </> : a.finishedAt && <small>{t("Sem amostras suficientes para medir a velocidade.", "Not enough samples to measure speed.", "No hay suficientes muestras para medir la velocidad.")}</small>}
      {!a.summary && !a.reasoningMs && !hasReasoningUsage(a) && <p>{t("Sem resumo de raciocínio nesta resposta.", "No reasoning summary for this response.", "Esta respuesta no incluye un resumen del razonamiento.")}</p>}
    </div>
  </details>
}

function CopyText({ value, label = t("Copiar", "Copy", "Copiar") }: { value: string | (()=>string), label?: string }) {
  const [copied, set] = useState<boolean>()
  const state = copied === undefined ? label : copied ? t("Copiado", "Copied", "Copiado") : t("Não foi possível copiar", "Unable to copy", "No se pudo copiar")
  const timeout = useRef<number>(undefined)
  useEffect(() => () => clearTimeout(timeout.current), [])
  return <IconButton label={state} onClick={async () => {
    try { await navigator.clipboard.writeText(typeof value === 'string' ? value : value()); set(true) }
    catch { set(false) }
    clearTimeout(timeout.current)
    timeout.current = window.setTimeout(() => set(undefined), 1800)
  }}>{copied ? <Check size={16}/> : <Copy size={16}/>}
    <span className="sr" role="status">{state}</span></IconButton>
}

export type Action = 'editPrompt' | 'editAnswer' | 'favoritePrompt' | 'favoriteAnswer' | 'fork' | 'retry'
// Keep the real GFM header and the same focusable Table mounted even when
// an ambiguous suffix requires reparsing the complete block.
function StreamingTable({text,language}:{text:string,language:string}){
  const previous=useRef<ReturnType<typeof streamTable>>(undefined)
  const table=streamTable(text,views,previous.current)
  useLayoutEffect(()=>{if(table)previous.current=table},[table])
  const source=table?.header??text
  const content=useMemo(()=><Text text={source} locale={language}/>,[source,language])
  return <StreamRows.Provider value={table?.rows}>{content}</StreamRows.Provider>
}

export const Formatted = memo(function Formatted({text,stream,locale,defer}:{text:string,locale:string,stream?:boolean,defer?:boolean}) {
  const previous=useRef<ReturnType<typeof streamItems>>(undefined)
  const items=stream?streamItems(text,previous.current):undefined
  useLayoutEffect(()=>{if(items)previous.current=items},[items])
  if(items)return items.content
  if(stream && text.startsWith('|'))return <StreamingTable text={text} language={locale}/>
  const fence=compactFence(text)
  if(!fence){
    // A partial marker can force a GFM fallback on the next frame. Keep
    // interactive links and code in the same tree to preserve their focus.
    const nodes=prose(text,stream?undefined:views,defer)
    if(nodes)return nodes
  }
  return <Markdown remarkPlugins={fence ? [gfm,fence.restore] : plugins} skipHtml components={components}>
    {fence?.source ?? text}
  </Markdown>
})

// Keep the reader context stable for every finished block. Otherwise each
// token in the tail wakes up all previously rendered code controls.
const StreamPart=memo(function StreamPart({start,active,open,text,language}:{
  start:number,active?:number,open:(next:Reading)=>void,text:string,language:string
}){
  return <StreamCode.Provider value={{start,active,open}}>
    <Formatted locale={language} text={text} stream/>
  </StreamCode.Provider>
})

// Sample the latest complete buffer, never individual deltas. A continuous stream
// must not postpone the next render, and completion must bypass the timer.
function LiveMarkdown({text,language,live}:{text:string,language:string,live:boolean}) {
  // Keep the same code viewer while a reply changes and on its last frame.
  const [stream]=useState(live)
  const [reader,open]=useState<Reading>()
  const [shown,show]=useState(()=>live && text ? sampleReply(text) : undefined)
  const latest=useRef(text)
  useLayoutEffect(()=>{latest.current=text},[text])
  const pending=live && (shown?.sample.text ?? '')!==text
  // Keep the same boundaries after completion to preserve code scroll, folding
  // and line wrapping when the last chunk arrives.
  const current=live ? shown : undefined
  const blocks=useMemo(()=>{
    if(current)return current.display
    const {blocks}=sampleMarkdown(text)
    return stream || (blocks.at(-1)?.length??0)>32768 ? streamBlocks(blocks):blocks
  },[current,text,stream])
  const tail=blocks.at(-1)?.length??0
  useEffect(()=>{
    if(!live && shown) { show(undefined); return }
    if(!pending)return
    function publish() {
      const value=latest.current
      show(value ? sampleReply(value,shown) : undefined)
    }
    if(!shown) { publish(); return }
    const delay=markdownInterval(tail)
    const timer=window.setTimeout(publish,delay)
    return ()=>window.clearTimeout(timer)
  },[pending,shown,live,tail])
  const active=reader?.at
  const content=useMemo(()=>{
    let start=0
    return blocks.map((block,i)=>{
      // Keep both ends measurable when opening a chat or restoring its
      // scroll position. Never reparent a running response on completion.
      const defer=blocks.length>=5 && i>0 && i<blocks.length-1
      const node=stream?<StreamPart language={language} text={block} start={start} active={active} open={open}/>:
        <Formatted locale={language} text={block} defer={defer}/>
      start+=block.length+2
      return <Fragment key={i}>{i>0 && '\n'}{node}</Fragment>
    })
  },[blocks,language,stream,active])
  return <>{content}{reader && <CodeReader text={reader.text} name={reader.name} close={()=>open(undefined)}/>}</>
}
function VersionArrows({step,select,question=false}:{step:Step,select?:(to:VersionTarget)=>void,question?:boolean}) {
  const {previous,next,position,count}=step
  return <span role="group" className="version-arrows" tabIndex={-1}
    aria-label={question?t('Versões da pergunta','Question versions','Versiones de la pregunta'):t('Versões da resposta','Answer versions','Versiones de la respuesta')}
    onKeyDown={e=>{
      if(e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)return
      const target=e.key==='ArrowLeft'?previous:e.key==='ArrowRight'?next:undefined
      if(target && select){ e.preventDefault();select(target) }
    }}>
    <IconButton label={t('Versão anterior','Previous version','Versión anterior')} disabled={!previous || !select}
      onClick={()=>previous && select?.(previous)}><ChevronLeft size={16}/></IconButton>
    <span aria-live="polite">{position} / {count}</span>
    <IconButton label={t('Próxima versão','Next version','Siguiente versión')} disabled={!next || !select}
      onClick={()=>next && select?.(next)}><ChevronRight size={16}/></IconButton>
  </span>
}

export default memo(function Exchange({ turn:initial, frame, start, busy, average, justCompleted, act, pin, jump, reuse, preview, quote, choices, selectVersion, turnIndex, openVariant, tools }: {
  tools?:boolean
  busy?:boolean
  frame?:StreamFrame
  average?:Average
  justCompleted?:boolean
  turnIndex?:number
  choices?:Choices
  selectVersion?:(slot:number,to?:VersionTarget)=>void
  openVariant?:()=>void
  locale?: string
  preview:(file:Attachment)=>void
  quote?:(text:string)=>void
  reuse?:(file:Attachment)=>void
  turn: Turn, start?: number, act?: (turn: Turn, action: Action) => void, pin?: (turn: Turn) => void
  jump?: { side: 'answer' | 'prompt', version?:boolean }
}) {
  const turn=useFrame(frame)?.turn??initial
  const select=!busy && selectVersion && turnIndex!==undefined?(to?:VersionTarget)=>selectVersion(turnIndex,to):undefined
  const { prompt, answer: a } = turn
  const parts=useMemo(()=>splitCitation(prompt.text,turn.quoteSize),[prompt.text,turn.quoteSize])
  const [fresh]=useState(start!==undefined || justCompleted)
  const [more,expand]=useState(false)
  const showExtra=tools || more
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!jump) return
    const controls=jump.version && ref.current?.querySelector<HTMLElement>(
      jump.side==='prompt'?'.prompt-actions .version-arrows':'.answer-foot .version-arrows')
    const node = controls || ref.current?.querySelector<HTMLElement>(jump.side === 'prompt' ? '.question' : '.answer')
    node?.scrollIntoView({block:'center'})
    node?.focus({preventScroll:true})
  }, [jump])
  function favorite(user: boolean) {
    const field = user ? 'favoritePrompt' : 'favoriteAnswer'
    return <IconButton disabled={busy} aria-pressed={!!turn[field]} onClick={() => act?.(turn,field)}
      label={turn[field]
        ? user ? t('Desfavoritar pergunta','Unfavorite question','Quitar pregunta de favoritos') : t('Desfavoritar resposta','Unfavorite response','Quitar respuesta de favoritos')
        : user ? t('Favoritar pergunta','Favorite question','Añadir pregunta a favoritos') : t('Favoritar resposta','Favorite response','Añadir respuesta a favoritos')}>
      <Star size={15} fill={turn[field] ? 'currentColor' : 'none'}/></IconButton>
  }
  return <section className="exchange" ref={ref} data-turn-index={turnIndex} data-fresh={fresh || undefined}
    data-stream={start===undefined ? undefined : a.stage ?? 'waiting'}>
    {openVariant && <div className="version-preview" role="group" aria-label={t('Prévia da versão','Version preview','Vista previa de versión')}>
      <small>{t('Prévia','Preview','Vista previa')}</small>
      <button disabled={!select} onClick={openVariant}><Check size={14}/>{t('Usar versão','Use version','Usar versión')}</button>
      <button disabled={!select} onClick={()=>select?.()}>{t('Voltar à atual','Show current','Ver actual')}</button>
    </div>}
    <div className="question" tabIndex={-1}><Files files={prompt.files} preview={preview}/>{turn.voiceSession && !prompt.text && <small>{t('Voz · sem transcrição','Voice · no transcript','Voz · sin transcripción')}</small>}{prompt.text && <div>{parts.citation && <details className="sent-citation"><summary>{parts.citation}</summary><blockquote>{parts.citation}</blockquote></details>}{parts.text}</div>}</div>
    <div className="actions prompt-actions">
      {choices?.prompt && <VersionArrows question step={choices.prompt} select={select}/>}
      {act && <>
      {prompt.text && <CopyText label={t("Copiar pergunta", "Copy question", "Copiar pregunta")} value={prompt.text}/>}
      {favorite(true)}
      <IconButton disabled={busy} label={t("Editar mensagem", "Edit message", "Editar mensaje")} onClick={() => act(turn,'editPrompt')}><Pencil size={15}/></IconButton>
    </>}</div>
    <div className="answer" tabIndex={-1}>
      <Activity a={a} start={start} average={average} justCompleted={justCompleted}/>
      <div className="markdown" aria-busy={start!==undefined}>
        {turn.voiceSession && !a.text && <small>{t('Sem resposta transcrita','No transcribed reply','Sin respuesta transcrita')}</small>}
        <LiveMarkdown language={locale()} text={a.text} live={start!==undefined}/>
        {a.files?.map((f, i) => <div className="generated" key={i}>
          <button className="image-open" aria-label={t("Ampliar imagem gerada ", "Enlarge generated image ", "Ampliar imagen generada ") + (i+1)} onClick={()=>preview(f)}>
            <img loading="lazy" decoding="async" src={data(f)} onLoad={e=>{
            const image=e.currentTarget
            image.dataset.hint=image.naturalWidth+' × '+image.naturalHeight+' px · '+f.mime.slice(6).toUpperCase()
          }} alt={t("Imagem gerada ", "Generated image ", "Imagen generada ") + (i + 1)}/>
          </button>
          <a download={f.name} href={data(f)}><Download size={16}/> {t("Baixar imagem", "Download image", "Descargar imagen")}</a>
          {reuse && start===undefined && <button disabled={busy} className="reuse" data-hint={t("Usar como referência em uma edição", "Use as a reference for editing", "Usar como referencia para editar")} onClick={()=>reuse(f)}><Pencil size={14}/> {t("Editar imagem", "Edit image", "Editar imagen")}</button>}
        </div>)}
      </div>
      {a.warnings.map((s, i) => <p className="warning" key={i}>{s}</p>)}
      {start === undefined && <div className="answer-foot">
        <div className={'actions'+(more?' show-more':'')} onKeyDown={e=>{
          if(e.key==='Escape' && more && !tools){e.currentTarget.querySelector<HTMLButtonElement>('.action-toggle')?.focus();expand(false)}
        }}>
        {a.text && <CopyText value={a.text}/>}
        {choices?.answer && <VersionArrows step={choices.answer} select={select}/>}
        {act && <IconButton disabled={busy} label={t("Gerar novamente em nova versão", "Regenerate in a new version", "Regenerar en una nueva versión")} onClick={() => act(turn,'retry')}><RotateCcw size={15}/></IconButton>}
        {!tools && <IconButton className="action-toggle" label={more?t("Recolher ações", "Collapse actions", "Contraer acciones"):t("Mais ações da resposta", "More response actions", "Más acciones de la respuesta")} aria-expanded={more} onClick={()=>expand(!more)}><Ellipsis size={18}/></IconButton>}
        {showExtra && a.text && quote && <IconButton disabled={busy} label={t("Citar resposta", "Quote response", "Citar respuesta")} onClick={()=>{expand(false);quote(a.text)}}><TextQuote size={16}/></IconButton>}
        {pin && (showExtra || turn.pinned) && <IconButton disabled={busy} label={turn.pinned ? t("Desafixar do contexto", "Unpin from context", "Desfijar del contexto") : t("Fixar no contexto", "Pin to context", "Fijar en el contexto")} aria-pressed={!!turn.pinned}
          onClick={() => pin(turn)}><Pin size={16} fill={turn.pinned ? 'currentColor' : 'none'}/></IconButton>}
        {act && (showExtra || turn.favoriteAnswer) && favorite(false)}
        {act && showExtra && <>
          <IconButton disabled={busy} label={t("Editar resposta ou regenerar trecho", "Edit response or regenerate a passage", "Editar respuesta o regenerar un fragmento")} onClick={() => act(turn,'editAnswer')}><Pencil size={15}/></IconButton>
          <IconButton disabled={busy} label={t("Ramificar daqui", "Branch from here", "Crear rama desde aquí")} onClick={() => act(turn,'fork')}><GitBranch size={16}/></IconButton>
        </>}
        </div>
        {turn.edited ? <small>{t("Resposta editada", "Edited response", "Respuesta editada")}{a.finishedAt && ' · ' + stamp(a.finishedAt)}</small> : turn.voiceSession?<small>{t('Voz','Voice','Voz')} · {modelTitle(a.model)}{a.finishedAt && ' · '+stamp(a.finishedAt)}</small>:<Stats a={a}/>}
      </div>}
    </div>
  </section>
})
