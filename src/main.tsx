import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { prepare, previewContext } from './context.ts'
import { createRoot } from 'react-dom/client'
import {
  ArrowUp, ArrowUpRight, ChevronDown, Download, History, KeyRound, Menu, MessageCircleDashed, Moon,
  PanelLeft, Paperclip, Plus, Settings2, SlidersHorizontal, Square, SquarePen, Sun, TextQuote, X,
} from 'lucide-react'
import { getModel, providers, withModel } from '../shared/models.ts'
import type { Message, Settings, Attachment } from '../shared/types.ts'
import {
  acceptFiles, applyEvent, conversation, estimate, visibleTurns, pageSize, historyDB,
  keys, newAnswer, number, readDefaults, readFile, reply, short, title,
  type Conversation, type Keys, type Turn,
} from './chat.ts'
import { Files, IconButton } from './common.tsx'
import { ContextPanel, ExportPanel, HistoryPanel, KeyPanel, ModelList, SettingsPanel, SystemPanel, ToolsPanel } from './Panels.tsx'
import { Wave } from './Wave.tsx'
import '@fontsource-variable/inter'
import './style.css'

const Exchange = lazy(() => import('./Transcript.tsx'))
type Panel = 'limit' | 'export' | 'keys' | 'system' | 'settings' | 'history'
type Popup = 'tools' | 'models' | 'context'
type Live = { turn: Turn, start: number, retry: boolean, tokens: number, omitted: number }

function preference(key: string) {
  try { return localStorage.getItem('lume.' + key) }
  catch { return null }
}
function App() {
  const [light, setLight] = useState(() => preference('theme') === 'light')
  const [enter, setEnter] = useState(() => preference('enter') !== 'false')
  const [defaults, setDefaults] = useState(readDefaults)
  const [chat, setChat] = useState(() => conversation(defaults))
  const [list, setList] = useState<Conversation[]>([])
  const loadingHistory = useRef(false)
  const [access, setAccess] = useState<Keys>({ openai: false, anthropic: false, gemini: false, groq: false })
  const [draft, setDraft] = useState('')
  const [files, setFiles] = useState<Attachment[]>([])
  const [reading, setReading] = useState(false)
  const [drag, setDrag] = useState(false)
  const [side, setSide] = useState(false)
  const [popup, setPopup] = useState<Popup>()
  const [panel, setPanel] = useState<Panel>()
  const [live, setLive] = useState<Live>()
  const [page, setPage] = useState(0)
  const [error, setError] = useState('')
  const [rejected, setRejected] = useState<{ chat: string, model: string, ceiling: number }>()
  const [reason, setReason] = useState('')
  const [notice, setNotice] = useState('')
  const textarea = useRef<HTMLTextAreaElement>(null)
  const upload = useRef<HTMLInputElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const controller = useRef<AbortController | null>(null)
  const s = chat.settings
  const model = getModel(s.model)
  const blank = !chat.turns.length && !live
  const usage = chat.usageValid && chat.turns.at(-1)?.answer.usage
  const retrying = !!live?.retry
  const history = useMemo(() => retrying ? chat.turns.slice(0, -1) : chat.turns, [chat.turns, retrying])
  const ceiling = rejected?.chat === chat.id && rejected.model === s.model ? rejected.ceiling : undefined
  const preview = useMemo(() => previewContext(history, s, { role: 'user', text: '', files }, ceiling), [history, s, files, ceiling])
  const needsChoice = preview.needsChoice || (!s.compact && !s.rolling && history.length > 0 &&
    preview.tokens + estimate(draft) > preview.budget)
  const measured = usage && !draft && !files.length && !live ? usage.input + usage.output : null
  const tokens = measured ?? (live ? live.tokens + estimate(live.turn.answer.text, live.turn.answer.files)
    : preview.tokens + estimate(draft))
  const omitted = live?.omitted ?? preview.omitted
  const fraction = Math.min(tokens / model.context, 1)

  function remember(key: string, value: string) {
    try { localStorage.setItem('lume.' + key, value); return true }
    catch { setNotice('Não foi possível salvar a preferência neste navegador.'); return false }
  }
  function saveDefaults(value: Settings) {
    if (!remember('defaults.1', JSON.stringify(value))) return false
    setDefaults(value)
    setNotice(getModel(value.model).label + ' definido para novas conversas.')
    return true
  }
  function save(value: Conversation) {
    setChat(value)
    if (!value.temporary && value.turns.length) {
      setList(old => [value, ...old.filter(c => c.id !== value.id)])
      void historyDB.save(value).catch(() => setError('Falha ao salvar o histórico. Exporte a conversa antes de sair.'))
    }
  }
  function configure(value: Settings, keepOpen = false) {
    save({ ...chat, settings: value, usageValid: false })
    if (!keepOpen) setPopup(undefined)
  }
  const pin = useCallback((turn: Turn) => {
    save({ ...chat, usageValid: false, turns: chat.turns.map(t => t === turn ? { ...t, pinned: !t.pinned } : t) })
  }, [chat])
  function open(value: Panel) {
    setPopup(undefined); setSide(false); setPanel(value)
  }
  function manageContext(message = '') {
    setReason(message)
    open('limit')
  }
  function toggle(value: Popup) { setPopup(p => p === value ? undefined : value) }
  function close() { setPanel(undefined) }
  function switchChat(value: Conversation) {
    if (live || reading) return
    if ((draft || files.length || (chat.temporary && chat.turns.length)) &&
      !window.confirm('Descartar o rascunho ou a conversa temporária e continuar?')) return
    setPopup(undefined); setPage(0); setChat(value); setDraft(''); setFiles([]); setError(''); setSide(false); close()
    follow.current = true
    requestAnimationFrame(() => textarea.current?.focus())
  }
  function toggleTemporary() {
    if (chat.turns.length) switchChat(conversation(defaults, !chat.temporary))
    else setChat({ ...chat, temporary: !chat.temporary })
    setSide(false)
  }
  async function remove(c: Conversation) {
    try {
      await historyDB.remove(c.id)
      setList(old => old.filter(v => v.id !== c.id))
      if (c.id === chat.id) { setPage(0); setChat(conversation(defaults)) }
    } catch { setError('Não foi possível excluir a conversa.'); close() }
  }
  async function attach(input: File[]) {
    if (reading || live || !input.length) return
    setError('')
    if (input.reduce((sum, f) => sum + f.size, 0) > 16 * 1024 * 1024) {
      setError('Selecione até 16 MB por vez.'); return
    }
    setReading(true)
    try {
      const added = await Promise.all(input.map(readFile))
      setFiles(previous => [...previous, ...added])
    }
    catch (e) { setError(e instanceof TypeError ? 'Salve o texto em UTF-8 e tente novamente.' : (e as Error).message) }
    finally { setReading(false); textarea.current?.focus() }
  }

  async function send(retry = false) {
    if (controller.current || reading) return
    const prompt: Message = retry ? chat.turns.at(-1)!.prompt : { role: 'user', text: draft, files }
    if (!prompt.text.trim() && !prompt.files?.length) { textarea.current?.focus(); return }
    const turns = retry ? chat.turns.slice(0, -1) : chat.turns
    const plan = prepare(turns, s, prompt, ceiling)
    if (plan.needsChoice || plan.tooLarge) {
      manageContext(plan.needsChoice
        ? 'O próximo envio excede a margem de entrada. Escolha como continuar e envie de novo. Seu rascunho foi mantido.'
        : 'O pedido e os itens obrigatórios não cabem. Reduza o texto ou os anexos, ou desafixe mensagens antes de enviar.')
      return
    }
    if (!access[s.provider]) { open('keys'); return }
    setPage(0)
    const abort = new AbortController()
    controller.current = abort
    follow.current = true
    const start = Date.now()
    let answer = newAnswer(s.model)
    const show = () => setLive({ start, retry, turn: { prompt, answer }, tokens: plan.tokens, omitted: plan.omitted })
    setError(''); setPopup(undefined); show()
    if (!retry) { setDraft(''); setFiles([]) }
    let frame = 0
    try {
      for await (const event of reply({ ...s, system: plan.system, messages: [...plan.messages, plan.prompt] }, abort.signal)) {
        answer = applyEvent(answer, event, Date.now() - start)
        if (!frame) frame = requestAnimationFrame(() => { frame = 0; show() })
      }
      const pinned = retry && chat.turns.at(-1)?.pinned
      save({ ...chat, updated: Date.now(), turns: [...turns, { prompt, answer, pinned }], usageValid: true })
    } catch (e) {
      if (!retry) { setDraft(prompt.text); setFiles(prompt.files ?? []) }
      const msg = e instanceof TypeError ? 'Conexão interrompida. Verifique sua rede.' : (e as Error).message
      if (abort.signal.aborted) setNotice('Resposta cancelada.')
      else {
        setError(msg)
        if (/limite de contexto|recusou o tamanho|pedido muito grande/i.test(msg)) {
          if (turns.length) setRejected({ chat: chat.id, model: s.model, ceiling: Math.max(1, Math.floor(plan.tokens * .75)) })
          manageContext('O provedor recusou o tamanho do pedido. Reduza o histórico ou os anexos antes de reenviar.')
        } else if (/chave/i.test(msg)) {
          void keys().then(setAccess).catch(() => setNotice('Servidor indisponível.'))
          open('keys')
        }
      }
    } finally {
      cancelAnimationFrame(frame)
      controller.current = null
      setLive(undefined)
      requestAnimationFrame(() => { if (!document.querySelector('dialog[open]')) textarea.current?.focus() })
    }
  }
  useEffect(() => {
    void keys().then(setAccess).catch(() => setError('Não foi possível verificar as chaves. Recarregue a página.'))
  }, [])
  useEffect(() => {
    if ((!side && panel !== 'history') || loadingHistory.current) return
    loadingHistory.current = true
    void historyDB.list().then(chats => setList(current => {
      const byId = new Map(chats.map(c => [c.id, c]))
      for (const chat of current) byId.set(chat.id, chat)
      return [...byId.values()].sort((a,b) => b.updated - a.updated)
    })).catch(() => {
      loadingHistory.current = false
      setError('Histórico indisponível neste navegador.')
    })
  }, [side, panel])
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 3200)
    return () => clearTimeout(timer)
  }, [notice])
  useEffect(() => {
    const outside = (e: Event) => {
      if (!(e.target instanceof Element && e.target.closest('[data-popup]'))) setPopup(undefined)
    }
    const keyboard = (e: KeyboardEvent) => {
      if (panel) return
      if (e.key === 'Escape') {
        if (popup === 'tools') document.querySelector<HTMLButtonElement>('[aria-controls="tools"]')?.focus()
        setPopup(undefined); setSide(false)
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !live) {
        e.preventDefault(); open('history')
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', keyboard)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', keyboard)
    }
  }, [panel, popup, live !== undefined])
  useEffect(() => {
    const box = textarea.current
    if (box) { box.style.height = '0px'; box.style.height = box.scrollHeight + 'px' }
  }, [draft, blank])
  useEffect(() => {
    const view = log.current
    if (!view) return
    const scroll = () => { if (follow.current) view.scrollTop = view.scrollHeight }
    const observer = new ResizeObserver(scroll)
    observer.observe(view.firstElementChild!)
    scroll()
    return () => observer.disconnect()
  }, [blank, chat.id, page])

  const blocked = !!live || reading
  const newChat = () => switchChat(conversation(defaults))
  const activeTools = s.web || s.code || s.image || !['auto', 'none'].includes(s.effort)
  const closeSide = () => setSide(false)
  const theme = () => { setLight(!light); remember('theme', light ? 'dark' : 'light') }

  return <div className={'app' + (light ? ' light' : '') + (side ? ' expanded' : '')}
    onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); if (!panel && !blocked) setDrag(true) } }}
    onDrop={e => { e.preventDefault(); setDrag(false); if (!panel) void attach([...e.dataTransfer.files]) }}>
    {side && <button className="shade" aria-label="Recolher menu" onClick={closeSide}/>}
    <aside className="rail" aria-label="Barra lateral">
      <IconButton className="rail-toggle" label={side ? 'Recolher barra lateral' : 'Expandir barra lateral'} aria-expanded={side} onClick={() => setSide(!side)}>
        {side ? <PanelLeft/> : <Menu/>}<span>Menu</span>
      </IconButton>
      <IconButton className="new" disabled={blocked} label="Nova conversa" onClick={newChat}><Plus/><span>Nova conversa</span></IconButton>
      <IconButton label="Histórico (Ctrl + K)" disabled={blocked} onClick={() => open('history')}><History/><span>Histórico</span></IconButton>
      <IconButton label="Conversa temporária" disabled={blocked} aria-pressed={chat.temporary} onClick={toggleTemporary}>
        <MessageCircleDashed/><span>Temporária</span>
      </IconButton>
      {!!chat.turns.length && <IconButton label="Exportar conversa" onClick={() => open('export')}><Download/><span>Exportar</span></IconButton>}
      <div className="recents">
        {side && !!list.length && <><h3>Recentes</h3>{list.slice(0, 40).map(c =>
          <button key={c.id} disabled={blocked} aria-current={c.id === chat.id} onClick={() => switchChat(c)}>{title(c)}</button>)}</>}
      </div>
      <IconButton label="Chaves de API" className={access[s.provider] ? 'connected' : ''} disabled={!!live} onClick={() => open('keys')}><KeyRound/><span>Chaves de API</span></IconButton>
      <IconButton label={light ? 'Tema escuro' : 'Tema claro'} onClick={theme}>{light ? <Moon/> : <Sun/>}<span>{light ? 'Tema escuro' : 'Tema claro'}</span></IconButton>
      <IconButton label="Configurações" disabled={!!live} onClick={() => open('settings')}><Settings2/><span>Configurações</span></IconButton>
    </aside>
    <main>
      <header>
        <IconButton label="Abrir menu" className="mobile menu-btn" onClick={() => setSide(true)}><Menu/></IconButton>
        <div className="brand">Lume</div>
        <div data-popup className="anchor choose">
          <button className="model" aria-label={model.label} disabled={!!live} onClick={() => toggle('models')} aria-expanded={popup === 'models'}>
            <span>{s.provider === 'groq' && <span className="model-provider">Groq · </span>}{model.label.replace(/^Groq · /, '')}</span><ChevronDown size={16}/>
          </button>
          {popup === 'models' && <div className="popup"><ModelList current={model} defaultId={defaults.model}
            select={m => {
              if (m.provider !== s.provider && chat.turns.length &&
                !window.confirm('Ao enviar, o histórico e os anexos desta conversa irão para ' + providers[m.provider] + '. Continuar?')) return
              configure(withModel(m, s))
            }} setDefault={m => saveDefaults(withModel(m, defaults))}/></div>}
        </div>
        <div className="space"/>
        <div data-popup className="anchor meter">
          <button aria-expanded={popup === 'context'} title="Janela de contexto" onClick={() => toggle('context')} className={fraction > .9 ? 'warning' : ''}>
            <svg width="17" height="17" viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="10" cy="10" r="7.6" fill="none" stroke="currentColor" opacity=".35" strokeWidth="2.4"/>
              <circle cx="10" cy="10" r="7.6" fill="none" stroke="var(--accent)" strokeWidth="2.4" pathLength="100" strokeDasharray={fraction * 100 + ' 100'} transform="rotate(-90 10 10)"/>
            </svg>
            <span>{measured === null && tokens > 0 ? '≈' : ''}{short(tokens)} <span>/ {short(model.context)}</span></span>
            <span className="token-word">tokens</span>
          </button>
          {popup === 'context' && <div className="popup context">
            <h3>Janela de contexto</h3>
            <strong>{number(tokens)} de {number(model.context)} tokens</strong>
            <progress max={model.context} value={tokens}/>
            <p>{history.length - omitted} de {history.length} interações completas na previsão. {s.compact ? 'Compactação ativa.' : s.rolling ? 'Rolagem infinita ativa.' : 'Perguntar antes de reduzir.'}</p>
            {!!preview.webNotes && <p>Pesquisas reutilizadas de {preview.webNotes} respostas.</p>}
            <p>{measured !== null ? 'Entrada e saída da última resposta, conforme o provedor. Não soma chamadas anteriores.' :
              'Estimativa local para o histórico, o prompt e o rascunho. O tamanho de PDFs e imagens pode variar.'}</p>
            <button className="context-link" disabled={!!live} onClick={() => manageContext()}>Gerenciar contexto<ArrowUpRight size={15}/></button>
          </div>}
        </div>
        <button className={'system-btn' + (s.system ? ' on' : '')} disabled={!!live} title="Prompt do sistema" aria-label="Prompt do sistema" onClick={() => open('system')}>
          <TextQuote size={18}/><span>Prompt do sistema</span>
        </button>
        <IconButton label="Nova conversa" className="mobile fresh" disabled={blocked} onClick={newChat}><SquarePen/></IconButton>
      </header>
      {chat.temporary && <div className="temporary"><MessageCircleDashed size={15}/> Temporária · sem histórico</div>}
      <div className={'stage ' + (blank ? 'welcome' : 'talking')}>
        {blank ? <div className="intro"><Wave light={light}/><h1>Como posso ajudar?</h1></div> :
          <div className="log" key={page} ref={log} onScroll={e => {
            const v = e.currentTarget
            follow.current = v.scrollHeight - v.clientHeight - v.scrollTop < 90
          }}>
            <div className="limit">
              <Suspense fallback={<p>Carregando conversa…</p>}>
                {history.length > pageSize && !live && <div className="paging">
                  <button disabled={(page+1)*pageSize >= history.length} onClick={() => { follow.current = true; setPage(page+1) }}>Anteriores</button>
                  <small>{Math.max(1, history.length - (page+1)*pageSize + 1)}–{history.length-page*pageSize} de {history.length}</small>
                  <button disabled={!page} onClick={() => { follow.current = false; setPage(page-1) }}>Recentes</button>
                </div>}
                {visibleTurns(history, page).map((turn, i) =>
                  <Exchange turn={turn} key={chat.id + '-' + (Math.max(0,history.length-(page+1)*pageSize)+i)}
                    pin={live ? undefined : pin} retry={!live && turn === history.at(-1) ? () => void send(true) : undefined}/>)}
                {live && <Exchange turn={live.turn} start={live.start}/>}
              </Suspense>
            </div>
          </div>}
        <div className="limit compose-area">
          {!live && (needsChoice || preview.tooLarge || omitted > 0) &&
            <button className="limit-hint" onClick={() => manageContext(needsChoice ? 'O próximo envio pode ultrapassar a margem de entrada.' : '')}>
              {needsChoice || preview.tooLarge ? 'Limite de contexto · Ver opções' :
                (s.compact ? 'Compactação' : 'Rolagem infinita') + ' · ' + (history.length - omitted) + ' de ' + history.length + ' interações completas'}
              <ChevronDown size={13}/>
            </button>}
          {error && <div role="alert" className="alert">{error}<IconButton label="Fechar aviso" onClick={() => setError('')}><X size={16}/></IconButton></div>}
          <div className="composer">
            <Files files={files} remove={i => setFiles(files.filter((_, idx) => i !== idx))}/>
            <input ref={upload} type="file" accept={acceptFiles} multiple hidden onChange={e => {
              void attach(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ''
            }}/>
            <IconButton label="Anexar imagens e arquivos" disabled={blocked} onClick={() => upload.current?.click()}><Paperclip size={18}/></IconButton>
            <div data-popup className="anchor tool-anchor">
              <IconButton className={activeTools || popup === 'tools' ? 'on' : ''} label="Ferramentas"
                aria-expanded={popup === 'tools'} aria-controls={popup === 'tools' ? 'tools' : undefined}
                disabled={!!live} onClick={() => toggle('tools')}><SlidersHorizontal size={18}/></IconButton>
              {popup === 'tools' && <ToolsPanel value={s} apply={v => configure(v, true)} more={() => open('settings')}/>}
            </div>
            <textarea ref={textarea} rows={1} value={draft} aria-label="Mensagem" readOnly={!!live}
              placeholder={reading ? 'Lendo arquivos…' : 'Mensagem…'}
              onChange={e => setDraft(e.target.value)}
              onPaste={e => { if (e.clipboardData.files.length) { e.preventDefault(); void attach([...e.clipboardData.files]) } }}
              onKeyDown={e => {
                if (!e.nativeEvent.isComposing && e.key === 'Enter' && !e.shiftKey && (enter || e.ctrlKey || e.metaKey)) {
                  e.preventDefault(); void send()
                }
              }}/>
            {live ? <IconButton label="Parar resposta" className="send" onClick={() => controller.current?.abort()}><Square size={16} fill="currentColor"/></IconButton> :
              <IconButton className="send" label="Enviar mensagem" disabled={reading} onClick={() => void send()}><ArrowUp/></IconButton>}
          </div>
        </div>
      </div>
      {!access[s.provider] && <footer>
        <button disabled={!!live} onClick={() => open('keys')}><KeyRound size={15}/>Configurar chave de API<ArrowUpRight size={14}/></button>
      </footer>}
    </main>
    {notice && <div className="toast" role="status">{notice}</div>}
    {drag && <div className="drag" onDragLeave={() => setDrag(false)}>Solte os arquivos aqui</div>}
    {panel === 'limit' && <ContextPanel chat={chat} reason={reason} tokens={preview.tokens + estimate(draft)}
      budget={preview.budget} apply={value => { configure(value); setError('') }} onExport={() => open('export')} close={close}/>}
    {panel === 'export' && <ExportPanel chat={chat} close={close}/>}
    {panel === 'keys' && <KeyPanel selected={s.provider} state={access} update={a => { setAccess(a); setError('') }} close={close}/>}
    {panel === 'system' && <SystemPanel settings={s} apply={configure} close={close}/>}
    {panel === 'settings' && <SettingsPanel value={s} defaults={defaults} save={saveDefaults} openKeys={() => open('keys')}
      enter={enter} setEnter={v => { setEnter(v); remember('enter', String(v)) }} apply={configure} close={close}/>}
    {panel === 'history' && <HistoryPanel list={list} select={switchChat} remove={remove} close={close}/>}
    <span className="sr" role="status">{live ? 'Gerando resposta' : chat.turns.length ? 'Resposta concluída' : ''}</span>
  </div>
}

createRoot(document.getElementById('root')!).render(<App/>)
