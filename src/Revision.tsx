import { useEffect, useRef, useState } from 'react'
import { ArrowLeftRight, ArrowUpLeft, ChevronLeft, ChevronRight, Sparkles, X } from 'lucide-react'
import { getModel } from '../shared/models.ts'
import type { Message } from '../shared/types.ts'
import { applyEvent, newAnswer, pageSize, reply, title, visibleTurns, type Conversation } from './chat.ts'
import { Dialog, Files, IconButton } from './common.tsx'
import { prepare } from './context.ts'
import { rewritePrompt, spliceText, type Location } from './versions.ts'

export function Revision({ chat, target, close, submit, apply, connected }: {
  chat: Conversation, target: Location, close: () => void, connected: boolean
  submit: (prompt: Message, fresh: boolean) => void
  apply: (text: string, partial: boolean) => void
}) {
  const turn = chat.turns[target.index]
  const user = target.side === 'prompt'
  const original = turn[target.side]
  const [text, setText] = useState(original.text)
  const [fresh, setFresh] = useState(false)
  const [instruction, setInstruction] = useState('')
  const [range, setRange] = useState<[number,number]>([0,0])
  const [proposal, propose] = useState('')
  const [partial, setPartial] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const control = useRef<AbortController | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const [start,end] = range
  useEffect(() => () => control.current?.abort(), [])
  async function rewrite() {
    if (control.current || start === end) return
    if (!connected) { setError('Configure a chave do modelo antes de regenerar.'); return }
    const abort = new AbortController()
    control.current = abort
    setBusy(true); setError('')
    try {
      const prompt = rewritePrompt(turn,text,start,end,instruction)
      const settings = { ...chat.settings, code:false, image:false, web:false, reuseCode:false }
      const plan = prepare(chat.turns.slice(0,target.index),settings,prompt)
      if (plan.needsChoice || plan.tooLarge) throw new Error('Sem espaço para a edição. Ajuste o contexto antes de regenerar.')
      let answer = newAnswer(settings.model)
      const time = Date.now()
      for await (const event of reply({ ...settings, system: plan.system, messages: [...plan.messages,plan.prompt] }, abort.signal)) {
        answer = applyEvent(answer,event,Date.now()-time)
      }
      if (!answer.text.trim() || answer.warnings.length) throw new Error('O modelo não concluiu o trecho. Tente uma seleção menor.')
      propose(answer.text)
    } catch (e) {
      if (!abort.signal.aborted) setError(e instanceof TypeError ? 'Falha de conexão.' : (e as Error).message)
    } finally { control.current = null; setBusy(false) }
  }
  function accept() {
    setText(spliceText(text,start,end,proposal))
    setPartial(true); propose(''); setRange([0,0]); setInstruction('')
    requestAnimationFrame(() => {
      box.current?.focus()
      box.current?.setSelectionRange(start,start + proposal.length)
    })
  }
  return <Dialog heading={user ? 'Editar mensagem' : 'Editar resposta'} className="revision" close={close}>
    <p>{user ? 'A nova versão não inclui a resposta antiga nem as mensagens seguintes.' :
      'Salve a resposta em um ramo ou envie o texto como pergunta sem histórico. O original será preservado.'}</p>
    <textarea data-focus ref={box} value={text} aria-label={user ? 'Sua mensagem' : 'Texto da resposta'} readOnly={busy || !!proposal}
      onChange={e => { setText(e.target.value); setRange([0,0]); setError('') }}
      onSelect={e => { if (!busy && !proposal) setRange([e.currentTarget.selectionStart,e.currentTarget.selectionEnd]) }}/>
    <Files files={original.files}/>
    {user ? <label className="fresh-context"><input type="checkbox" checked={fresh} onChange={e => setFresh(e.target.checked)}/>
      Enviar sem as mensagens anteriores</label> : proposal ?
      <div className="proposal"><small>Substituição proposta</small><pre>{proposal}</pre>
        <div className="buttons"><button onClick={() => propose('')}>Descartar</button>
          <button className="primary" onClick={accept}>Aplicar trecho</button></div>
      </div> : <>
        <small>{start === end ? 'Selecione um trecho acima para regenerá-lo com ' + getModel(chat.settings.model).label + '.' :
          (end-start) + ' caracteres selecionados · ' + getModel(chat.settings.model).label}</small>
        <div className="row instruction">
          <input aria-label="Orientação para o trecho" placeholder="Ex. Torne mais direto" disabled={busy}
            value={instruction} onChange={e => setInstruction(e.target.value)}/>
          {busy ? <button onClick={() => control.current?.abort()}>Parar</button> :
            <button disabled={start === end} onClick={() => void rewrite()}><Sparkles size={15}/>Regenerar trecho</button>}
        </div>
      </>}
    {error && <p className="error" role="alert">{error}</p>}
    {!proposal && <div className="buttons">
      {user ? <button onClick={close}>Cancelar</button> :
        <button disabled={busy || !text.trim()} data-hint="Começar sem histórico com o texto editado"
          onClick={() => submit({ role: 'user', text },true)}>Enviar como pergunta</button>}
      <button className="primary" disabled={busy || (!text.trim() && !original.files?.length) || (!user && text === original.text)}
        onClick={() => user ? submit({ ...turn.prompt, text },fresh) : apply(text,partial)}>
        {user ? 'Enviar em nova versão' : 'Salvar nova versão'}</button>
    </div>}
  </Dialog>
}

export function Reference({ chat, close, swap, take, disabled }: {
  chat: Conversation, close: () => void, swap: () => void, take: (text: string) => void, disabled: boolean
}) {
  const [page, setPage] = useState(0)
  const scroll = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const view = scroll.current
    if (view) view.scrollTop = view.scrollHeight
  }, [page,chat.id])
  return <aside className="reference" aria-label="Conversa de referência">
    <div className="row ref-bar"><span>{title(chat)}<small>Referência · somente leitura</small></span>
      <IconButton label="Trocar lados" disabled={disabled} onClick={swap}><ArrowLeftRight size={16}/></IconButton>
      <IconButton label="Fechar comparação" onClick={close}><X size={17}/></IconButton>
    </div>
    {chat.turns.length > pageSize && <div className="row ref-pages">
      <IconButton label="Anteriores na referência" disabled={(page+1)*pageSize >= chat.turns.length} onClick={() => setPage(page+1)}><ChevronLeft/></IconButton>
      <small>Página {page + 1}</small>
      <IconButton label="Recentes na referência" disabled={!page} onClick={() => setPage(page-1)}><ChevronRight/></IconButton>
    </div>}
    <div className="ref-log" ref={scroll}>
      {visibleTurns(chat.turns,page).map(({prompt,answer},i) => <section key={i}>
        <div className="question"><Files files={prompt.files}/><div>{prompt.text}</div></div>
        <div className="stream">{answer.text}</div><Files files={answer.files}/>
        {answer.text && <button disabled={disabled} onClick={() => take(answer.text)}><ArrowUpLeft size={14}/>Trazer para o rascunho</button>}
      </section>)}
    </div>
  </aside>
}
