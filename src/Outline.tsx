import { useDeferredValue, useMemo, useState } from 'react'
import { Brain, Code2, Globe, Star } from 'lucide-react'
import type { Turn } from './chat.ts'
import { Dialog } from './common.tsx'

const filters = ['Tudo', 'Favoritos', 'Raciocínio', 'Web', 'Código'] as const
const fold = (s:string) => s.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase()

export function Outline({ turns, close, select }: {
  turns: Turn[], close:()=>void, select:(index:number)=>void
}) {
  const [text, search] = useState('')
  const [filter, choose] = useState<typeof filters[number]>('Tudo')
  const [limit, more] = useState(60)
  const query = useDeferredValue(fold(text.trim()))
  const rows = useMemo(() => turns.map((turn,index) => {
    const {prompt,answer} = turn
    const name = prompt.text.trim() || prompt.files?.[0]?.name || 'Anexo'
    return { index, name, key:fold(name), favorite:turn.favoritePrompt || turn.favoriteAnswer,
      reasoning:!!answer.summary, web:!!(answer.queries.length || answer.sources.length),
      code:!!answer.scripts.length || answer.text.includes('```') }
  }).reverse(), [turns])
  const hits = useMemo(() => rows.filter(row => row.key.includes(query) &&
    (filter === 'Tudo' || (filter === 'Favoritos' && row.favorite) || (filter === 'Web' && row.web) ||
    (filter === 'Raciocínio' && row.reasoning) || (filter === 'Código' && row.code))), [rows, query, filter])
  return <Dialog className="outline" heading="Nesta conversa" close={close}>
    <input data-focus type="search" placeholder="Filtrar perguntas…" aria-label="Filtrar perguntas" value={text}
      onChange={e=>{ search(e.target.value); more(60) }}
      onKeyDown={e=>{if(e.key==='Enter' && hits.length && query===fold(text.trim())) select(hits[0].index)}}/>
    <div className="outline-filters">{filters.map(f=><button key={f} aria-pressed={f===filter}
      onClick={()=>{choose(f); more(60)}}>{f}</button>)}</div>
    <div className="outline-items">
      {!hits.length && <p role="status">Nenhuma pergunta encontrada.</p>}
      {hits.slice(0,limit).map(row=><button key={row.index} onClick={()=>select(row.index)}>
        <small>{row.index+1}</small><span>{row.name.slice(0,240)}</span>
        {row.favorite && <Star size={14} aria-label="Favorito"/>}
        {row.reasoning && <Brain size={14} aria-label="Raciocínio"/>}
        {row.web && <Globe size={14} aria-label="Web"/>}
        {row.code && <Code2 size={14} aria-label="Código"/>}
      </button>)}
      {hits.length>limit && <button onClick={()=>more(limit+60)}>Mostrar mais</button>}
    </div>
  </Dialog>
}
