import { t } from '../ui/i18n.ts'
import { useDeferredValue, useMemo, useState } from 'react'
import { Brain, Code2, Globe, Star } from 'lucide-react'
import type { Turn } from './chat.ts'
import { fold } from '../history/versions.ts'
import { Dialog } from '../ui/common.tsx'

const filters = ['Tudo', 'Favoritos', 'Raciocínio', 'Web', 'Código'] as const

export function Outline({ turns, close, select }: {
  turns: Turn[], close:()=>void, select:(index:number)=>void
}) {
  const labels = {
    Tudo:t('Tudo','All','Todo'), Favoritos:t('Favoritos','Favorites','Favoritos'),
    Raciocínio:t('Raciocínio','Reasoning','Razonamiento'), Web:'Web', Código:t('Código','Code','Código')
  }
  const attachment = t('Anexo','Attachment','Archivo adjunto')
  const [text, search] = useState('')
  const [filter, choose] = useState<typeof filters[number]>('Tudo')
  const [limit, more] = useState(60)
  const query = useDeferredValue(fold(text.trim()))
  const rows = useMemo(() => turns.map((turn,index) => {
    const {prompt,answer} = turn
    const name = prompt.text.trim() || prompt.files?.[0]?.name || attachment
    return { index, name, key:fold(name), favorite:turn.favoritePrompt || turn.favoriteAnswer,
      reasoning:!!answer.summary, web:!!(answer.queries.length || answer.sources.length),
      code:!!answer.scripts.length || answer.text.includes('```') }
  }).reverse(), [turns,attachment])
  const hits = useMemo(() => rows.filter(row => row.key.includes(query) &&
    (filter === 'Tudo' || (filter === 'Favoritos' && row.favorite) || (filter === 'Web' && row.web) ||
    (filter === 'Raciocínio' && row.reasoning) || (filter === 'Código' && row.code))), [rows, query, filter])
  return <Dialog className="outline" heading={t("Nesta conversa", "In this chat", "En esta conversación")} close={close}>
    <input data-focus type="search" placeholder={t("Filtrar perguntas…", "Filter questions…", "Filtrar preguntas…")} aria-label={t("Filtrar perguntas", "Filter questions", "Filtrar preguntas")} value={text}
      onChange={e=>{ search(e.target.value); more(60) }}
      onKeyDown={e=>{if(e.key==='Enter' && hits.length && query===fold(text.trim())) select(hits[0].index)}}/>
    <div className="outline-filters">{filters.map(f=><button key={f} aria-pressed={f===filter}
      onClick={()=>{choose(f); more(60)}}>{labels[f]}</button>)}</div>
    <div className="outline-items">
      {!hits.length && <p role="status">{t("Nenhuma pergunta encontrada.", "No questions found.", "No se encontraron preguntas.")}</p>}
      {hits.slice(0,limit).map(row=><button key={row.index} onClick={()=>select(row.index)}>
        <small>{row.index+1}</small><span>{row.name.slice(0,240)}</span>
        {row.favorite && <Star size={14} aria-label={t("Favorito", "Favorite", "Favorito")}/>}
        {row.reasoning && <Brain size={14} aria-label={labels.Raciocínio}/>}
        {row.web && <Globe size={14} aria-label="Web"/>}
        {row.code && <Code2 size={14} aria-label={labels.Código}/>}
      </button>)}
      {hits.length>limit && <button onClick={()=>more(limit+60)}>{t("Mostrar mais", "Show more", "Mostrar más")}</button>}
    </div>
  </Dialog>
}
