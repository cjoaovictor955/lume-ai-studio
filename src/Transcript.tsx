import { memo, useEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import { Check, ChevronRight, Copy, Download, GitBranch, Globe, Pencil, Pin, RotateCcw, Star } from 'lucide-react'
import type { Attachment } from '../shared/types.ts'
import { Files, data } from './common.tsx'
import { modelTitle, number, type Answer, type Source, type Turn } from './chat.ts'
import { IconButton } from './common.tsx'

const plugins = [gfm]
export function Text({ text }: { text: string }) {
  return <Markdown remarkPlugins={plugins} skipHtml components={{
    img: ({ alt }) => <em>{alt || 'Imagem externa'}</em>,
    a: ({ href, children }) => href && /^https?:\/\//i.test(href) ?
      <a href={href} target="_blank" rel="noreferrer">{children}</a> : <>{children}</>,
  }}>{text}</Markdown>
}
const stages = { reasoning: 'Raciocinando', web: 'Pesquisando', code: 'Executando código', image: 'Criando imagem', answer: 'Respondendo' }
const duration = (ms: number) => (ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + ' s'
function Sources({ list }: { list: Source[] }) {
  if (!list.length) return null
  return <div className="sources">{list.map(s => <a key={s.url} target="_blank" rel="noreferrer" title={s.title} href={s.url}>
    <Globe size={13}/>{new URL(s.url).hostname.replace(/^www\./, '')}</a>)}</div>
}

const stamp = (ms: number) => new Date(ms).toLocaleString('pt-BR', {dateStyle:'short',timeStyle:'short'})
const rate = (n: number) => n.toLocaleString('pt-BR',{maximumFractionDigits:1})

function Activity({ a, start }: { a: Answer, start?: number }) {
  const [expanded, setExpanded] = useState(false)
  const [now, set] = useState(Date.now)
  useEffect(() => {
    if (!start) return
    const id = window.setInterval(() => set(Date.now()), 500)
    return () => clearInterval(id)
  }, [start])
  const info = []
  if (start) info.push((a.stage ? stages[a.stage] : 'Aguardando') + ' · ' + duration(Math.max(0, now - start)))
  else {
    if (a.finishedAt) info.push(stamp(a.finishedAt))
    info.push(duration(a.elapsed))
    if (a.speed) info.push('≈' + rate(a.speed.median) + ' tok/s')
  }
  return <details className="activity" onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary><ChevronRight size={15}/><span>{info.join(' · ')}</span></summary>
    {expanded && <div>
      <small>{modelTitle(a.model)}</small>
      {a.servedModel && <p>Modelo informado · {a.servedModel}</p>}
      {!start && <>
        {a.firstTextMs !== undefined && <p>Primeiro texto · {duration(a.firstTextMs)}</p>}
        {a.speed ? <>
          <p>Mediana ≈ {rate(a.speed.median)} tok/s · Pico ≈ {rate(a.speed.peak)} tok/s</p>
          <small>Estimativa por segundo de texto recebido, incluindo pausas. A rede pode afetar os valores.</small>
        </> : a.finishedAt && <small>Sem amostras suficientes para medir a velocidade.</small>}
        {a.usage && <p>Entrada · {number(a.usage.input)} tokens · Saída · {number(a.usage.output)} tokens</p>}
        {a.reasoningMs > 0 && <p>Raciocínio · ≈{duration(a.reasoningMs)}</p>}
      </>}
      {a.summary && <><h4>Resumo do raciocínio</h4>{start ? <div className="stream">{a.summary}</div> : <Text text={a.summary}/>}</>}
      {!!a.queries.length && <><h4>Pesquisas</h4><ol>{a.queries.map((q, i) => <li key={i}>{q}</li>)}</ol></>}
      {!!a.sources.length && <><h4>Fontes consultadas</h4><Sources list={a.sources}/></>}
      {a.scripts.map((s, i) => <div key={i}><h4>Código executado</h4><pre>{s.code}</pre>{s.output && <pre>{s.output}</pre>}</div>)}
      {a.usage?.reasoning !== undefined && <p>{number(a.usage.reasoning)} tokens de raciocínio</p>}
      {!start && <small>Tempo total de resposta · {duration(a.elapsed)}</small>}
      {start && !a.summary && !a.scripts.length && !a.queries.length && <small>Aguardando detalhes do provedor…</small>}
    </div>}
  </details>
}

function CopyText({ value }: { value: string }) {
  const [state, set] = useState('Copiar')
  return <IconButton label={state} onClick={async () => {
    try { await navigator.clipboard.writeText(value); set('Copiado') }
    catch { set('Não foi possível copiar') }
    setTimeout(() => set('Copiar'), 1800)
  }}>{state === 'Copiado' ? <Check size={16}/> : <Copy size={16}/>}
    <span className="sr" role="status">{state}</span></IconButton>
}

export type Action = 'editPrompt' | 'editAnswer' | 'favoritePrompt' | 'favoriteAnswer' | 'fork' | 'retry'
const Formatted = memo(Text)
export default memo(function Exchange({ turn, start, act, pin, jump, reuse }: {
  reuse?:(file:Attachment)=>void
  turn: Turn, start?: number, act?: (turn: Turn, action: Action) => void, pin?: (turn: Turn) => void
  jump?: { side: 'answer' | 'prompt' }
}) {
  const { prompt, answer: a } = turn
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    if (!jump) return
    const node = ref.current?.querySelector<HTMLElement>(jump.side === 'prompt' ? '.question' : '.answer')
    node?.scrollIntoView({block:'center'})
    node?.focus({preventScroll:true})
  }, [jump])
  function favorite(user: boolean) {
    const field = user ? 'favoritePrompt' : 'favoriteAnswer'
    return <IconButton aria-pressed={!!turn[field]} onClick={() => act?.(turn,field)}
      label={(turn[field] ? 'Desfavoritar ' : 'Favoritar ') + (user ? 'pergunta' : 'resposta')}>
      <Star size={15} fill={turn[field] ? 'currentColor' : 'none'}/></IconButton>
  }
  return <section className="exchange" ref={ref}>
    <div className="question" tabIndex={-1}><Files files={prompt.files}/>{prompt.text && <div>{prompt.text}</div>}</div>
    {act && <div className="actions prompt-actions">
      {favorite(true)}
      <IconButton label="Editar mensagem" onClick={() => act(turn,'editPrompt')}><Pencil size={15}/></IconButton>
    </div>}
    <div className="answer" tabIndex={-1}>
      {start && <Activity a={a} start={start}/>}
      <div className="markdown">
        {start ? <div className="stream">{a.text}</div> : <Formatted text={a.text}/>}
        {a.files?.map((f, i) => <div className="generated" key={i}>
          <img loading="lazy" decoding="async" src={data(f)} onLoad={e=>{
            const image=e.currentTarget
            image.title=image.naturalWidth+' × '+image.naturalHeight+' px · '+f.mime.slice(6).toUpperCase()
          }} alt={'Imagem gerada ' + (i + 1)}/>
          <a download={f.name} href={data(f)}><Download size={16}/> Baixar imagem</a>
          {reuse && <button className="reuse" title="Usar como referência em uma edição" onClick={()=>reuse(f)}><Pencil size={14}/> Editar imagem</button>}
        </div>)}
        <Sources list={a.sources.filter(s => s.cited)}/>
      </div>
      {a.warnings.map((s, i) => <p className="warning" key={i}>{s}</p>)}
      {!start && (turn.edited ? <small>Resposta editada{a.finishedAt && ' · ' + stamp(a.finishedAt)}</small> : <Activity a={a}/>)}
      {!start && <div className="actions">
        {a.text && <CopyText value={a.text}/>}
        {pin && <IconButton label={turn.pinned ? 'Desafixar do contexto' : 'Fixar no contexto'} aria-pressed={!!turn.pinned}
          onClick={() => pin(turn)}><Pin size={16} fill={turn.pinned ? 'currentColor' : 'none'}/></IconButton>}
        {act && <>
          {favorite(false)}
          <IconButton label="Editar resposta ou regenerar trecho" onClick={() => act(turn,'editAnswer')}><Pencil size={15}/></IconButton>
          <IconButton label="Gerar novamente em nova versão" onClick={() => act(turn,'retry')}><RotateCcw size={15}/></IconButton>
          <IconButton label="Ramificar daqui" onClick={() => act(turn,'fork')}><GitBranch size={16}/></IconButton>
        </>}
      </div>}
    </div>
  </section>
})
