import {TextArea} from '../ui/PanelGrip.tsx'
import { locale, t } from '../ui/i18n.ts'
import { lazy, memo, Suspense, useEffect, useRef, useState } from 'react'
import { ArrowLeftRight, ArrowUpLeft, ChevronLeft, ChevronRight, Sparkles, X } from 'lucide-react'
import { getModel } from '../../shared/models.ts'
import type { Message } from '../../shared/types.ts'
import { applyEvent, generation, type Generation, newAnswer, pageSize, reply, title, visibleTurns, type Conversation } from './chat.ts'
import { Dialog, Files, IconButton } from '../ui/common.tsx'
import { prepare } from './context.ts'
import { rewritePrompt, spliceText, type Location } from '../history/versions.ts'

export function Revision({ chat, target, close, submit, apply, connected }: {
  chat: Conversation, target: Location, close: () => void, connected: boolean
  submit: (prompt: Message, fresh: boolean) => Promise<string|undefined>
  apply: (text: string, partial: boolean, revisions:Generation[]) => void
}) {
  const turn = chat.turns[target.index]
  const user = target.side === 'prompt'
  const original = turn[target.side]
  const [text, setText] = useState(original.text)
  const [fresh, setFresh] = useState(false)
  const [instruction, setInstruction] = useState('')
  const [range, setRange] = useState<[number,number]>([0,0])
  const [proposal, propose] = useState('')
  const revisions=useRef<Generation[]>([])
  const [partial, setPartial] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const control = useRef<AbortController | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const [start,end] = range
  useEffect(() => () => control.current?.abort(), [])
  async function submitEdit(prompt:Message,empty:boolean){
    if(busy)return
    setBusy(true)
    try {
      const problem=await submit(prompt,empty)
      if(problem)setError(problem)
    }finally{setBusy(false)}
  }
  async function rewrite() {
    if (control.current || start === end) return
    if (!connected) { setError(t("Configure a chave do modelo antes de regenerar.", "Set up the model key before regenerating.", "Configura la clave del modelo antes de regenerar.")); return }
    const abort = new AbortController()
    control.current = abort
    setBusy(true); setError('')
    try {
      const prompt = rewritePrompt(turn,text,start,end,instruction)
      const settings = { ...chat.settings, code:false, image:false, web:false, reuseCode:false }
      const plan = prepare(chat.turns.slice(0,target.index),settings,prompt)
      if (plan.needsChoice || plan.tooLarge) throw new Error(t("Sem espaço para a edição. Ajuste o contexto antes de regenerar.", "Not enough space for the edit. Adjust the context before regenerating.", "No hay espacio para la edición. Ajusta el contexto antes de regenerar."))
      let answer = newAnswer(settings.model)
      const time = Date.now()
      for await (const event of reply({ ...settings, system: plan.system, messages: [...plan.messages,plan.prompt] }, abort.signal)) {
        answer = applyEvent(answer,event,Date.now()-time)
      }
      revisions.current.push({...generation(answer),finishedAt:Date.now()})
      if (!answer.text.trim() || answer.warnings.length) throw new Error(t("O modelo não concluiu o trecho. Tente uma seleção menor.", "The model did not finish the passage. Try a shorter selection.", "El modelo no terminó el fragmento. Prueba con una selección más corta."))
      propose(answer.text)
    } catch (e) {
      if (!abort.signal.aborted) setError(e instanceof TypeError ? t("Falha de conexão.", "Connection failed.", "Error de conexión.") : (e as Error).message)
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
  return <Dialog heading={user ? t("Editar mensagem", "Edit message", "Editar mensaje") : t("Editar resposta", "Edit response", "Editar respuesta")} className="revision" close={close}>
    <p>{user ? t("A nova versão não inclui a resposta antiga nem as mensagens seguintes.", "The new version excludes the old response and all subsequent messages.", "La nueva versión excluye la respuesta anterior y los mensajes posteriores.") :
      t("Salve uma nova versão da resposta ou envie o texto como pergunta sem histórico. O original será preservado.", "Save a new version of the response or send the text as a question without history. The original will be preserved.", "Guarda una nueva versión de la respuesta o envía el texto como pregunta sin historial. Se conservará el original.")}</p>
    <TextArea slot="Revision1" data-focus ref={box} value={text} aria-label={user ? t("Sua mensagem", "Your message", "Tu mensaje") : t("Texto da resposta", "Response text", "Texto de la respuesta")} readOnly={busy || !!proposal}
      onChange={e => { setText(e.target.value); setRange([0,0]); setError('') }}
      onSelect={e => { if (!busy && !proposal) setRange([e.currentTarget.selectionStart,e.currentTarget.selectionEnd]) }}/>
    <Files files={original.files}/>
    {user ? <label className="fresh-context"><input type="checkbox" checked={fresh} onChange={e => setFresh(e.target.checked)}/>
      {t("Enviar sem as mensagens anteriores", "Send without previous messages", "Enviar sin los mensajes anteriores")}</label> : proposal ?
      <div className="proposal"><small>{t("Substituição proposta", "Suggested replacement", "Reemplazo propuesto")}</small><pre>{proposal}</pre>
        <div className="buttons"><button onClick={() => propose('')}>{t("Descartar", "Discard", "Descartar")}</button>
          <button className="primary" onClick={accept}>{t("Aplicar trecho", "Apply selection", "Aplicar fragmento")}</button></div>
      </div> : <>
        <small>{start === end ? t("Selecione um trecho acima para regenerá-lo com ", "Select a passage above to regenerate it with ", "Selecciona un fragmento arriba para regenerarlo con ") + getModel(chat.settings.model).label + '.' :
          (end-start) + t(" caracteres selecionados · ", " characters selected · ", " caracteres seleccionados · ") + getModel(chat.settings.model).label}</small>
        <div className="row instruction">
          <input aria-label={t("Orientação para o trecho", "Instructions for the passage", "Instrucciones para el fragmento")} placeholder={t("Ex. Torne mais direto", "E.g. Make it more direct", "Ej. Hazlo más directo")} disabled={busy}
            value={instruction} onChange={e => setInstruction(e.target.value)}/>
          {busy ? <button onClick={() => control.current?.abort()}>{t("Parar", "Stop", "Detener")}</button> :
            <button disabled={start === end} onClick={() => void rewrite()}><Sparkles size={15}/>{t("Regenerar trecho", "Regenerate selection", "Regenerar fragmento")}</button>}
        </div>
      </>}
    {error && <p className="error" role="alert">{error}</p>}
    {!proposal && <div className="buttons">
      {user ? <button onClick={close}>{t("Cancelar", "Cancel", "Cancelar")}</button> :
        <button disabled={busy || !text.trim()} data-hint={t("Começar sem histórico com o texto editado", "Start without history using the edited text", "Empezar sin historial con el texto editado")}
          onClick={() => submitEdit({ role: 'user', text },true)}>{t("Enviar como pergunta", "Send as a question", "Enviar como pregunta")}</button>}
      <button className="primary" disabled={busy || (!text.trim() && !original.files?.length) || (!user && text === original.text)}
        onClick={() => user ? submitEdit({ ...turn.prompt, text },fresh) : apply(text,partial,revisions.current)}>
        {user ? t("Enviar em nova versão", "Send in a new version", "Enviar en una versión nueva") : t("Salvar nova versão", "Save new version", "Guardar nueva versión")}</button>
    </div>}
  </Dialog>
}

const ReferenceText = memo(lazy(()=>import('./Transcript.tsx').then(module=>({default:module.Text}))))

export function Reference({ chat, close, swap, take, disabled }: {
  chat: Conversation, close: () => void, swap: () => void, take: (text: string) => void, disabled: boolean
}) {
  const [page, setPage] = useState(0)
  const scroll = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const view = scroll.current
    if (view) view.scrollTop = view.scrollHeight
  }, [page,chat.id])
  return <aside className="reference" aria-label={t("Conversa de referência", "Reference chat", "Conversación de referencia")}>
    <div className="row ref-bar"><span>{title(chat)}<small>{t("Referência · somente leitura", "Reference · read-only", "Referencia · solo lectura")}</small></span>
      <IconButton label={t("Trocar lados", "Swap sides", "Intercambiar lados")} disabled={disabled} onClick={swap}><ArrowLeftRight size={16}/></IconButton>
      <IconButton label={t("Fechar comparação", "Close comparison", "Cerrar comparación")} onClick={close}><X size={17}/></IconButton>
    </div>
    {chat.turns.length > pageSize && <div className="row ref-pages">
      <IconButton label={t("Anteriores na referência", "Earlier reference messages", "Mensajes anteriores de la referencia")} disabled={(page+1)*pageSize >= chat.turns.length} onClick={() => setPage(page+1)}><ChevronLeft/></IconButton>
      <small>{t("Página ", "Page ", "Página ")}{page + 1}</small>
      <IconButton label={t("Recentes na referência", "More recent reference messages", "Mensajes más recientes de la referencia")} disabled={!page} onClick={() => setPage(page-1)}><ChevronRight/></IconButton>
    </div>}
    <div className="ref-log" ref={scroll}>
      {visibleTurns(chat.turns,page).map(({prompt,answer},i) => <section key={i}>
        <div className="question"><Files files={prompt.files}/><div>{prompt.text}</div></div>
        <div className="markdown"><Suspense fallback={t('Carregando resposta…','Loading reply…','Cargando respuesta…')}>
          <ReferenceText text={answer.text} locale={locale()}/>
        </Suspense></div><Files files={answer.files}/>
        {answer.text && <button disabled={disabled} onClick={() => take(answer.text)}><ArrowUpLeft size={14}/>{t("Trazer para o rascunho", "Add to draft", "Añadir al borrador")}</button>}
      </section>)}
    </div>
  </aside>
}
