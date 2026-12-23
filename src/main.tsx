import {preserveOutside} from './pixels.ts'
import { lazy, useDeferredValue, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { prepare, previewContext } from './context.ts'
import { createRoot } from 'react-dom/client'
import {
  FlaskConical, Blocks, Palette, ArrowDown, ListTree, Cloud, ImagePlus, Server, ArrowUp, ArrowUpRight, ChevronDown, Download, GitBranch, Search, KeyRound, Menu, MessageCircleDashed, Moon, FilePenLine, Star,
  PanelLeft, Paperclip, Plus, Settings2, SlidersHorizontal, Square, SquarePen, Sun, TextQuote, X,
} from 'lucide-react'
import { getModel, engines as providers, withModel } from '../shared/models.ts'
import type { Message, Settings, Attachment } from '../shared/types.ts'
import {
  acceptFiles, applyEvent, conversation, estimate, visibleTurns, pageSize, storedSettings,
  keys, modelTitle, newAnswer, textMeter, number, sessionUsage, readDefaults, readFile, reply, short, title,
  type Conversation, type HistoryEntry, type Keys, type Turn,
} from './chat.ts'
import { Dialog, Files, IconButton } from './common.tsx'
import { ContextPanel, ExportPanel, KeyPanel, ModelList, SettingsPanel, SystemPanel, ToolsPanel } from './Panels.tsx'
import { Prompts } from './Prompts.tsx'
import { Picture, SelectionQuote } from './Details.tsx'
import { joinDraft, quoteText } from './drafts.ts'
import { Outline } from './Outline.tsx'
import { Library, Tree } from './Library.tsx'
import { Reference, Revision } from './Revision.tsx'
import { editAnswer, fork, type Folder, type Location } from './versions.ts'
import type { Action } from './Transcript.tsx'
import { Updates } from './Updates.tsx'
import google from '@lobehub/icons-static-svg/icons/google-color.svg'
import { webEnabled } from './googleWeb.ts'
import { AccountPanel } from './Account.tsx'
import { sync, type Account } from './sync.ts'
import { unlock } from './vault.ts'
import { Wave } from './Wave.tsx'
import '@fontsource-variable/inter'
import { WorkspaceConflict, empty, openWorkspace, pointTo, summarize, type Recent, type Snapshot, type Workspace } from './workspace.ts'
import {loadConnections,profiles} from './connections.ts'
import {Studio} from './Studio.tsx'
import {MaskEditor} from './MaskEditor.tsx'
import './style.css'
import './resume.css'
import './studio.css'
import './layout.css'
import './workshop.css'
import './controls.css'
import {ask,bindHints} from './interface.ts'
import {appearance,themeStyle,Personal} from './Personal.tsx'
const Lab=lazy(()=>import('./Lab.tsx'))
const References=lazy(()=>import('./References.tsx'))
const Workshop=lazy(()=>import('./Workshop.tsx'))

const Exchange = lazy(() => import('./Transcript.tsx'))
const nativeApp = location.origin === 'https://lume.invalid'
type Panel = 'lab' | 'references' | 'workshop' | 'personal' | 'download' | 'prompts' | 'picture' | 'outline' | 'studio'|'image'|'mask'|'account' | 'revision' | 'tree' | 'limit' | 'export' | 'keys' | 'system' | 'settings' | 'history'
type Popup = 'tools' | 'models' | 'context'
type Live = { turn: Turn, start: number, tokens: number, omitted: number }

function preference(key: string) {
  try { return localStorage.getItem('lume.' + key) }
  catch { return null }
}
function resizeEditor(box: HTMLTextAreaElement) {
  const top = box.scrollTop
  const bottom = top + box.clientHeight >= box.scrollHeight - 2
  box.style.height = '0px'
  box.style.height = box.scrollHeight + 'px'
  box.scrollTop = bottom ? box.scrollHeight : top
}
const narrow = matchMedia('(max-width: 539px)')
type Initial = { account?:Account, state: Snapshot, db?: Workspace, recent: Recent[], defaults: Settings }

function App({ initial }: { initial: Initial }) {
  useEffect(bindHints,[])
  const suffix=initial.db?.suffix??''
  const [look,previewLook]=useState(()=>appearance(preference('appearance.1'+suffix)))
  const [light, setLight] = useState(() => preference('theme'+suffix) === 'light')
  const [enter, setEnter] = useState(() => preference('enter'+suffix) !== 'false')
  const [defaults, setDefaults] = useState(initial.defaults)
  const [chat, setChat] = useState(initial.state.chat)
  const db = initial.db
  const account = initial.account
  const folderKey = 'folders.1' + (db?.suffix ?? '')
  const [syncState,setSyncState] = useState('Aguardando sincronização.')
  const [syncing,setSyncing] = useState(false)
  const running = useRef(false)
  const queued = useRef(false)
  const [syncTick,tick] = useState(0)
  const [recent, setRecent] = useState(initial.recent)
  const [onlyStars, setOnlyStars] = useState(false)
  const [moving, setMoving] = useState(false)
  const [failed, setFailed] = useState(!db)
  const [conflict, setConflict] = useState(false)
  const [writing, setWriting] = useState(false)
  // Merely reopening a pending request must not supersede a tab still streaming it.
  const last = useRef({...initial.state,pending:false})
  const pendingWrite = useRef<Promise<boolean> | undefined>(undefined)
  const tempDrafts = useRef(new Map<string, Snapshot>())
  const revision = useRef(0)
  const [list, setList] = useState<HistoryEntry[]>([])
  const [temporary, setTemporary] = useState<Conversation[]>([])
  const [reference, compare] = useState<Conversation>()
  const [target, setTarget] = useState<Location>()
  const [jump, setJump] = useState<Location>()
  const [folders, setFolders] = useState<Folder[]>(() => {
    try {
      const value = JSON.parse(preference(folderKey) ?? '[]')
      if (Array.isArray(value) && value.every(f => typeof f?.name === 'string' && typeof f.id === 'string')) return value
    } catch { /* The browser may block saved preferences. */ }
    return []
  })
  const [access, setAccess] = useState<Keys>({ openai: false, anthropic: false, gemini: false, groq: false, openrouter: false, deepseek: false })
  const [partial, setPartial] = useState(initial.state.partial)
  const [draft, setDraft] = useState(initial.state.text)
  const [files, setFiles] = useState<Attachment[]>(initial.state.files)
  const [maskIndex,chooseMask]=useState(0)
  const [reading, setReading] = useState(false)
  const [drag, setDrag] = useState(false)
  const [mobile, setMobile] = useState(narrow.matches)
  const [pinnedSide, pinSide] = useState(() => preference('sidebar.1'+suffix) !== 'false')
  const [drawer, setDrawer] = useState(false)
  const side = mobile ? drawer : pinnedSide
  useEffect(() => {
    if (!drawer) return
    document.querySelector<HTMLButtonElement>('.rail-toggle')?.focus()
    return () => { document.querySelector<HTMLButtonElement>('.menu-btn')?.focus() }
  }, [drawer])
  function toggleSide() {
    if (mobile) setDrawer(!drawer)
    else { remember('sidebar.1',String(!pinnedSide)); pinSide(!pinnedSide) }
  }
  useEffect(() => {
    const resize = () => { setMobile(narrow.matches); setDrawer(false) }
    narrow.addEventListener('change',resize)
    return () => narrow.removeEventListener('change',resize)
  },[])
  const [popup, setPopup] = useState<Popup>()
  const [panel, setPanel] = useState<Panel>()
  const [picture, setPicture] = useState<Attachment>()
  const previewImage = useCallback((file:Attachment)=>{
    setPicture(file)
    open('picture')
  },[])
  const [live, setLive] = useState<Live>()
  const [responseStatus, announce] = useState('')
  const [page, setPage] = useState(0)
  const [error, setError] = useState('')
  const [rejected, setRejected] = useState<{ chat: string, model: string, ceiling: number }>()
  const [reason, setReason] = useState('')
  const [notice, setNotice] = useState(initial.state.pending ? 'Envio interrompido. Pergunta recuperada sem reenviar.' : '')
  const textarea = useRef<HTMLTextAreaElement>(null)
  const upload = useRef<HTMLInputElement>(null)
  const log = useRef<HTMLDivElement>(null)
  function focusEnd() {
    requestAnimationFrame(()=>{
      const box = textarea.current
      if (!box || document.querySelector('dialog[open]')) return
      box.focus()
      box.setSelectionRange(box.value.length,box.value.length)
      box.scrollTop = box.scrollHeight
    })
  }
  const quote = useCallback((text:string)=>{
    setDraft(old=>joinDraft(old,quoteText(text)))
    focusEnd()
  },[])
  const [away, setAway] = useState(false)
  const follow = useRef(true)
  function toEnd() {
    follow.current = true
    setAway(false)
    setJump(undefined)
    setPage(0)
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }
  const controller = useRef<AbortController | null>(null)
  const s = chat.settings
  const model = getModel(s.model)
  const ready=s.provider==='studio'?!model.unavailable:access[s.provider]
  const blank = !chat.turns.length && !live
  const usage = chat.usageValid && chat.turns.at(-1)?.answer.usage
  const history = chat.turns
  const totals=useMemo(()=>popup==='context'?sessionUsage(history):null,[popup,history])
  const visible = visibleTurns(history, page)
  if (live) visible.push(live.turn)
  const ceiling = rejected?.chat === chat.id && rejected.model === s.model ? rejected.ceiling : undefined
  const previewText = useDeferredValue(live ? '' : draft)
  const preview = useMemo(() => previewContext(history, s, { role: 'user', text: previewText, files }, ceiling),
    [history, s, files, ceiling, previewText])
  const needsChoice = preview.needsChoice
  const measured = usage && !draft && !files.length && !live ? usage.input + usage.output : null
  const tokens = measured ?? (live ? live.tokens + estimate(live.turn.answer.text, live.turn.answer.files)
    : preview.tokens)
  const omitted = live?.omitted ?? preview.omitted
  const fraction = Math.min(tokens / model.context, 1)

  useEffect(()=>{
    const changed=()=>{if(account) tick(n=>n+1)}
    window.addEventListener('lume-profile',changed)
    return ()=>window.removeEventListener('lume-profile',changed)
  },[account])
  function remember(key: string, value: string) {
    try {
      localStorage.setItem('lume.'+key+(key===folderKey?'':suffix),value)
      if(account) tick(n=>n+1)
      return true
    }
    catch { setNotice('Não foi possível salvar a preferência neste navegador.'); return false }
  }
  function saveDefaults(value: Settings) {
    if (!remember('defaults.1', JSON.stringify(storedSettings(value)))) return false
    setDefaults(value)
    if (!chat.turns.length && !draft && !files.length && !chat.temporary && !live && !s.system && !s.vcs) {
      setChat({ ...chat,settings:withModel(getModel(value.model),s) })
    }
    setNotice(getModel(value.model).label + ' definido para novas conversas.')
    return true
  }
  // A live prompt remains recoverable until its answer commits in the same transaction.
  const sending = live?.turn.prompt
  useLayoutEffect(() => {
    if (db) try { pointTo(chat,db.suffix) } catch { setNotice('Não foi possível lembrar a conversa ativa.') }
  },[chat.id])
  useLayoutEffect(() => {
    const previous = last.current
    const current = { chat, text:sending ? joinDraft(sending.text,draft) : draft, files:sending?.files ?? files, partial, pending:!!sending }
    last.current = current
    if (chat.temporary) {
      tempDrafts.current.set(chat.id,current)
      return
    }
    if (!db || (previous.chat === chat && previous.text === current.text &&
        previous.files === current.files && previous.pending === current.pending && previous.partial === partial)) return
    const row = summarize(current)
    const id = ++revision.current
    const related = previous.chat.id === chat.id ? previous : undefined
    setRecent(old => {
      const first = old[0]
      if (row && first?.id === row.id && first.draft === row.draft && first.pending === row.pending &&
          first.label === row.label && first.updated === row.updated) return old
      const others = old.filter(c => c.id !== chat.id)
      return row ? [row, ...others] : others
    })
    setWriting(true)
    const transaction = db.save(current,failed ? undefined : related).then(() => {
      if (chat.turns.length && chat !== previous.chat && account) tick(n=>n+1)
      if (revision.current === id) { setWriting(false); setFailed(false); setConflict(false) }
      return true
    }).catch(error => {
      if (revision.current === id) {
        setFailed(true); setWriting(false); setConflict(error instanceof WorkspaceConflict)
      }
      return false
    })
    pendingWrite.current = transaction
    void transaction.then(()=>{
      if (pendingWrite.current === transaction) pendingWrite.current = undefined
    })
  },[db,chat,draft,files,sending,partial])
  function save(value: Conversation) {
    setChat(value)
    if (value.temporary && value.turns.length) setTemporary(old => [value, ...old.filter(c => c.id !== value.id)])
  }
  function organize(value: HistoryEntry) {
    const patch = {name:value.name,folder:value.folder}
    setList(old => old.map(c => c.id === value.id ? value : c))
    if (value.id === chat.id) setChat({...chat,...patch})
    else if (db) {
      void db.organize(value).then(() => {
        compare(current => current?.id === value.id ? {...current,...patch} : current)
        if (account) tick(n=>n+1)
        setRecent(old => old.map(c => c.id === value.id ? {...c,label:title(value)} : c))
      }).catch(error => {
        setError(error instanceof WorkspaceConflict ? 'Outra aba alterou a conversa. Reabra o histórico antes de organizar.' :
          'Não foi possível organizar a conversa.')
        close()
      })
    }
  }
  function configure(value: Settings, keepOpen = false) {
    if(s.vcs?.locked && panel!=='workshop' && (s.effort!==value.effort || s.model!==value.model)) {
      setNotice('Raciocínio travado. Edite ou desative o VCS para alterar o modelo.')
      return
    }
    save({ ...chat, settings: value, usageValid: false })
    if (!keepOpen) setPopup(undefined)
  }
  const pin = useCallback((turn: Turn) => {
    save({ ...chat, usageValid: false, turns: chat.turns.map(t => t === turn ? { ...t, pinned: !t.pinned } : t) })
  }, [chat])
  function open(value: Panel) {
    setPopup(undefined); setDrawer(false); setPanel(value)
  }
  async function selectEngine(value:Settings) {
    const m=getModel(value.model)
    if((m.provider!==s.provider || (m.provider==='studio' && m.id!==s.model)) && (chat.turns.length || files.length || s.system)) {
      const destination=m.provider==='studio'?profiles().find(p=>p.id===m.id)?.base:providers[m.provider]
      const scope=m.picture?'o pedido, as referências atuais e as instruções':'o histórico, as instruções e os anexos'
      if(!await ask('Ao enviar, '+scope+' irão para '+destination+'. Continuar?')) return
    }
    close()
    configure(value)
    setError('')
  }
  const reuse=useCallback((file:Attachment)=>{
    setFiles(old=>[...old,file])
    open('image')
  },[])
  function manageContext(message = '') {
    setReason(message)
    open('limit')
  }
  function toggle(value: Popup) { setPopup(p => p === value ? undefined : value) }
  function close() { setPanel(undefined); setOnlyStars(false); setList([]) }
  function switchChat(state: Snapshot, location?: Location, swapping = false) {
    const value = state.chat
    const changing = value.id !== chat.id || conflict
    if (changing) {
      if (!chat.temporary && !summarize(last.current)) {
        void db?.discardEmpty(chat.id).catch(() => setFailed(true))
      }
      if (!value.temporary) { setTemporary([]); tempDrafts.current.clear() }
      revision.current++
      setWriting(false); setFailed(!db); setConflict(false)
      last.current = {...state,pending:false}
      setDraft(state.text); setFiles(state.files); setPartial(state.partial); setChat(value)
      compare(swapping && chat.temporary === value.temporary ? chat : undefined)
      if (state.pending) setNotice('Envio interrompido. Pergunta recuperada sem reenviar.')
    }
    announce('')
    setPopup(undefined); setError(''); setDrawer(false); close()
    setJump(location ? {index: location.index, side: location.side} : undefined)
    setPage(location ? Math.floor((value.turns.length - 1 - location.index) / pageSize) : 0)
    follow.current = !location
    if (!location) requestAnimationFrame(() => textarea.current?.focus())
    return true
  }
  async function visit(value: HistoryEntry | Conversation | Recent, location?: Location, swapping = false, fresh = false) {
    if (live || reading || moving) return
    if (value.id === chat.id && !conflict) {
      switchChat(last.current,location)
      if (!location) toEnd()
      return
    }
    // Wait for a pending save before releasing the only editable copy of this draft.
    const pending = pendingWrite.current
    if (pending) {
      setMoving(true)
      const saved = await pending
      setMoving(false)
      if (!saved || pendingWrite.current) {
        close()
        setDrawer(false)
        setError('Aguarde a gravação ou preserve o rascunho antes de trocar de conversa.')
        return
      }
    }
    const direct = 'settings' in value && (fresh || value.temporary)
    const leavingTemp = chat.temporary && !('temporary' in value && value.temporary)
    if (leavingTemp && (temporary.length || draft || files.length || partial) &&
        !await ask('Esta conversa temporária e seu rascunho serão perdidos.','Descartar e sair','Sair da conversa?')) return
    if (failed && !chat.temporary && (draft || files.length || partial || chat.turns.length) &&
        !await ask('A gravação falhou. Sair pode perder alterações. Continuar?')) return
    if (direct) {
      switchChat(tempDrafts.current.get(value.id) ?? empty(value),location,swapping)
      return
    }
    setMoving(true)
    try {
      const state = await db?.read(value.id)
      if (state) switchChat(state,location,swapping)
      else { close(); setError('Conversa indisponível. Atualize o histórico.') }
    } catch { close(); setError('Não foi possível abrir esta conversa.') }
    finally { setMoving(false) }
  }
  async function showReference(value: HistoryEntry) {
    if (value.id === chat.id || moving) return
    setMoving(true)
    try {
      const full = value.temporary ? temporary.find(c => c.id === value.id) : (await db?.read(value.id))?.chat
      if (!full) throw new Error('Conversa indisponível.')
      compare(full)
    } catch { setError('Não foi possível abrir a comparação.') }
    finally { close(); setDrawer(false); setMoving(false) }
  }
  async function canBranch() {
    if (pendingWrite.current) {
      setNotice('Aguarde o salvamento antes de criar uma versão.')
      return false
    }
    return !failed || chat.temporary || ask('O original pode ter alterações sem salvar. Criar outra versão mesmo assim?')
  }
  async function activate(version: Conversation) {
    if (!await canBranch()) return
    setJump(undefined); setPage(0); close(); follow.current = true
    setError(''); setDrawer(false); setPopup(undefined)
    compare(undefined)
    setPartial(undefined)
    save(version)
    setNotice('Nova versão criada. Veja a original em Ramificações.')
    requestAnimationFrame(() => textarea.current?.focus())
  }
  async function resend(index: number, prompt: Message, fresh = false, retry = false) {
    if (!await canBranch()) return
    const version = fork(chat,index,retry ? 'Nova resposta' : 'Pergunta editada',fresh ? 0 : index)
    if (!retry) version.name = 'Edição · ' + (prompt.text.trim().slice(0,60) || 'Anexo')
    close(); compare(undefined); setJump(undefined); setPage(0)
    setPartial(undefined); setDraft(prompt.text); setFiles(prompt.files ?? []); setError('')
    follow.current = true
    setChat(version)
    void send({ version, prompt })
  }
  function action(turn: Turn, kind: Action) {
    const index = chat.turns.indexOf(turn)
    if (live || reading || index < 0) return
    if (kind === 'favoritePrompt' || kind === 'favoriteAnswer') {
      const turns = chat.turns.slice()
      turns[index] = { ...turn, [kind]: !turn[kind] }
      save({ ...chat, turns })
    } else if (kind === 'fork') activate(fork(chat,index,'Ramo'))
    else if (kind === 'retry') resend(index,turn.prompt,false,true)
    else {
      setTarget({ index, side: kind === 'editPrompt' ? 'prompt' : 'answer' })
      open('revision')
    }
  }
  // Keep the transcript memoized while typing without closing over a stale draft.
  const latestAction = useRef(action)
  useLayoutEffect(() => { latestAction.current = action })
  const act = useCallback((turn: Turn, kind: Action) => latestAction.current(turn,kind), [])
  function toggleTemporary() {
    void visit(conversation(defaults, !chat.temporary),undefined,false,true)
  }
  async function remove(c: HistoryEntry) {
    if (!db || moving) return
    setMoving(true)
    try {
      await db.remove(c.id)
      if (account) tick(n=>n+1)
      setList(old => old.filter(v => v.id !== c.id))
      setRecent(old => old.filter(v => v.id !== c.id))
      if (c.id === reference?.id) compare(undefined)
      if (c.id === chat.id) switchChat(empty(conversation(defaults)))
    } catch (error) {
      setError(error instanceof WorkspaceConflict ? 'Outra aba mudou esta conversa. Reabra o histórico antes de excluir.' :
        'Não foi possível excluir a conversa.')
      close()
    }
    finally { setMoving(false) }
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

  async function send(change?: { version: Conversation, prompt: Message },references?:Attachment[]) {
    if (controller.current || reading) return
    const base = change?.version ?? chat
    const prompt: Message = change?.prompt ?? { role: 'user', text: draft, files:references?.length?[...files,...references]:files }
    if (!prompt.text.trim() && !prompt.files?.length) { textarea.current?.focus(); return }
    if(!change && references===undefined && s.vcs?.retrieve && !s.vcs.automatic && prompt.text.trim() && !model.picture) {
      open('references')
      return
    }
    const turns = base.turns
    let plan = prepare(turns, s, prompt, ceiling)
    if (plan.needsChoice || plan.tooLarge) {
      manageContext(plan.needsChoice
        ? 'O próximo envio excede a margem de entrada. Escolha como continuar e envie de novo. Seu rascunho foi mantido.'
        : 'O pedido e os itens obrigatórios não cabem. Reduza o texto ou os anexos, ou desafixe mensagens antes de enviar.')
      return
    }
    if(prompt.files?.some(f=>f.mask) && !model.picture) {open('image'); return}
    if (!ready) { open(s.provider==='studio'?'studio':'keys'); return }
    setJump(undefined); setPage(0)
    const abort = new AbortController()
    controller.current = abort
    follow.current = true
    const start = performance.now()
    const meter = textMeter()
    let answer = newAnswer(s.model)
    const show = () => setLive({ start, turn: { prompt, answer }, tokens: plan.tokens, omitted: plan.omitted })
    setError(''); setPopup(undefined); announce('Gerando resposta'); show()
    setDraft(''); setFiles([])
    let savedAt = -Infinity
    let frame = 0
    try {
      const workshop=s.vcs && !model.picture?await import('./automation.ts'):undefined
      if(workshop && s.vcs?.automatic && s.vcs.retrieve && references===undefined) {
        const found=await workshop.references(suffix,s,prompt.text,abort.signal,plan.budget-plan.tokens,plan.remainingBytes)
        abort.signal.throwIfAborted()
        answer={...answer,activities:[...new Set(found.files.map(f=>'Referência · '+f.name)),...found.notes]}
        plan=prepare(turns,s,{...prompt,files:[...prompt.files??[],...found.files]},ceiling)
        if(plan.tooLarge || plan.needsChoice)throw Error('Limite de contexto. Reduza os documentos ou use Revisar no VCS.')
        show()
      }
      const request={...s,system:plan.system,messages:[...plan.messages,plan.prompt]}
      const stream=workshop?workshop.runVcs(request,suffix,abort.signal):reply(request,abort.signal)
      for await (const event of stream) {
        abort.signal.throwIfAborted()
        const ms = performance.now() - start
        if (event.type === 'text') meter.add(event.delta,ms)
        if(event.type==='image' && prompt.files?.[0]?.mask && s.picture?.preserve!==false) {
          event.file=await preserveOutside(prompt.files[0],event.file)
          abort.signal.throwIfAborted()
        }
        answer = applyEvent(answer, event, ms)
        if (!base.temporary && event.type === 'text' && ms - savedAt >= 1500) {
          setPartial(joinDraft(change ? '' : partial ?? '',answer.text))
          savedAt = ms
        }
        if (!frame) frame = requestAnimationFrame(() => { frame = 0; show() })
      }
      abort.signal.throwIfAborted()
      answer = { ...answer, ...meter.finish(), elapsed: performance.now() - start }
      announce('Resposta concluída')
      setPartial(change ? undefined : partial)
      save({ ...base, updated: Date.now(), turns: [...turns, { prompt, answer }], usageValid: true })
    } catch (e) {
      announce('')
      setPartial(joinDraft(change ? '' : partial ?? '',answer.text) || undefined)
      setDraft(next=>joinDraft(prompt.text,next)); setFiles(prompt.files ?? [])
      const msg = e instanceof TypeError ? 'Conexão interrompida. Verifique sua rede.' : (e as Error).message
      if (abort.signal.aborted) setNotice('Resposta cancelada.')
      else {
        setError(msg)
        if (/limite de contexto|recusou o tamanho|pedido muito grande/i.test(msg)) {
          if (turns.length) setRejected({ chat: base.id, model: s.model, ceiling: Math.max(1, Math.floor(plan.tokens * .75)) })
          manageContext('O provedor recusou o tamanho do pedido. Reduza o histórico ou os anexos antes de reenviar.')
        } else if (/chave/i.test(msg)) {
          void keys().then(setAccess).catch(() => setNotice('Servidor indisponível.'))
          open(s.provider==='studio'?'studio':'keys')
        }
      }
    } finally {
      cancelAnimationFrame(frame)
      controller.current = null
      setLive(undefined)
      requestAnimationFrame(() => { if (document.activeElement === document.body && !document.querySelector('dialog[open]')) textarea.current?.focus() })
    }
  }
  useEffect(() => {
    void keys().then(setAccess).catch(() => setError('Não foi possível verificar as chaves. Recarregue a página.'))
  }, [])
  useEffect(() => {
    if (!db || (panel !== 'history' && panel !== 'tree') || (panel === 'tree' && chat.temporary)) return
    let cancelled = false
    void db.list().then(chats => {
      if (!cancelled) setList(chats)
    }).catch(() => {
      if (!cancelled) { setError('Histórico indisponível neste navegador.'); close() }
    })
    return () => { cancelled = true }
  }, [db,panel,chat.temporary])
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
      if (panel || moving) return
      if (e.key === 'Escape') {
        if (popup) document.querySelector<HTMLButtonElement>('[data-popup] > button[aria-expanded="true"]')?.focus()
        setPopup(undefined); setDrawer(false)
      }
      if (document.querySelector('dialog[open]') || e.isComposing || e.repeat) return
      if ((e.ctrlKey || e.metaKey) && (e.key === '/' || e.code === 'Slash') && !live && !reading) {
        e.preventDefault(); open('prompts')
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !live && !reading) {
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
  }, [panel, popup, live !== undefined, reading, moving])
  useLayoutEffect(() => {
    const box = textarea.current
    if (!box) return
    let width = box.clientWidth
    const observer = new ResizeObserver(()=>{
      if (width === box.clientWidth) return
      width = box.clientWidth
      resizeEditor(box)
    })
    observer.observe(box)
    return ()=>observer.disconnect()
  }, [])
  useLayoutEffect(()=>{
    if (textarea.current) resizeEditor(textarea.current)
  }, [draft])
  useEffect(() => {
    const view = log.current
    if (!view) return
    const scroll = () => {
      if (follow.current) view.scrollTop = view.scrollHeight
      setAway(view.scrollHeight - view.clientHeight - view.scrollTop > 90)
    }
    const observer = new ResizeObserver(scroll)
    observer.observe(view.firstElementChild!)
    observer.observe(view)
    scroll()
    return () => observer.disconnect()
  }, [blank, chat.id, page])

  async function refresh() {
    if (!db || !account || failed || chat.temporary) return
    if (running.current || (panel && panel !== 'account') || live || reading || moving || writing) {
      queued.current = true
      return
    }
    queued.current = false
    running.current = true
    setSyncing(true)
    const atStart = revision.current
    try {
      const result = await sync(db,account,localStorage)
      window.dispatchEvent(new Event('lume-synced'))
      if(result.profileChanged) {
        setFolders(JSON.parse(preference(folderKey)??'[]'))
        setLight(preference('theme'+suffix)==='light')
        setEnter(preference('enter'+suffix)!=='false')
        pinSide(preference('sidebar.1'+suffix)!=='false')
        previewLook(appearance(preference('appearance.1'+suffix)))
        const restored=readDefaults(suffix)
        setDefaults(restored)
        if(atStart===revision.current && !chat.turns.length && !draft && !files.length && !s.system && !s.vcs && s===defaults)
          setChat({...chat,settings:restored})
      }
      const fresh = await db.recent()
      if (atStart === revision.current) {
        setRecent(fresh)
        if (result.changes.has(chat.id)) {
          const value = result.changes.get(chat.id)
          if (!value) switchChat(empty(conversation(defaults)))
          else {
            // Refresh the local revision before the next edit.
            setMoving(true)
            const state = await db.read(chat.id)
            if (state && atStart === revision.current) {
              last.current = {...state,pending:false}
              setChat(state.chat); setDraft(state.text); setFiles(state.files); setPartial(state.partial)
              setJump(undefined); setPage(0)
            }
            setMoving(false)
          }
        }
      } else tick(n=>n+1)
      setSyncState(result.warning || 'Sincronizado às ' + new Date().toLocaleTimeString('pt-BR') +
        (result.copies ? ' · Outra versão preservada' : ''))
    } catch(error) {
      setMoving(false)
      setSyncState(error instanceof Error && error.constructor===Error ? error.message : 'Não foi possível sincronizar. Tente de novo.')
    } finally { running.current=false; setSyncing(false) }
  }
  const refreshRef = useRef(refresh)
  useLayoutEffect(()=>{refreshRef.current=refresh})
  useEffect(()=>{
    if (queued.current && !syncing && !live && !reading && !writing && !moving && !failed && !chat.temporary && !panel) {
      queued.current = false
      tick(n=>n+1)
    }
  },[syncing,live,reading,writing,moving,failed,chat.temporary,panel])
  useEffect(()=>{
    if (!account) return
    const update=()=>{ if (!document.hidden) void refreshRef.current() }
    const timer=setTimeout(update,syncTick?4000:150)
    // Avoid polling on mobile. Refresh when the app returns to the foreground or saves.
    window.addEventListener('online',update)
    document.addEventListener('visibilitychange',update)
    return ()=>{
      clearTimeout(timer)
      window.removeEventListener('online',update)
      document.removeEventListener('visibilitychange',update)
    }
  },[account,syncTick])

  const blocked = !!live || reading || moving
  const newChat = () => void visit(conversation(defaults),undefined,false,true)
  const activeTools = s.web || s.code || s.image || !['auto', 'none'].includes(s.effort)
  const openAccount = () => {
    if(!db || failed || writing || chat.temporary) {
      setDrawer(false)
      setError(chat.temporary?'Saia da conversa temporária para abrir sua conta.':writing?'Aguarde o fim do salvamento.':'Ative o armazenamento local para conectar sua conta.')
      return
    }
    open('account')
  }
  const closeSide = () => setDrawer(false)
  const theme = () => { setLight(!light); remember('theme', light ? 'dark' : 'light') }

  return <div inert={moving} style={themeStyle(look)} data-stats={look.stats} data-bubbles={look.bubbles}
    data-tools={look.tools} data-motion={look.motion} data-dense={look.dense} className={'app' + (light ? ' light' : '') + (side ? ' expanded' : '') + (reference ? ' split' : '')}
    onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); if (!panel && !blocked) setDrag(true) } }}
    onDrop={e => { e.preventDefault(); setDrag(false); if (!panel) void attach([...e.dataTransfer.files]) }}>
    {drawer && <button className="shade" aria-label="Recolher menu" onClick={closeSide}/>}
    <aside className="rail" aria-label="Barra lateral">
      <IconButton className="rail-toggle" label={side ? 'Recolher barra lateral' : 'Expandir barra lateral'} aria-expanded={side} onClick={toggleSide}>
        <span><img src="./lume.svg" alt="" width="24" height="24"/>Lume</span>{side ? <PanelLeft/> : <Menu/>}
      </IconButton>
      <IconButton className="new" disabled={blocked} label="Nova conversa" onClick={newChat}><Plus/><span>Nova conversa</span></IconButton>
      <IconButton label="Histórico (Ctrl + K)" disabled={blocked} onClick={() => open('history')}><Search/><span>Buscar conversas</span><kbd>Ctrl K</kbd></IconButton>
      <IconButton label="VCS e extensões" disabled={blocked} onClick={()=>open('workshop')}><Blocks/><span>VCS e extensões</span></IconButton>
      <IconButton label="Modo Teste" disabled={blocked} onClick={()=>open('lab')}><FlaskConical/><span>Modo Teste</span></IconButton>
      <IconButton label="Conversa temporária" disabled={blocked} aria-pressed={chat.temporary} onClick={toggleTemporary}>
        <MessageCircleDashed/><span>Temporária</span>
      </IconButton>
      {(!!history.length || chat.branch) && <div className="chat-nav" role="group" aria-label="Ações da conversa">
        {!!history.length && <IconButton label="Nesta conversa" disabled={blocked} onClick={() => open('outline')}><ListTree/><span>Índice</span></IconButton>}
        <IconButton label="Ramificações" disabled={blocked} onClick={() => open('tree')}><GitBranch/><span>Ramos</span></IconButton>
        {!!history.length && <IconButton label="Exportar conversa" onClick={() => open('export')}><Download/><span>Exportar</span></IconButton>}
      </div>}
      <div className="recents">
        {side && <>
          <div className="recent-head">
            <h3>Conversas</h3>
            <IconButton label="Mensagens favoritas" disabled={blocked} onClick={() => {
              setOnlyStars(true); open('history')
            }}><Star size={15}/></IconButton>
          </div>
          {!recent.length && <small>Seus chats aparecerão aqui.</small>}
          {recent.slice(0,40).map(c =>
            <button key={c.id} disabled={blocked} aria-current={c.id === chat.id} data-hint={c.label} onClick={() => void visit(c)}>
              {c.draft ? <FilePenLine size={14} aria-label="Rascunho"/> : c.branch && <GitBranch size={14} aria-label="Ramo"/>}
              <span>{c.label}</span>
            </button>)}
          {recent.length > 40 && <button onClick={() => open('history')} disabled={blocked}>Ver todas</button>}
        </>}
      </div>
      <button type="button" className="icon rail-account" aria-label="Conta e histórico" data-hint="Conta e histórico" disabled={blocked}
        onClick={openAccount}>{account?<Cloud/>:<img src={google} width="17" height="17" alt=""/>}<span>{account?'Minha conta':'Entrar com Google'}</span></button>
      <IconButton label="Chaves de API" className={access[s.provider] ? 'connected' : ''} disabled={!!live} onClick={() => open('keys')}><KeyRound/><span>Chaves de API</span></IconButton>
      {!nativeApp && <IconButton label="Baixar Lume" className="get-lume" onClick={()=>open('download')}><Download size={16}/><span>Baixar Lume</span></IconButton>}
      <IconButton label="Personalizar" onClick={()=>open('personal')}><Palette/><span>Personalizar</span></IconButton>
      <IconButton label={light ? 'Tema escuro' : 'Tema claro'} onClick={theme}>{light ? <Moon/> : <Sun/>}<span>{light ? 'Tema escuro' : 'Tema claro'}</span></IconButton>
      <IconButton label="Configurações" disabled={!!live} onClick={() => open('settings')}><Settings2/><span>Configurações</span></IconButton>
    </aside>
    <main inert={drawer}>
      <header>
        <IconButton label="Abrir menu" className="mobile menu-btn" onClick={() => setDrawer(true)}><Menu/></IconButton>
        {!side && <div className="brand">Lume</div>}
        <div data-popup className="anchor choose">
          <button className="model" data-hint={modelTitle(s.model)} aria-label={modelTitle(s.model)} disabled={!!live} onClick={() => toggle('models')} aria-expanded={popup === 'models'}>
            <span>{(s.provider === 'groq' || s.provider === 'openrouter') &&
              <span className="model-provider">{providers[s.provider]}</span>}{model.label.replace(/^(Groq|OpenRouter) · /,'')}</span>
            <ChevronDown size={16}/>
          </button>
          {popup === 'models' && <div className="popup"><ModelList studio={()=>open('studio')} images={()=>open('image')} access={access} current={model} defaultId={defaults.model}
            select={m => selectEngine(withModel(m,s))} setDefault={m => saveDefaults(withModel(m, defaults))}/></div>}
        </div>
        <div className="space"/>
        <div data-popup className="anchor meter">
          <button aria-label={`Janela de contexto · ${measured===null && tokens>0?'aproximadamente ':''}${number(tokens)} de ${number(model.context)} tokens`} aria-expanded={popup === 'context'} data-hint="Janela de contexto" onClick={() => toggle('context')} className={fraction > .9 ? 'warning' : ''}>
            <svg width="17" height="17" viewBox="0 0 20 20" aria-hidden="true">
              <circle cx="10" cy="10" r="7.6" fill="none" stroke="currentColor" opacity=".35" strokeWidth="2.4"/>
              <circle cx="10" cy="10" r="7.6" fill="none" stroke="var(--accent)" strokeWidth="2.4" pathLength="100" strokeDasharray={fraction * 100 + ' 100'} transform="rotate(-90 10 10)"/>
            </svg>
            <span>{measured === null && tokens > 0 ? '≈' : ''}{short(tokens)} <span>/ {model.estimated && "≈"}{short(model.context)}</span></span>
            <span className="token-word">tokens</span>
          </button>
          {totals && <div className="popup context">
            <h3>Janela de contexto<span>{Math.round(fraction*100)}%</span></h3>
            <progress aria-label="Contexto usado" max={model.context} value={tokens}/>
            <dl>
              <dt>Em uso</dt><dd>{measured===null && tokens>0?'≈ ':''}{number(tokens)} / {model.estimated?'≈ ':''}{number(model.context)}</dd>
              <dt>Entrada do último turno</dt><dd>{totals.lastInput===undefined?'—':number(totals.lastInput)}</dd>
              {omitted>0 && <><dt>Turnos no contexto</dt><dd>{history.length-omitted} / {history.length}</dd></>}
              {!!preview.webNotes && <><dt>Turnos com buscas</dt><dd>{preview.webNotes}</dd></>}
            </dl>
            <h3 className="totals">Total da sessão ({history.length} {history.length===1?'turno':'turnos'})</h3>
            <dl>
              <dt>Tokens de entrada</dt><dd>{totals.input===undefined?'—':number(totals.input)}</dd>
              <dt>Tokens de saída</dt><dd>{totals.output===undefined?'—':number(totals.output)}</dd>
              <dt>Tokens de raciocínio</dt><dd>{totals.reasoning===undefined?'—':number(totals.reasoning)}</dd>
            </dl>
            {(totals.partial||totals.partialReasoning) && <small>Contagem parcial do provedor</small>}
            <button className="context-link" disabled={!!live} onClick={() => manageContext()}>Gerenciar contexto<ArrowUpRight size={15}/></button>
          </div>}
        </div>
        <button className={'system-btn' + (s.system ? ' on' : '')} disabled={!!live} data-hint="Prompt do sistema" aria-label="Prompt do sistema" onClick={() => open('system')}>
          <TextQuote size={18}/><span>Prompt do sistema</span>
        </button>
        <IconButton label="Nova conversa" className="mobile fresh" disabled={blocked} onClick={newChat}><SquarePen/></IconButton>
        <button className="profile-btn" onClick={openAccount} disabled={blocked} aria-haspopup="dialog"
          aria-label={account?'Minha conta Google':'Entrar com Google'} data-hint={account ? syncState : 'Entrar com Google'}>
          {account?<><span className="avatar">{account.email?.slice(0,1).toUpperCase() || <Cloud size={17}/>}</span>
            <span className="account-name">{syncing?'Sincronizando…':account.expires<=Date.now() && account.web?'Reconectar':'Minha conta'}</span></>:
            <><img alt="" src={google} width="16" height="16"/><span>Entrar<span className="long-login"> com Google</span></span></>}
        </button>
      </header>
      {nativeApp && <Updates disabled={blocked || writing || failed}/>}
      {s.vcs && <button className="vcs-active" disabled={blocked} onClick={()=>open('workshop')}><Blocks size={14}/><span>{s.vcs.name}</span></button>}
      {chat.branch && <button className="branch-title" disabled={blocked} onClick={() => open('tree')}><GitBranch size={14}/><span>{title(chat)}</span></button>}
      {chat.temporary && <div className="temporary"><MessageCircleDashed size={15}/> Temporária · sem histórico</div>}
      <div className={'stage ' + (blank ? 'welcome' : 'talking')}>
        {blank ? <div className="intro">{look.wave && look.motion && <Wave light={light}/>}<h1>{look.title}</h1>
          {look.quick && <div className="quick-start">
            <button disabled={blocked} onClick={()=>open('image')}><ImagePlus size={16}/>Criar imagem</button>
            <button disabled={blocked} onClick={()=>open('prompts')}><TextQuote size={16}/>Prompts</button>
            <button disabled={blocked} onClick={()=>open('studio')}><Server size={16}/>Modelos locais</button>
          </div>}
        </div> :
          <div className="log" role="region" aria-label="Mensagens" tabIndex={0} key={page} ref={log} onScroll={e => {
            const v = e.currentTarget
            const near = v.scrollHeight - v.clientHeight - v.scrollTop <= 90
            if (near !== follow.current) {
              follow.current = near
              setAway(!near)
            }
          }}>
            <div className="limit">
              <Suspense fallback={<p>Carregando conversa…</p>}>
                {history.length > pageSize && !live && <div className="paging">
                  <button disabled={(page+1)*pageSize >= history.length} onClick={() => { follow.current = true; setJump(undefined); setPage(page+1) }}>Anteriores</button>
                  <small>{Math.max(1, history.length - (page+1)*pageSize + 1)}–{history.length-page*pageSize} de {history.length}</small>
                  <button disabled={!page} onClick={() => { follow.current = false; setJump(undefined); setPage(page-1) }}>Recentes</button>
                </div>}
                {visible.map((turn, i) =>
                  <Exchange turn={turn} quote={quote} preview={previewImage} start={live?.turn === turn ? live.start : undefined} reuse={blocked?undefined:reuse} key={chat.id + '-' + (Math.max(0,history.length-(page+1)*pageSize)+i)}
                    jump={jump && history[jump.index] === turn ? jump : undefined}
                    pin={blocked ? undefined : pin} act={blocked ? undefined : act}/>)}
              </Suspense>
            </div>
          </div>}
        {!blank && (page > 0 || away) && <div className="jump-end">
          <IconButton label="Ir para o fim" onClick={toEnd}><ArrowDown size={17}/></IconButton>
        </div>}
        {!ready && <footer>
          <button disabled={!!live} onClick={() => open(s.provider==='studio'?'studio':'keys')}><KeyRound size={15}/>{s.provider==='studio'?'Conectar modelo':'Configurar chave de API'}<ArrowUpRight size={14}/></button>
        </footer>}
        <div className="limit compose-area">
          {!blank && !panel && !drawer && !popup && !model.picture &&
            <SelectionQuote key={chat.id+'-'+page} log={log} quote={quote}/>}
          {!live && (needsChoice || preview.tooLarge || omitted > 0) &&
            <button className="limit-hint" onClick={() => manageContext(needsChoice ? 'O próximo envio pode ultrapassar a margem de entrada.' : '')}>
              {needsChoice || preview.tooLarge ? 'Limite de contexto · Ver opções' :
                (s.compact ? 'Compactação' : 'Rolagem infinita') + ' · ' + (history.length - omitted) + ' de ' + history.length + ' interações completas'}
              <ChevronDown size={13}/>
            </button>}
          {error && <div role="alert" className="alert">{error}<IconButton label="Fechar aviso" onClick={() => setError('')}><X size={16}/></IconButton></div>}
          {!live && partial && <details className="partial">
            <summary>Resposta parcial · fora do contexto</summary>
            <pre>{partial}</pre>
            <div className="buttons">
              <button onClick={() => setPartial(undefined)}>Descartar</button>
              <button onClick={() => {
                setDraft(text => text ? text + '\n\n' + partial : partial)
                setPartial(undefined); textarea.current?.focus()
              }}>Trazer para o rascunho</button>
            </div>
          </details>}
          {!chat.temporary && failed && <div className="alert" role="alert">{conflict ? <>
            Outra aba alterou esta conversa.
            <button disabled={blocked} onClick={() => {
              const name = "Cópia · " + (summarize(last.current)?.label ?? title(chat))
              save({...chat,id:crypto.randomUUID(),updated:Date.now(),name})
            }}>Salvar cópia</button>
          </> : "Salvamento local indisponível. Exporte antes de sair."}</div>}
          <div className="composer">
            <Files files={files} preview={previewImage} edit={blocked?undefined:i=>{chooseMask(i);open('mask')}} remove={i => setFiles(files.filter((_, idx) => i !== idx))}/>
            <input ref={upload} type="file" accept={acceptFiles} multiple hidden onChange={e => {
              void attach(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ''
            }}/>
            <IconButton label="Anexar imagens e arquivos" disabled={blocked} onClick={() => upload.current?.click()}><Paperclip size={18}/></IconButton>
            <div data-popup className="anchor tool-anchor">
              <IconButton className={activeTools || popup === 'tools' ? 'on' : ''} label="Ferramentas"
                aria-expanded={popup === 'tools'} aria-controls={popup === 'tools' ? 'tools' : undefined}
                disabled={!!live} onClick={() => toggle('tools')}><SlidersHorizontal size={18}/></IconButton>
              {popup === 'tools' && <ToolsPanel lab={()=>open('lab')} workshop={()=>open('workshop')} images={()=>open('image')} prompts={()=>open('prompts')} value={s} apply={v => configure(v, true)} more={() => open('settings')}/>}
            </div>
            <textarea ref={textarea} rows={1} value={draft} aria-label="Mensagem"
              placeholder={live ? 'Escreva a próxima mensagem…' : reading ? 'Lendo arquivos…' : model.picture ? files.length?'Descreva a edição…':'Descreva a imagem…':look.placeholder}
              onChange={e => setDraft(e.target.value)}
              onPaste={e => {
                if (!e.clipboardData.files.length) return
                if (blocked) { setNotice('Aguarde para anexar arquivos.'); return }
                e.preventDefault()
                void attach([...e.clipboardData.files])
              }}
              onKeyDown={e => {
                if (live) return
                if (!e.nativeEvent.isComposing && e.key === 'Enter' && !e.shiftKey && (enter || e.ctrlKey || e.metaKey)) {
                  e.preventDefault(); void send()
                }
              }}/>
            {live ? <IconButton key="stop" label="Parar resposta" className="send" onClick={() => controller.current?.abort()}><Square size={16} fill="currentColor"/></IconButton> :
              <IconButton key="submit" className="send" label="Enviar mensagem" disabled={reading} onClick={() => void send()}><ArrowUp/></IconButton>}
          </div>
          {!chat.temporary && !failed && (!!draft || !!files.length) &&
            <small className="saved-draft">{writing ? 'Salvando…' : live ? 'Rascunho salvo · envio manual' : 'Rascunho salvo neste dispositivo'}</small>}
        </div>
      </div>
    </main>
    {reference && <Reference key={reference.id} chat={reference} close={() => compare(undefined)} disabled={blocked}
      swap={() => void visit(reference,undefined,true)}
      take={text => { setDraft(old => old ? old + '\n\n' + text : text); textarea.current?.focus() }}/>}
    {notice && <div className="toast" role="status">{notice}</div>}
    {drag && <div className="drag" onDragLeave={() => setDrag(false)}>Solte os arquivos aqui</div>}
    {panel==='personal' && <Personal value={look} preview={previewLook} close={close} apply={value=>{
      if(remember('appearance.1',JSON.stringify(value))) close()
    }}/>}
    {panel==='download' && <Dialog heading="Baixar Lume" className="workshop" close={close}>
      <small>Última versão estável no GitHub</small>
      {['apk','exe'].map(ext=><a key={ext} className="work-card"
        href={'https://github.com/cjoaovictor955/lume-ai-studio/releases/latest/download/Lume.'+ext}>
        {ext==='apk'?'Android · APK':'Windows x64 · EXE'}</a>)}
    </Dialog>}
    {panel==='lab' && <Suspense fallback={<Dialog heading="Modo Teste" close={close}>Abrindo…</Dialog>}>
      <Lab initial={model.picture?getModel().id:s.model} access={access} close={close}/>
    </Suspense>}
    {panel==='references' && s.vcs && <Suspense fallback={<Dialog heading="Referências" close={close}>Abrindo…</Dialog>}>
      <References suffix={suffix} settings={s} query={draft} close={close} submit={refs=>{close();void send(undefined,refs)}}/>
    </Suspense>}
    {panel==='workshop' && <Suspense fallback={<Dialog heading="Oficina" close={close}>Abrindo…</Dialog>}>
      <Workshop suffix={suffix} chat={chat} draft={draft} access={access} close={close}
        insert={text=>{setDraft(text);close();focusEnd()}} attach={input=>{close();void attach(input)}}
        apply={async value=>{
          if(value.provider!==s.provider || (value.provider==='studio' && value.model!==s.model)) {
            const dest=value.provider==='studio'?profiles().find(m=>m.id===value.model)?.base:providers[value.provider]
            if(!await ask('O próximo envio incluirá o histórico e anexos para '+dest+'. Continuar?')) return
          }
          if(chat.turns.length) {
            const version=fork(chat,chat.turns.length-1,value.vcs?.name||'Chat normal')
            activate({...version,settings:value,turns:chat.turns,usageValid:false})
          } else {configure(value);close()}
        }}/>
    </Suspense>}
    {panel === 'picture' && picture && <Picture file={picture} close={()=>{setPicture(undefined); close()}}/>}
    {panel === 'prompts' && <Prompts suffix={db?.suffix ?? ''} draft={draft} close={close}
      insert={text=>{setDraft(text); close(); focusEnd()}}/>}
    {panel === 'limit' && <ContextPanel chat={chat} reason={reason} tokens={preview.tokens}
      budget={preview.budget} apply={value => { configure(value); setError('') }} onExport={() => open('export')} close={close}/>}
    {panel === 'export' && <ExportPanel chat={chat} close={close}/>}
    {panel === 'account' && db && <AccountPanel db={db} account={account} close={close} refresh={()=>void refresh()} syncing={syncing} status={syncState}/>}
    {panel==='mask' && files[maskIndex] && <MaskEditor file={files[maskIndex]} close={close}
      apply={file=>{
        setFiles(old=>old.map((f,i)=>i===maskIndex?file:f))
        if(file.mask) open('image')
        else close()
      }}/>}
    {(panel==='studio'||panel==='image') && <Studio current={s} images={panel==='image'} access={access}
      masked={files.some(f=>!!f.mask)} defaultId={defaults.model} favorite={m=>saveDefaults(withModel(m,defaults))}
      apply={selectEngine} close={close}/>}
    {panel === 'keys' && <KeyPanel selected={s.provider==='studio'?'openai':s.provider} state={access} update={a => { setAccess(a); setError('') }} close={close}/>}
    {panel === 'system' && <SystemPanel settings={s} apply={configure} close={close}/>}
    {panel === 'settings' && <SettingsPanel access={access} value={s} defaults={defaults} save={saveDefaults} openKeys={() => open('keys')}
      enter={enter} setEnter={v => { setEnter(v); remember('enter', String(v)) }} apply={configure} close={close}/>}
    {panel === 'outline' && <Outline turns={history} close={close} select={index=>void visit(chat,{index,side:'prompt'})}/>}
    {panel === 'history' && <Library initialFavorites={onlyStars} active={chat} list={list} select={visit} remove={remove} update={organize}
      compare={showReference} close={close} folders={folders} changeFolders={value => {
        if (!remember(folderKey, JSON.stringify(value))) return false
        setFolders(value); return true
      }}/>}
    {panel === 'tree' && <Tree active={chat} list={chat.temporary ? temporary : list} select={visit}
      compare={showReference} close={close} branch={() => activate(fork(chat,chat.turns.length-1,'Ramo'))}/>}
    {panel === 'revision' && target && <Revision chat={chat} target={target} close={close} connected={ready}
      submit={(prompt,fresh) => resend(target.index,prompt,fresh)}
      apply={(text,partial) => activate(editAnswer(chat,target.index,text,partial))}/>}
    <span className="sr" role="status">{responseStatus}</span>
  </div>
}

const root = createRoot(document.getElementById('root')!)
let defaults = readDefaults()
async function start() {
  try {await loadConnections();defaults=readDefaults()}
  catch {console.warn('Conexões pessoais indisponíveis neste dispositivo.')}
  const saved = nativeApp || webEnabled() ? await unlock('history-sync') : undefined
  const account:Account|undefined = saved && JSON.parse(saved)
  const db = await openWorkspace(() => {
    root.render(<div className="restore-warning" role="alert">O histórico está aberto numa versão antiga. Feche as outras abas do Lume para continuar.</div>)
  },account ? '.'+account.id : '')
  if(account) defaults=readDefaults(db.suffix)
  const initial = await db.start(defaults)
  root.render(<App initial={{...initial,defaults,account}}/>)
}
void start().catch(() => root.render(<App initial={{state:empty(conversation(defaults)),recent:[],defaults}}/>))
