import { memo, useEffect, useState } from 'react'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import { Check, ChevronRight, Copy, Download, Globe, Pin, RotateCcw } from 'lucide-react'
import { getModel } from '../shared/models.ts'
import { Files, data } from './common.tsx'
import { number, type Answer, type Source, type Turn } from './chat.ts'
import { IconButton, Logo } from './common.tsx'

const plugins = [gfm]
export function Text({ text }: { text: string }) {
  return <Markdown remarkPlugins={plugins} skipHtml components={{
    img: ({ alt }) => <em>{alt || 'Imagem externa'}</em>,
    a: ({ href, children }) => href && /^https?:\/\//i.test(href) ?
      <a href={href} target="_blank" rel="noreferrer">{children}</a> : <>{children}</>,
  }}>{text}</Markdown>
}
const stages = { reasoning: 'Raciocinando', web: 'Pesquisando', code: 'Executando código', image: 'Criando imagem', answer: 'Respondendo' }
const duration = (ms: number) => (ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + ' s'
function Sources({ list }: { list: Source[] }) {
  if (!list.length) return null
  return <div className="sources">{list.map(s => <a key={s.url} target="_blank" rel="noreferrer" title={s.title} href={s.url}>
    <Globe size={13}/>{new URL(s.url).hostname.replace(/^www\./, '')}</a>)}</div>
}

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
  else if (a.reasoningMs > 0) info.push('Raciocínio · ≈' + duration(a.reasoningMs))
  else info.push('Resposta em ' + duration(a.elapsed))
  if (a.usage?.reasoning) info.push(number(a.usage.reasoning) + ' tokens de raciocínio')
  if (a.queries.length) info.push(a.queries.length === 1 ? '1 pesquisa' : a.queries.length + ' pesquisas')
  if (a.scripts.length) info.push('Código')
  return <details className="activity" onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary><ChevronRight size={15}/><span>{info.join(' · ')}</span></summary>
    {expanded && <div>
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

const Formatted = memo(Text)
export default memo(function Exchange({ turn, start, retry, pin }: {
  turn: Turn, start?: number, retry?: () => void, pin?: (turn: Turn) => void
}) {
  const { prompt, answer: a } = turn
  const model = getModel(a.model)
  return <section className="exchange">
    <div className="question"><Files files={prompt.files}/>{prompt.text && <div>{prompt.text}</div>}</div>
    <div className="answer">
      <div className="byline"><Logo provider={model.provider}/>{model.label}</div>
      <Activity a={a} start={start}/>
      <div className="markdown">
        {start ? <div className="stream">{a.text}</div> : <Formatted text={a.text}/>}
        {a.files?.map((f, i) => <div className="generated" key={i}>
          <img src={data(f)} alt={'Imagem gerada ' + (i + 1)}/>
          <a download={f.name} href={data(f)}><Download size={16}/> Baixar imagem</a>
        </div>)}
        <Sources list={a.sources.filter(s => s.cited)}/>
      </div>
      {a.warnings.map((s, i) => <p className="warning" key={i}>{s}</p>)}
      {!start && <div className="actions">
        {a.text && <CopyText value={a.text}/>}
        {pin && <IconButton label={turn.pinned ? 'Desafixar do contexto' : 'Fixar no contexto'} aria-pressed={!!turn.pinned}
          onClick={() => pin(turn)}><Pin size={16} fill={turn.pinned ? 'currentColor' : 'none'}/></IconButton>}
        {retry && <IconButton label="Gerar novamente" onClick={retry}><RotateCcw size={16}/></IconButton>}
      </div>}
    </div>
  </section>
})
