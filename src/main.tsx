import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { prepare } from './context.ts'
import { createRoot } from 'react-dom/client'
import {
  ArrowUp, ArrowUpRight, Brain, Check, ChevronDown, CodeXml, Download, FileText, Globe,
  History, ImagePlus, KeyRound, Lightbulb, Menu, MessageCircleDashed, Moon,
  PanelLeft, Paperclip, Plus, Settings2, SlidersHorizontal, Square, SquarePen, Sun, TextQuote, X,
} from 'lucide-react'
import { effortLabels, getModel, providers, withModel } from '../shared/models.ts'
import type { Message, Settings, Attachment } from '../shared/types.ts'
import {
  acceptFiles, applyEvent, conversation, download, estimate, visibleTurns, pageSize, historyDB,
  keys, newAnswer, number, pages, readDefaults, readFile, reply, short, title,
  type Conversation, type Keys, type Turn,
} from './chat.ts'
import { Files, IconButton, Logo } from './common.tsx'
import { HistoryPanel, KeyPanel, ModelList, SettingsPanel, SystemPanel } from './Panels.tsx'
import { Wave } from './Wave.tsx'
import '@fontsource-variable/inter'
import './style.css'

const Exchange = lazy(() => import('./Transcript.tsx'))
type Panel = 'keys' | 'system' | 'settings' | 'history'
type Popup = 'models' | 'effort' | 'context'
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
  const [access, setAccess] = useState<Keys>({ openai: false, anthropic: false, gemini: false })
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
  const preview = useMemo(() => {
    const { tokens, omitted } = prepare(history, s, {role: 'user', text: '', files})
    return { tokens, omitted }
  }, [history, s, files])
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
  function configure(value: Settings) {
    save({ ...chat, settings: value, usageValid: false })
    setPopup(undefined)
  }
  const pin = useCallback((turn: Turn) => {
    save({ ...chat, usageValid: false, turns: chat.turns.map(t => t === turn ? { ...t, pinned: !t.pinned } : t) })
  }, [chat])
  function open(value: Panel) {
    setPopup(undefined); setSide(false); setPanel(value)
  }
  function toggle(value: Popup) { setPopup(p => p === value ? undefined : value) }
  function close() { setPanel(undefined) }
  function switchChat(value: Conversation) {
    if (live || reading) return
    if ((draft || files.length || (chat.temporary && chat.turns.length)) &&
      !window.confirm('Descartar o rascunho ou a conversa temporária e continuar?')) return
    setPage(0); setChat(value); setDraft(''); setFiles([]); setError(''); setSide(false); close()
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
    if (!access[s.provider]) { open('keys'); return }
    const turns = retry ? chat.turns.slice(0, -1) : chat.turns
    const plan = prepare(turns, s, prompt)
    if (plan.tooLarge) {
      setError('O pedido e os itens obrigatórios excedem a estimativa de espaço. Reduza os anexos, desafixe mensagens ou abra outro chat.')
      return
    }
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
      for await (const event of reply({ ...s, system: plan.system, messages: [...plan.messages, prompt] }, abort.signal)) {
        answer = applyEvent(answer, event, Date.now() - start)
        if (!frame) frame = requestAnimationFrame(() => { frame = 0; show() })
      }
      const pinned = retry && chat.turns.at(-1)?.pinned
      if (plan.omitted) answer = { ...answer, warnings: [...answer.warnings, 'Contexto parcial · ' + plan.omitted + ' interações ficaram só no histórico.'] }
      save({ ...chat, updated: Date.now(), turns: [...turns, { prompt, answer, pinned }], usageValid: true })
    } catch (e) {
      if (!retry) { setDraft(prompt.text); setFiles(prompt.files ?? []) }
      const msg = e instanceof TypeError ? 'Conexão interrompida. Verifique sua rede.' : (e as Error).message
      if (abort.signal.aborted) setNotice('Resposta cancelada.')
      else {
        setError(msg)
        if (/chave/i.test(msg)) {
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
      if (e.key === 'Escape') { setPopup(undefined); setSide(false) }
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
  }, [panel, live !== undefined])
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
  const opening = (text: string, image = false) => {
    if (image) configure({ ...s, image: true })
    setDraft(v => v || text); textarea.current?.focus()
  }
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
      {!!chat.turns.length && <IconButton label="Exportar conversa em Markdown" onClick={() => download(chat)}><Download/><span>Exportar</span></IconButton>}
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
        <div className="brand"><img src={pages ? './lume.svg' : '/lume.svg'} alt=""/>Lume</div>
        <div data-popup className="anchor choose">
          <button className="model" disabled={!!live} onClick={() => toggle('models')} aria-expanded={popup === 'models'}>
            <Logo provider={s.provider}/><span>{model.label}</span><ChevronDown size={16}/>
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
            <p>{history.length - omitted} de {history.length} interações no contexto previsto. Fixe as decisões importantes no chat.</p>
            <p>{measured !== null ? 'Entrada e saída da última resposta, conforme o provedor. Não soma chamadas anteriores.' :
              'Estimativa local para o histórico, o prompt e o rascunho. O tamanho de PDFs e imagens pode variar.'}</p>
          </div>}
        </div>
        <button className={'system-btn' + (s.system ? ' on' : '')} disabled={!!live} title="Prompt do sistema" aria-label="Prompt do sistema" onClick={() => open('system')}>
          <TextQuote size={18}/><span>Prompt do sistema</span>
        </button>
        <IconButton label="Ajustes do modelo" className="adjust" disabled={!!live} onClick={() => open('settings')}><SlidersHorizontal/></IconButton>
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
          {omitted > 0 && !live && <small>Contexto previsto · {omitted} interações só no histórico</small>}
          {error && <div role="alert" className="alert">{error}<IconButton label="Fechar aviso" onClick={() => setError('')}><X size={16}/></IconButton></div>}
          <div className="composer">
            <Files files={files} remove={i => setFiles(files.filter((_, idx) => i !== idx))}/>
            <textarea ref={textarea} rows={1} value={draft} aria-label="Mensagem" readOnly={!!live}
              placeholder={reading ? 'Lendo arquivos…' : s.image ? 'Descreva a imagem que deseja criar…' : 'Digite sua mensagem...'}
              onChange={e => setDraft(e.target.value)}
              onPaste={e => { if (e.clipboardData.files.length) { e.preventDefault(); void attach([...e.clipboardData.files]) } }}
              onKeyDown={e => {
                if (!e.nativeEvent.isComposing && e.key === 'Enter' && !e.shiftKey && (enter || e.ctrlKey || e.metaKey)) {
                  e.preventDefault(); void send()
                }
              }}/>
            <div className="tools">
              <input ref={upload} type="file" accept={acceptFiles} multiple hidden onChange={e => {
                void attach(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ''
              }}/>
              <IconButton className="attach" label="Anexar imagens e arquivos" disabled={blocked} onClick={() => upload.current?.click()}><Paperclip/></IconButton>
              <div className="separator"/>
              <div data-popup className="anchor effort">
                <button className="tool" disabled={!!live} title="Nível de raciocínio" aria-label="Raciocínio" aria-expanded={popup === 'effort'}
                  aria-pressed={!['auto', 'none'].includes(s.effort)} onClick={() => toggle('effort')}>
                  <Brain/><span>{s.effort === 'auto' ? 'Raciocínio' : effortLabels[s.effort]}</span><ChevronDown size={14}/>
                </button>
                {popup === 'effort' && <div className="popup levels">
                  <h3>Raciocínio</h3>
                  {model.efforts.map(level => <button key={level} aria-pressed={level === s.effort}
                    onClick={() => configure(withModel(model, { ...s, effort: level }))}>
                    {effortLabels[level]}{s.effort === level && <Check size={16}/>}</button>)}
                </div>}
              </div>
              {model.web && <button className="tool" disabled={!!live} title="Pesquisar na web" aria-label="Pesquisar na web"
                aria-pressed={s.web} onClick={() => configure({ ...s, web: !s.web })}><Globe/><span>Buscar</span></button>}
              {model.code && <button className="tool" disabled={!!live} title="Permitir execução de código pelo provedor"
                aria-label="Executar código" aria-pressed={s.code} onClick={() => configure({ ...s, code: !s.code })}><CodeXml/><span>Código</span></button>}
              {model.image && (s.image || !blank) && <button className="tool" disabled={!!live} title="Gerar imagem"
                aria-label="Gerar imagem" aria-pressed={s.image} onClick={() => configure({ ...s, image: !s.image })}><ImagePlus/><span>Imagem</span></button>}
              <div className="space"/>
              {live ? <IconButton label="Parar resposta" className="send" onClick={() => controller.current?.abort()}><Square size={16} fill="currentColor"/></IconButton> :
                <IconButton className="send" label="Enviar mensagem" disabled={reading} onClick={() => void send()}><ArrowUp/></IconButton>}
            </div>
          </div>
          {blank && <div className="suggestions">
            {model.image && <button onClick={() => {
              if (s.image) configure({ ...s, image: false })
              else opening('', true)
            }} aria-pressed={s.image}><ImagePlus className="purple"/>Criar imagem</button>}
            <button disabled={blocked} onClick={() => upload.current?.click()}><FileText className="blue"/>Analisar arquivo</button>
            <button onClick={() => opening('Escreva um código para ')}><CodeXml className="green"/>Escrever código</button>
            <button onClick={() => opening('Me dê ideias para ')}><Lightbulb className="yellow"/>Gerar ideias</button>
          </div>}
        </div>
      </div>
      <footer>
        {!access[s.provider] ?
          <button disabled={!!live} onClick={() => open('keys')}><KeyRound size={15}/>Configurar chave de API<ArrowUpRight size={14}/></button>
          : <span>{providers[s.provider]} · Chave configurada</span>}
      </footer>
    </main>
    {notice && <div className="toast" role="status">{notice}</div>}
    {drag && <div className="drag" onDragLeave={() => setDrag(false)}>Solte os arquivos aqui</div>}
    {panel === 'keys' && <KeyPanel selected={s.provider} state={access} update={a => { setAccess(a); setError('') }} close={close}/>}
    {panel === 'system' && <SystemPanel settings={s} apply={configure} close={close}/>}
    {panel === 'settings' && <SettingsPanel value={s} defaults={defaults} save={saveDefaults} openKeys={() => open('keys')}
      enter={enter} setEnter={v => { setEnter(v); remember('enter', String(v)) }} apply={configure} close={close}/>}
    {panel === 'history' && <HistoryPanel list={list} select={switchChat} remove={remove} close={close}/>}
    <span className="sr" role="status">{live ? 'Gerando resposta' : chat.turns.length ? 'Resposta concluída' : ''}</span>
  </div>
}

createRoot(document.getElementById('root')!).render(<App/>)
