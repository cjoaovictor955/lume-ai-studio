import {ResizeEnabled} from './ui/PanelGrip.tsx'
import {resetSizes} from './ui/dimensions.ts'
import {topic} from './chat/topic.ts'
import {withVoice} from './voice/voiceHistory.ts'
import {applyAssistant} from './chat/vcsSession.ts'
import type {Expense} from '../shared/media.ts'
import {Costs} from './usage/Costs.tsx'
import {ContextMeter} from './chat/ContextMeter.tsx'
import {streamFrame,type StreamFrame} from './chat/streamFrame.ts'
import {overrides,type Rates} from './usage/pricing.ts'
import {locale,t} from './ui/i18n.ts'
import {preserveOutside} from './media/pixels.ts'
import { lazy, memo, useDeferredValue, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { inputBasis, prepare, createPreview } from './chat/context.ts'
import {prepareLogic} from './platform/logic.ts'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { checkpoints, replyTask } from './chat/replyTask.ts'
import {
  AudioLines, Ellipsis, Trash2, FlaskConical, FolderKanban, Blocks, Palette, Grip, ArrowDown, ArrowLeftRight, ListTree, Cloud, ImagePlus, Server, ArrowUp, ArrowUpRight, ChevronDown, Download, GitBranch, Search, KeyRound, Menu, MessageCircleDashed, Moon, Star,
  PanelLeft, Plus, Settings2, SlidersHorizontal, Square, SquarePen, Sun, TextQuote, X, Command, Maximize2,
} from 'lucide-react'
import { getModel, resolveModel, engines as providers, withModel } from '../shared/models.ts'
import type { Message, Settings, Attachment } from '../shared/types.ts'
import {
  acceptFiles, applyEvent, automaticTitle, conversation, isPlaceholder, pageSize, storedSettings,
  keys, pages, modelTitle, newAnswer, textMeter, chatDefaults, readDefaults, readFile, reply, title, opening, stableTopic,
  type Conversation, type HistoryEntry, type Keys, type Turn,
} from './chat/chat.ts'
import { Dialog, Files, IconButton, PanelBoundary } from './ui/common.tsx'
import { ContextPanel, ExportPanel, KeyPanel, ModelList, SettingsPanel, SystemPanel } from './ui/Panels.tsx'
import { ToolsPanel } from './ui/ToolsPanel.tsx'
import { Picture, SelectionQuote } from './chat/Details.tsx'
import { joinDraft, quoteText, splitCitation } from './chat/drafts.ts'
import {usePromptFields} from './chat/PromptFields.tsx'
import {templateLabel} from './chat/fields.ts'
import { useTranscriptWindow } from './chat/useTranscriptWindow.ts'
import { Outline } from './chat/Outline.tsx'
import { Reference, Revision } from './chat/Revision.tsx'
import { editAnswer, folderPath, fork, organizedHistory, revisionBranch, versionGroups, type Folder, type Location } from './history/versions.ts'
import { chatSwitcher } from './history/switcher.ts'
import { prepareSidebar, recentState, updateRecent } from './history/sidebar.ts'
import { useChatLock } from './history/useChatLock.ts'
import { versionSlot, versionIndex, versionLink, type VersionTarget } from './history/messageVersions.ts'
import { Resize } from './ui/Resize.tsx'
import { useSwipes } from './ui/useSwipes.ts'
import type { Action } from './chat/Transcript.tsx'
import { Updates } from './platform/Updates.tsx'
import { DownloadOptions, installer, installerUrl } from './platform/Downloads.tsx'
import google from '@lobehub/icons-static-svg/icons/google-color.svg'
import {driveSession} from './account/driveSession.ts'
import { webEnabled } from './account/googleWeb.ts'
import { remoteChanged, sync, watchDrive, type Account } from './account/sync.ts'
import { unlock } from './account/vault.ts'
import { Wave } from './ui/Wave.tsx'
import '@fontsource-variable/inter'
import { WorkspaceConflict, activeId, empty, openWorkspace, pointTo, showsDraft, summarize, type Recent, type RestoredParts, type Snapshot, type Workspace } from './history/workspace.ts'
import {loadConnections,profiles} from './models/connections.ts'
import './styles/style.css'
import './styles/resume.css'
import './models/studio.css'
import './styles/layout.css'
import './vcs/workshop.css'
import './styles/controls.css'
import {Commands,WritingRoom} from './ui/Commands.tsx'
import './styles/shell.css'
import './styles/forms.css'
import {ask,bindHints,touchComposer,sendOnEnter} from './ui/interface.ts'
import {appearance,themeStyle,Personal,motionMode,type MotionMode} from './ui/Personal.tsx'
const StudioSpace=lazy(()=>import('./studio/StudioSpace.tsx'))
const Lab=lazy(()=>import('./lab/Lab.tsx'))
const References=lazy(()=>import('./vcs/References.tsx'))
import {specialMode} from '../shared/special.ts'
const Special=lazy(()=>import('./models/Special.tsx'))
const Voice=lazy(()=>import('./voice/Voice.tsx'))
const Workshop=lazy(()=>import('./vcs/Workshop.tsx'))
const Library=lazy(()=>import('./history/Library.tsx').then(m=>({default:m.Library})))
const Tree=lazy(()=>import('./history/Library.tsx').then(m=>({default:m.Tree})))
const AccountPanel=lazy(()=>import('./account/Account.tsx').then(m=>({default:m.AccountPanel})))
const Prompts=lazy(()=>import('./chat/Prompts.tsx').then(m=>({default:m.Prompts})))
const Studio=lazy(()=>import('./models/Studio.tsx').then(m=>({default:m.Studio})))
const MaskEditor=lazy(()=>import('./media/MaskEditor.tsx').then(m=>({default:m.MaskEditor})))

const loadTranscript = () => import('./chat/Transcript.tsx')
const Exchange = lazy(loadTranscript)
const nativeApp = location.origin === 'https://lume.invalid'

function DownloadLume({choose}:{choose:()=>void}){
  const label=t('Baixar Lume','Download Lume','Descargar Lume')
  if(!installer)return <IconButton className="get-lume" label={label} onClick={choose}><Download/><span>{label}</span></IconButton>
  const format=installer==='apk'?'Android · APK':'Windows · EXE'
  return <div className="installer">
    <a className="icon get-lume" href={installerUrl(installer)} download={'Lume.'+installer}
      referrerPolicy="no-referrer" aria-label={label+' · '+format} data-hint={label+' · '+format}>
      <Download/><span>{label}</span><span className="format">{installer.toUpperCase()}</span>
    </a>
    <IconButton label={t('Outros instaladores','Other installers','Otros instaladores')} onClick={choose}><ChevronDown/></IconButton>
  </div>
}
const QuickSwitch=lazy(()=>import('./history/QuickSwitch.tsx').then(m=>({default:m.QuickSwitch})))
type Panel = 'quickSwitch' | 'manage' | 'voice' | 'voiceKeys' | 'recovery' | 'commands' | 'write' | 'costs' | 'lab' | 'references' | 'projects' | 'workshop' | 'personal' | 'download' | 'prompts' | 'picture' | 'outline' | 'studio'|'image'|'mask'|'account' | 'revision' | 'tree' | 'limit' | 'export' | 'keys' | 'system' | 'settings' | 'history'
type Popup = 'tools' | 'models' | 'context'
type Live = { revision?:Conversation, original:string, citation:string, initial: Turn, start: number, frame:StreamFrame, average:ReturnType<typeof textMeter>['average'] }

function preference(key: string) {
  try { return localStorage.getItem('lume.' + key) }
  catch { return null }
}
const touchInput=touchComposer(navigator.userAgent,matchMedia('(pointer: coarse)').matches)
const sizeByContent=CSS.supports('field-sizing','content')
function resizeEditor(box: HTMLTextAreaElement) {
  // Touch always has its own row. Native sizing follows the virtual keyboard.
  if(sizeByContent && touchInput)return
  const multiple = touchInput || box.value.includes('\n')
  const fixed = !!box.closest('[data-sized-editor]')
  const expanded = box.hasAttribute('data-expanded')
  if((sizeByContent || fixed) && (multiple || !box.value || (!expanded && !fixed))){
    // A reset must not expose the height of a previous auto-sized draft.
    if(box.style.height)box.style.removeProperty('height')
    box.toggleAttribute('data-expanded',multiple)
    return
  }
  const height=box.clientHeight, content=box.scrollHeight
  // If even the full row wraps, testing the narrower row can only force
  // another layout. Keep a capped fallback in sync with the content height.
  if(expanded && content>height+1){
    if(!sizeByContent && !fixed && box.style.height!==content+'px')box.style.height=content+'px'
    return
  }
  if(sizeByContent && !fixed && content>parseFloat(getComputedStyle(box).minHeight)+1)return
  if(!multiple && !expanded && box.style.height && content<=height+1 && !fixed)return
  const top = box.scrollTop
  const bottom = top + height >= content - 2
  // Measure at the single-line width first so wrapping cannot oscillate between layouts.
  if(fixed)box.setAttribute('data-measuring','')
  box.style.height = '0px'
  box.toggleAttribute('data-expanded', multiple)
  if (!multiple && box.value && box.scrollHeight > box.clientHeight + 1)
    box.setAttribute('data-expanded','')
  if(sizeByContent || fixed)box.style.removeProperty('height')
  else box.style.height = box.scrollHeight + 'px'
  if(fixed)box.removeAttribute('data-measuring')
  box.scrollTop = bottom && box.selectionEnd===box.value.length ? box.scrollHeight : top
}
const narrow = matchMedia('(max-width: 539px)')
type Initial = { account?:Account, state: Snapshot, db?: Workspace, recent: Recent[], defaults: Settings, restoredDraft?:string, restoredParts?:RestoredParts }

// The root element lives for the entire session. Hand the startup snapshot
// to the state initializers, then release it only after React commits them.
function startup(initial:Initial){
  let seed:Initial|undefined=initial
  return {
    db:initial.db,account:initial.account,
    read(){
      if(!seed)throw Error('Workspace already initialized')
      return seed
    },
    snapshot:(chat:Conversation):Snapshot=>seed ? {...seed.state,pending:false} : empty(chat),
    release(){seed=undefined}
  }
}

// Keep the last confirmed status visible during short, successive IndexedDB writes.
function DraftStatus({writing,live}:{writing:boolean,live:boolean}) {
  const [saved,setSaved]=useState(false)
  useEffect(()=>{
    const timer=window.setTimeout(()=>setSaved(!writing),writing?700:180)
    return ()=>clearTimeout(timer)
  },[writing])
  return <small className="saved-draft">{!saved ? t('Salvando…','Saving…','Guardando…') : live
    ? t('Rascunho salvo · envio manual','Draft saved · send manually','Borrador guardado · envío manual')
    : t('Rascunho salvo neste dispositivo','Draft saved on this device','Borrador guardado en este dispositivo')}</small>
}

type RecentActions={
  previews:boolean,blocked:boolean,manage:(row:Recent)=>void,visit:(row:Recent)=>void,language:string
}
const recentFilters={
  all:()=>t('Conversas','Chats','Chats'),
  starred:()=>t('Favoritas','Starred','Favoritos'),
  drafts:()=>t('Rascunhos','Drafts','Borradores'),
  branches:()=>t('Ramos','Branches','Ramas')
}
type RecentFilter=keyof typeof recentFilters
function filteredChats(rows:Recent[],filter:RecentFilter){
  switch(filter){
    case 'all':return rows
    case 'starred':return rows.filter(row=>row.starred)
    case 'drafts':return rows.filter(showsDraft)
    case 'branches':return rows.filter(row=>row.branch)
  }
}
const RecentButton=memo(function RecentButton({row,blocked,active,visit,manage,previews,observe}:RecentActions & {
  row:Recent,active:boolean,observe:React.RefCallback<HTMLDivElement>
}){
  const preview=row.opening && row.opening!==row.label?row.opening:''
  const draft=!active && showsDraft(row) ? t('Rascunho','Draft','Borrador') : ''
  const hint=[draft,row.branch?t('Ramo','Branch','Rama'):'',row.label,preview].filter(Boolean).join(' · ')
  return <div className="chat-link" ref={observe} data-chat={row.id}><button disabled={blocked} aria-current={active} data-hint={hint} onClick={()=>visit(row)}>
    {draft && <SquarePen size={14} color="var(--accent)" role="img" aria-label={draft} aria-hidden={false}/>}
    {row.branch && <GitBranch size={14} aria-label={t('Ramo','Branch','Rama')}/>}
    {row.starred && <Star size={13} fill="currentColor"/>}<span>{row.label}{previews && preview && <small>{preview}</small>}</span>
  </button>
  <button disabled={blocked} aria-label={t('Opções de ','Options for ','Opciones de ')+row.label} aria-haspopup="dialog" onClick={()=>manage(row)}><Ellipsis size={17}/></button></div>
})

// Keep every loaded button in tab and find order. Skipping layout for whole
// offscreen blocks also limits style recalculation during inert navigation.
const RecentList=memo(function RecentList({rows,limit,active,...actions}:RecentActions & {
  rows:Recent[],limit:number,active:string
}){
  // A refresh may move a focused row across a block boundary. Capture the
  // action before React detaches it and only restore focus if it was lost.
  const restore=useRef<{list:Element,selector:string}|null>(null)
  const observe=useCallback((node:HTMLDivElement|null)=>{
    if(!node)return
    return ()=>{
      const focused=document.activeElement
      if(!focused || !node.contains(focused))return
      const list=node.closest('.recents')
      const action=focused===node.firstElementChild?'first':'last'
      if(list)restore.current={list,selector:`[data-chat="${CSS.escape(node.dataset.chat!)}"] > button:${action}-child`}
    }
  },[])
  useLayoutEffect(()=>{
    const pending=restore.current
    restore.current=null
    if(pending && document.activeElement===document.body)
      pending.list.querySelector<HTMLButtonElement>(pending.selector)?.focus()
  },[rows,limit])
  const blocks=[]
  const end=Math.min(rows.length,limit)
  for(let start=0;start<end;start+=20){
    const batch=rows.slice(start,Math.min(start+20,end))
    let expanded=0
    if(actions.previews)for(const row of batch)if(row.opening && row.opening!==row.label)expanded++
    const style:React.CSSProperties & Record<'--rows'|'--previews',number>={'--rows':batch.length,'--previews':expanded}
    blocks.push(<div key={start} className="recent-block" style={style}>
      {batch.map(row=><RecentButton key={row.id} row={row} active={row.id===active} observe={observe} {...actions}/>)}
    </div>)
  }
  return blocks
})

// Keep long-lived listeners out of the render scope. In V8, callbacks from
// one render can share a closure that also owns the entire conversation.
function useCurrentHandler<Args extends unknown[]>(handler:(...args:Args)=>void){
  const latest=useRef(handler)
  useLayoutEffect(()=>{latest.current=handler})
  return latest
}

function useHandler<Args extends unknown[]>(handler:(...args:Args)=>void){
  // Only capture the ref here, never the first handler's render scope.
  const latest=useCurrentHandler(handler)
  return useCallback((...args:Args)=>latest.current(...args),[])
}

function useLanguage(){
  const [language,setLanguage]=useState(locale)
  useEffect(()=>{
    const refreshLanguage=()=>setLanguage(locale())
    window.addEventListener('lume-language',refreshLanguage)
    return ()=>window.removeEventListener('lume-language',refreshLanguage)
  },[])
  return language
}

function useReducedMotion(){
  const [media]=useState(()=>matchMedia('(prefers-reduced-motion: reduce)'))
  const [reduced,setReduced]=useState(media.matches)
  useEffect(()=>{
    const refresh=()=>setReduced(media.matches)
    media.addEventListener('change',refresh)
    refresh()
    return ()=>media.removeEventListener('change',refresh)
  },[media])
  return reduced
}

function useScreenSize(setMobile:(value:boolean)=>void,setDrawer:(value:boolean)=>void){
  useEffect(() => {
    const resize = () => { setMobile(narrow.matches); setDrawer(false) }
    narrow.addEventListener('change',resize)
    return () => narrow.removeEventListener('change',resize)
  },[setMobile,setDrawer])
}

function useProfileEvents(account:Account|undefined,tick:React.Dispatch<React.SetStateAction<number>>){
  useEffect(()=>{
    const changed=()=>{if(account) tick(n=>n+1)}
    window.addEventListener('lume-profile',changed)
    return ()=>window.removeEventListener('lume-profile',changed)
  },[account,tick])
}

function useDraftBackup(db:Workspace|undefined,last:React.RefObject<Snapshot>){
  useLayoutEffect(()=>{
    if(!db)return
    const leaving=(event:PageTransitionEvent)=>{
      if(!event.persisted)db.keepDraft(last.current)
    }
    window.addEventListener('pagehide',leaving)
    return ()=>window.removeEventListener('pagehide',leaving)
  },[db,last])
}

function useKeyEvents(checkKeys:()=>void,keyCheck:React.RefObject<number>){
  useEffect(() => {
    const check=()=>{if(!document.hidden) void checkKeys()}
    void checkKeys()
    window.addEventListener('online',check)
    document.addEventListener('visibilitychange',check)
    return ()=>{
      keyCheck.current++
      window.removeEventListener('online',check)
      document.removeEventListener('visibilitychange',check)
    }
  }, [checkKeys,keyCheck])
}

function useEditorSize(textarea:React.RefObject<HTMLTextAreaElement|null>){
  useLayoutEffect(() => {
    const box = textarea.current
    if (!box || (touchInput && sizeByContent)) return
    const composer = box.parentElement!
    let width:number|undefined
    let pending=0
    const observer = new ResizeObserver(entries=>{
      const parent=entries.find(e=>e.target===composer)
      if(parent){
        const previous=width
        width=parent.contentRect.width
        if(previous!==undefined && previous!==width)resizeEditor(box)
      }
      // Only ask for a new row when a native-sized single line actually
      // wraps. A later shrink is measured at the narrow width by resizeEditor.
      if(box.hasAttribute('data-expanded') || !box.value || box.closest('[data-sized-editor]'))return
      const resized=entries.find(e=>e.target===box)
      if(resized && resized.contentRect.height>parseFloat(getComputedStyle(box).lineHeight)+1 && !pending){
        pending=requestAnimationFrame(()=>{
          pending=0
          if(box.value && !box.closest('[data-sized-editor]') && box.clientHeight>parseFloat(getComputedStyle(box).minHeight)+1)
            box.setAttribute('data-expanded','')
        })
      }
    })
    observer.observe(composer)
    if(sizeByContent && !touchInput)observer.observe(box)
    return ()=>{observer.disconnect();cancelAnimationFrame(pending)}
  }, [textarea])
}

function useDriveEvents(account:Account|undefined,
  renewal:React.RefObject<ReturnType<typeof driveSession>|undefined>,
  watcher:React.RefObject<ReturnType<typeof watchDrive>|undefined>,
  refreshRef:React.RefObject<(probe?:boolean)=>Promise<void>>,
  setSyncIssue:(value:boolean)=>void,syncProblem:(message:string)=>void){
  useEffect(()=>{
    if (!account) return
    if(account.web){
      renewal.current=driveSession(account,()=>{setSyncIssue(false);void refreshRef.current()},
        ()=>syncProblem(t('Sincronização pausada. Em Minha conta, clique em “Reconectar com Google”.',
          'Sync paused. Select “Reconnect with Google” in My account.',
          'Sincronización en pausa. En Mi cuenta, pulsa “Volver a conectar con Google”.')))
    }
    const drive=watchDrive(probe=>void refreshRef.current(probe))
    watcher.current=drive
    return ()=>{renewal.current?.dispose();renewal.current=undefined;drive.dispose();watcher.current=undefined}
  },[account,renewal,watcher,refreshRef,setSyncIssue,syncProblem])
}

function App({ boot }: { boot: ReturnType<typeof startup> }) {
  const {db,account,read:initial}=boot
  useEffect(()=>{boot.release()},[boot])
  const language=useLanguage()
  useEffect(bindHints,[])
  const suffix=db?.suffix??''
  const [rates,setRates]=useState(()=>overrides(preference('rates.1'+suffix)))
  function saveRate(id:string,rate?:Rates) {
    if(!resolveModel(id))return false
    try {
      const key='lume.rates.1'+suffix
      const current=overrides(localStorage.getItem(key))
      if(JSON.stringify(current[id])!==JSON.stringify(rates[id])){setRates(current);return false}
      if(rate)current[id]=rate
      else delete current[id]
      localStorage.setItem(key,JSON.stringify(current))
      setRates(current)
      return true
    } catch {return false}
  }
  const [look,previewLook]=useState(()=>appearance(preference('appearance.1'+suffix)))
  // An explicit override belongs to this device, never to the Drive profile.
  const [motionSetting,setMotionSetting]=useState(()=>preference('motion.1'+suffix))
  const [motionPreview,previewMotion]=useState<MotionMode>()
  const mode=motionPreview??motionMode(motionSetting,look.motion)
  const reduced=useReducedMotion()
  const animate=mode==='on'||(mode==='system'&&!reduced)
  const [light, setLight] = useState(() => preference('theme'+suffix) === 'light')
  const [enter, setEnter] = useState(() => preference('enter'+suffix) !== 'false')
  const [defaults, setDefaults] = useState(()=>initial().defaults)
  const [chat, setChat] = useState(()=>initial().state.chat)
  const folderKey = 'folders.1' + (db?.suffix ?? '')
  const [syncState,setSyncState] = useState(t('Aguardando sincronização.','Waiting to sync.','Esperando sincronización.'))
  const [syncing,setSyncing] = useState(false)
  const [syncIssue,setSyncIssue]=useState(false)
  const [syncSummary,setSyncSummary]=useState<{count:number,code:string}>()
  const [libraryRevision,reloadLibrary]=useState(0)
  const finishUpload=useRef<(()=>void)|undefined>(undefined)
  function syncProblem(message:string){setSyncIssue(true);setSyncState(message)}
  const renewal=useRef<ReturnType<typeof driveSession>|undefined>(undefined)
  const running = useRef(false)
  const queued = useRef<'sync'|'probe'|undefined>(undefined)
  const watcher = useRef<ReturnType<typeof watchDrive>|undefined>(undefined)
  const checkingDrive = useRef(false)
  const [syncTick,tick] = useState(0)
  const [{rows:allRecent,structure},setRecentState]=useState(()=>recentState(initial().recent))
  function setRecent(value:Recent[]|((previous:Recent[])=>Recent[])){
    setRecentState(old=>recentState(typeof value==='function'?value(old.rows):value))
  }
  const [recentLimit,setRecentLimit]=useState(40)
  const sidebar=useMemo(()=>prepareSidebar(structure),[structure])
  const {groups,recent}=useMemo(()=>sidebar(chat.id,allRecent[0]),[sidebar,chat.id,allRecent])
  const [recentFilter,filterRecent]=useState<RecentFilter>('all')
  const filtered=useMemo(()=>filteredChats(recent,recentFilter),[recent,recentFilter])
  const [previews,showPreviews]=useState(()=>preference('openings.1'+suffix)==='true')
  const [onlyStars, setOnlyStars] = useState(false)
  const [busy, setMoving] = useState(false)
  const {opening:openingChat,hold,locked}=useChatLock()
  const moving=busy || openingChat
  const [failed, setFailed] = useState(!db)
  const [conflict, setConflict] = useState(false)
  const [writing, setWriting] = useState(false)
  // Merely reopening a pending request must not supersede a tab still streaming it.
  const last = useRef(boot.snapshot(chat))
  const pendingWrite = useRef<Promise<boolean> | undefined>(undefined)
  const completedChat=useRef<Conversation|undefined>(undefined)
  const activeTask=useRef<ReturnType<typeof replyTask>>(undefined)
  const tempDrafts = useRef(new Map<string, Snapshot>())
  const revision = useRef(0)
  const [list, setList] = useState<HistoryEntry[]>([])
  const [listReady,setListReady]=useState(false)
  const [temporary, setTemporary] = useState<Conversation[]>([])
  const [reference, compare] = useState<Conversation>()
  const [target, setTarget] = useState<Location>()
  const [jump, setJump] = useState<Location>()
  const [variant,showVariant]=useState<{slot:number,origin:Turn,to:VersionTarget,turn:Turn}>()
  const navigation=useRef(0)
  const anchor=useRef<{slot:number,side:Location['side'],top:number}|undefined>(undefined)
  const [folders, setFolders] = useState<Folder[]>(() => {
    try {
      const value = JSON.parse(preference(folderKey) ?? '[]')
      if (Array.isArray(value) && value.every(f => typeof f?.name === 'string' && typeof f.id === 'string')) return value
    } catch { /* The browser may block saved preferences. */ }
    return []
  })
  const [quota,setQuota]=useState<{model:string,time:number,requests?:number,tokens?:number}>()
  const [access, setAccess] = useState<Keys>({ openai: false, anthropic: false, gemini: false, groq: false, openrouter: false, deepseek: false })
  const keyCheck=useRef(0)
  const [partial, setPartial] = useState(()=>initial().state.partial)
  const [revisionText,setRevisionText]=useState('')
  // Keep last.current on the actual database snapshot. A recovered draft goes
  // through the normal revision guard before it can become durable.
  const [draft, setDraft] = useState(()=>initial().restoredDraft ?? initial().state.text)
  const parts=()=>initial().restoredParts??initial().state
  const [citation,setCitation]=useState(()=>parts().citation??'')
  const prefix=useMemo(()=>citation?quoteText(citation):'',[citation])
  const composed=prefix+draft
  const [files, setFiles] = useState<Attachment[]>(()=>parts().files)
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
    else {
      remember('sidebar.1',String(!pinnedSide))
      pinSide(!pinnedSide)
      requestAnimationFrame(()=>{
        const toggle=document.querySelector<HTMLButtonElement>('.rail-toggle')
        if(toggle?.getClientRects().length)toggle.focus({preventScroll:true})
        else document.querySelector<HTMLButtonElement>('.menu-btn')?.focus({preventScroll:true})
      })
    }
  }
  useScreenSize(setMobile,setDrawer)
  const [popup, setPopup] = useState<Popup>()
  const [space,setSpace]=useState<'chat'|'work'|'code'>('chat')
  const [panel, setPanel] = useState<Panel>()
  const projectHistory=useMemo(()=>panel==='projects' ? versionGroups(list,chat.id).visible : [],[panel,list,chat.id])
  const panelRef=useRef(panel)
  useLayoutEffect(()=>{panelRef.current=panel},[panel])
  const [picture, setPicture] = useState<Attachment>()
  const previewImage = useHandler((file:Attachment)=>{
    setPicture(file)
    open('picture')
  })
  const [live, setLive] = useState<Live>()
  const [completedTurn,completed]=useState<Turn>()
  const [responseStatus, announce] = useState('')
  const [error, setError] = useState('')
  const [rejected, setRejected] = useState<{ chat: string, model: string, ceiling: number }>()
  const [reason, setReason] = useState('')
  const [notice, setNotice] = useState(()=>initial().restoredParts?.review ? t(
    'Rascunho recuperado. Confira os anexos e a citação antes de enviar.',
    'Draft restored. Check the attachments and quote before sending.',
    'Borrador recuperado. Revisa los archivos y la cita antes de enviar.'
  ) : initial().state.pending ? t('Envio interrompido. Pergunta recuperada sem reenviar.','Interrupted. Your question was recovered without resending.','Envío interrumpido. Pregunta recuperada sin reenviar.') : '')
  const textarea = useRef<HTMLTextAreaElement>(null)
  const upload = useRef<HTMLInputElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const history = live?.revision?.turns??chat.turns
  const {first:firstIndex,end:endIndex,page,viewKey,setPage,resetPage,beforeAppend}=
    useTranscriptWindow(log,live?.revision?.id??chat.id,history.length)
  function focusEnd() {
    requestAnimationFrame(()=>{
      const box = textarea.current
      if (!box || document.querySelector('dialog[open]')) return
      box.focus()
      box.setSelectionRange(box.value.length,box.value.length)
      box.scrollTop = box.scrollHeight
    })
  }
  const quote = useHandler((text:string)=>{
    if(controller.current || !text.trim())return
    setCitation(text.trim())
    requestAnimationFrame(()=>textarea.current?.focus())
  })
  const [away, setAway] = useState(false)
  // Jump once after history navigation, even if the transcript loads lazily.
  const pendingEnd = useRef(true)
  function toEnd() {
    pendingEnd.current = page !== 0
    setAway(false)
    setJump(undefined)
    setPage(0)
    if (!page && log.current) log.current.scrollTop = log.current.scrollHeight
  }
  const controller = useRef<AbortController | null>(null)
  const s = chat.settings
  // A one-off selection belongs to the composer, never to a saved chat or revision.
  const [nextTools,setNextTools]=useState<{id:string,original:Settings,value:Settings}>()
  const once=nextTools?.id===chat.id && nextTools.original===s
  const outbound=once?nextTools.value:s
  useEffect(()=>{
    if(nextTools && !once)setNextTools(undefined)
  },[nextTools,once])
  function selectTools(value:Settings){
    if(once)setNextTools({id:chat.id,original:s,value})
    else configure(value,true)
  }
  const model = getModel(s.model)
  const ready=s.provider==='studio'?!model.unavailable:access[s.provider]
  const blank = !chat.turns.length && !live
  const starters=useMemo(()=>{
    if(!s.vcs || (!blank && panel!=='prompts' && panel!=='commands')) return []
    try {
      const agents:unknown=JSON.parse(preference('vcs.1'+suffix)??'[]')
      const lines=Array.isArray(agents) && agents.find(a=>a?.id===s.vcs?.id)?.starters
      return Array.isArray(lines)?[...new Set(lines.filter((x):x is string=>typeof x==='string' && !!x.trim()).map(x=>x.trim()))]:[]
    } catch { return [] }
  },[blank,s.vcs?.id,suffix,panel,syncState])
  const prompts=usePromptFields(draft,text=>{setDraft(text);close();focusEnd()})
  const visible = history.slice(firstIndex,endIndex)
  const hasTurns=visible.length>0
  const versionAt = useMemo(()=>{
    if(!hasTurns)return
    if(chat.temporary)return versionIndex(temporary.map(c=>({id:c.id,link:versionLink(c)})))
    return groups.navigation(chat.id)
  },[hasTurns,chat.temporary,temporary,groups,chat.id])
  const shown=variant && !live && history[variant.slot]===variant.origin &&
    (chat.temporary?temporary:allRecent).some(row=>row.id===variant.to.id)?variant:undefined
  const steps = useMemo(()=>!versionAt?[]:Array.from({length:visible.length},(_,i)=>{
    const index=firstIndex+i
    return versionSlot(versionAt,{id:chat.id,index},shown?.slot===index?shown.to:undefined)
  }),[chat.id,firstIndex,visible.length,versionAt,shown])
  if (live) visible.push(live.initial)
  const ceiling = rejected?.chat === chat.id && rejected.model === s.model ? rejected.ceiling : undefined
  const previewText = useDeferredValue(live ? '' : composed)
  const modelContext=useMemo(()=>({turns:history,prompt:{role:'user' as const,text:composed,files},
    rejected:rejected?.chat===chat.id?rejected:undefined}),[history,composed,files,rejected,chat.id])
  const previewContext = useMemo(createPreview,[chat.id,suffix])
  const preview = useMemo(() => previewContext(history, outbound, { role: 'user', text: previewText, files }, ceiling),
    [previewContext, history, outbound, files, ceiling, previewText, model.context, model.maxOutput])
  const needsChoice = preview.needsChoice
  const omitted = preview.omitted

  useProfileEvents(account,tick)
  function remember(key: string, value: string) {
    try {
      const storageKey='lume.'+key+(key===folderKey?'':suffix)
      if(localStorage.getItem(storageKey)===value)return true
      localStorage.setItem(storageKey,value)
      if(account && key!=='motion.1' && key!=='openings.1') tick(n=>n+1)
      return true
    }
    catch { setNotice(t('Não foi possível salvar a preferência neste navegador.','Could not save this preference in this browser.','No se pudo guardar la preferencia en este navegador.')); return false }
  }
  function toggleHandles(){
    const next={...look,handles:!look.handles}
    if(remember('appearance.1',JSON.stringify(next)))previewLook(next)
  }
  const resizeToggle=<IconButton label={t('Alças de redimensionamento','Resize handles','Tiradores de tamaño')}
    className="resize-toggle" aria-pressed={look.handles} onClick={toggleHandles}><Grip/></IconButton>

  function enableAnimations(){
    if(remember('motion.1','on'))setMotionSetting('on')
  }
  function saveDefaults(settings: Settings) {
    const value=chatDefaults(settings)
    if (!remember('defaults.1', JSON.stringify(storedSettings(value)))) return false
    setDefaults(value)
    if (!chat.turns.length && !composed && !files.length && !chat.temporary && !live && !s.system && !s.vcs) {
      setChat({ ...chat,settings:withModel(getModel(value.model),s) })
    }
    setNotice(getModel(value.model).label + t(' definido para novas conversas.',' set for new chats.',' seleccionado para nuevos chats.'))
    return true
  }
  // A live prompt remains recoverable until its answer commits in the same transaction.
  // A retry already has a durable original. Publish the replacement only
  // when complete, never a truncated chat with no navigable answer.
  const pendingEdit=live?.revision?.branch?.change==='prompt' && live.initial.prompt.text!==chat.turns[live.revision.branch.at]?.prompt.text
    ?live.initial.prompt.text:undefined
  const pendingPrompt=live?.revision?undefined:live
  const sending = pendingPrompt?.initial.prompt
  const originalText=pendingPrompt?.original
  const retainedCitation=pendingPrompt?.citation??citation
  useDraftBackup(db,last)
  useLayoutEffect(() => {
    if (db) try { pointTo(chat,db.suffix) } catch { setNotice(t('Não foi possível lembrar a conversa ativa.','Could not remember the active chat.','No se pudo recordar el chat activo.')) }
  },[chat.id])
  useLayoutEffect(() => {
    const previous = last.current
    const current:Snapshot = { chat, ...(live?.revision && (pendingEdit || revisionText) && {edit:{id:live.revision.id,text:pendingEdit??'',partial:revisionText}}), citation:retainedCitation || undefined, text:originalText!==undefined ? joinDraft(originalText,draft) : draft, files:sending?.files ?? files, partial, pending:!!sending }
    last.current = current
    if (chat.temporary) {
      tempDrafts.current.set(chat.id,current)
      if(chat.turns.length && chat!==previous.chat)setTemporary(old=>[chat,...old.filter(c=>c.id!==chat.id)])
      return
    }
    if (!db || (previous.chat === chat && previous.text === current.text && previous.citation===current.citation &&
        previous.files === current.files && previous.edit?.id===current.edit?.id && previous.edit?.partial===current.edit?.partial && previous.pending === current.pending && previous.partial === partial)) return
    const row = summarize(current)
    const id = ++revision.current
    const related = previous.chat.id === chat.id ? previous : undefined
    setRecentState(old=>updateRecent(old,chat.id,row))
    setWriting(true)
    const finalAnswer=completedChat.current===chat
    if(finalAnswer)completedChat.current=undefined
    const transaction = db.save(current,failed ? undefined : related).then(() => {
      if (!finalAnswer && chat.turns.length && chat !== previous.chat && account) tick(n=>n+1)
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
  },[db,chat,draft,files,sending,partial,originalText,retainedCitation,pendingEdit,revisionText])
  function save(value: Conversation) {
    setChat(value)
    if (value.temporary && value.turns.length) setTemporary(old => [value, ...old.filter(c => c.id !== value.id)])
  }
  function charge(expense:Expense) {
    setChat(current=>current.id!==chat.id?current:{...current,updated:Date.now(),
      expenses:[...Array.isArray(current.expenses)?current.expenses:[],expense]})
  }
  function changeFolders(value:Folder[]) {
    const stored=preference(folderKey)??'[]'
    if(stored!==JSON.stringify(folders)) {
      setNotice(t('As pastas mudaram em outra aba. Atualize antes de salvar.','Folders changed in another tab. Refresh before saving.','Las carpetas cambiaron en otra pestaña. Actualiza antes de guardar.'))
      return false
    }
    if (!remember(folderKey, JSON.stringify(value))) return false
    setFolders(value)
    return true
  }
  function organize(entry: HistoryEntry) {
    const value={...entry,organizedAt:Date.now()}
    const patch = {name:value.name,folder:value.folder,organizedAt:value.organizedAt,starred:!!value.starred,
      ...(!value.name && value.turns.length && value.autoTitle && !isPlaceholder(value.autoTitle) ? {autoTitle:value.autoTitle} : {})}
    setList(old => organizedHistory(old.map(c => c.id === value.id ? value : c)))
    if (value.id === chat.id) setChat({...chat,...patch})
    else if (db) {
      void db.organize(value).then(() => {
        compare(current => current?.id === value.id ? {...current,...patch} : current)
        if (account) tick(n=>n+1)
        setRecent(old => old.map(c => c.id === value.id ? {...c,organizedAt:value.organizedAt,starred:value.starred,named:!!value.name,label:title(value)} : c))
      }).catch(error => {
        setError(error instanceof WorkspaceConflict ? t('Outra aba alterou a conversa. Reabra o histórico antes de organizar.','Another tab changed this chat. Reopen history before organizing.','Otra pestaña modificó el chat. Abre el historial de nuevo antes de organizar.') :
          t('Não foi possível organizar a conversa.','Could not organize this chat.','No se pudo organizar el chat.'))
        close()
      })
    }
  }
  function configure(value: Settings, keepOpen = false) {
    if(s.vcs?.locked && panel!=='workshop' && (s.effort!==value.effort || s.pro!==value.pro || s.model!==value.model)) {
      setNotice(t('Raciocínio travado. Edite ou desative o VCS para alterar o modelo.','Reasoning locked. Edit or disable the VCS to change models.','Razonamiento bloqueado. Edita o desactiva el VCS para cambiar de modelo.'))
      return
    }
    save({ ...chat, settings: value, usageValid: false })
    if (!keepOpen) setPopup(undefined)
  }
  const pin = useCallback((turn: Turn) => {
    save({ ...chat, usageValid: false, turns: chat.turns.map(t => t === turn ? { ...t, pinned: !t.pinned } : t) })
  }, [chat])
  const [voiceModel,setVoiceModel]=useState<string>()
  const [voiceFile,setVoiceFile]=useState<File>()
  function openVoice(id?:string,file?:File){
    open('voice')
    setVoiceModel(id)
    setVoiceFile(file)
  }
  function open(value: Panel) {
    if(value==='voice'){setVoiceModel(undefined);setVoiceFile(undefined)}
    setPopup(undefined); setDrawer(false); setPanel(value)
  }
  async function selectEngine(value:Settings) {
    const m=getModel(value.model)
    if((m.provider!==s.provider || (m.provider==='studio' && m.id!==s.model)) && (chat.turns.length || composed || files.length || s.system)) {
      const destination=m.provider==='studio'?profiles().find(p=>p.id===m.id)?.base:providers[m.provider]
      const scope=m.picture?t('o pedido, as referências atuais e as instruções','the request, current references and instructions','la solicitud, las referencias actuales y las instrucciones'):t('o histórico, as instruções e os anexos','the history, instructions and attachments','el historial, las instrucciones y los archivos adjuntos')
      if(!await ask(t('Ao enviar, ','When you send, ','Al enviar, ')+scope+t(' irão para ',' will go to ',' se enviarán a ')+destination+t('. Continuar?','. Continue?','. ¿Continuar?'))) return
    }
    close()
    configure(value)
    setError('')
  }
  const reuse=useHandler((file:Attachment)=>{
    setFiles(old=>[...old,file])
    open('image')
  })
  function manageContext(message = '') {
    setReason(message)
    open('limit')
  }
  function toggle(value: Popup) { setPopup(p => p === value ? undefined : value) }
  function close() { setVoiceFile(undefined);manage(undefined);setPanel(undefined); setOnlyStars(false); setList([]); setListReady(false) }
  function switchChat(state: Snapshot, location?: Location, swapping = false, background=false) {
    if(!background)setSpace('chat')
    navigation.current++
    showVariant(undefined)
    const value = state.chat
    const changing = value.id !== chat.id || conflict
    if(changing)completed(undefined)
    if (changing) {
      if (!chat.temporary && !summarize(last.current)) {
        void db?.discardEmpty(chat.id).catch(() => setFailed(true))
      }
      if (!value.temporary) { setTemporary([]); tempDrafts.current.clear() }
      revision.current++
      setWriting(false); setFailed(!db); setConflict(false)
      last.current = {...state,pending:false}
      setDraft(state.text); setCitation(state.citation??''); setFiles(state.files); setPartial(state.partial); setChat(value)
      if(!location?.version || reference?.id===value.id)compare(swapping && chat.temporary === value.temporary ? chat : undefined)
      if (state.pending) setNotice(t('Envio interrompido. Pergunta recuperada sem reenviar.','Interrupted. Your question was recovered without resending.','Envío interrumpido. Pregunta recuperada sin reenviar.'))
    }
    announce('')
    setPopup(undefined); setError(''); setDrawer(false); close()
    if(location && !value.turns[location.index])location=undefined
    setJump(location ? {...location} : undefined)
    resetPage(location ? Math.floor((value.turns.length - 1 - location.index) / pageSize) : 0)
    pendingEnd.current = !location
    if (!location && !mobile) requestAnimationFrame(() => textarea.current?.focus({preventScroll:true}))
    return true
  }
  async function visit(value: HistoryEntry | Conversation | Recent, location?: Location, swapping = false, fresh = false, initialDraft = '') {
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
        setError(t('Aguarde a gravação ou preserve o rascunho antes de trocar de conversa.','Wait for saving to finish or keep a copy of the draft before switching chats.','Espera a que se guarde o conserva el borrador antes de cambiar de chat.'))
        return
      }
    }
    const direct = 'settings' in value && (fresh || value.temporary)
    const leavingTemp = chat.temporary && (fresh || !('temporary' in value && value.temporary))
    if (leavingTemp && (temporary.length || composed || files.length || partial || s.system || s.vcs) &&
        !await ask(t('Esta conversa temporária e seu rascunho serão perdidos.','This temporary chat and draft will be lost.','Se perderán el chat temporal y el borrador.'),t('Descartar e sair','Discard and leave','Descartar y salir'),t('Sair da conversa?','Leave chat?','¿Salir del chat?'))) return
    if (failed && !chat.temporary && (composed || files.length || partial || chat.turns.length || s.system || s.vcs) &&
        !await ask(t('A gravação falhou. Sair pode perder alterações. Continuar?','Could not save. Leaving may lose changes. Continue?','Error al guardar. Si sales, puedes perder cambios. ¿Continuar?'))) return
    if (direct) {
      if (leavingTemp && value.temporary) {setTemporary([]);tempDrafts.current.clear()}
      switchChat(tempDrafts.current.get(value.id) ?? empty(value),location,swapping)
      if(fresh && (initialDraft || value.folder || value.settings.vcs)) {
        // A new assistant or project chat should survive a reload before typing.
        setChat({...value})
        setDraft(initialDraft)
      }
      return
    }
    const beforeRead=revision.current
    hold(true)
    try {
      const state = await db?.visit(value.id)
      if(beforeRead!==revision.current || pendingWrite.current){
        close()
        setNotice(t('A conversa mudou durante a abertura. Selecione novamente.','Chat changed while opening. Please select it again.','La conversación cambió al abrirla. Selecciónala otra vez.'))
      } else if (state) switchChat(state,location,swapping)
      else { close(); setError(t('Conversa indisponível. Atualize o histórico.','Chat unavailable. Refresh history.','Chat no disponible. Actualiza el historial.')) }
    } catch { close(); setError(t('Não foi possível abrir esta conversa.','Could not open this chat.','No se pudo abrir este chat.')) }
    finally { hold(false) }
  }
  async function showReference(value: HistoryEntry) {
    if (value.id === chat.id || moving) return
    setMoving(true)
    try {
      const full = value.temporary ? temporary.find(c => c.id === value.id) : (await db?.read(value.id))?.chat
      if (!full) throw new Error(t('Conversa indisponível.','Chat unavailable.','Chat no disponible.'))
      compare(full)
    } catch { setError(t('Não foi possível abrir a comparação.','Could not open the comparison.','No se pudo abrir la comparación.')) }
    finally { close(); setDrawer(false); setMoving(false) }
  }
  async function canBranch() {
    if (pendingWrite.current) {
      setNotice(t('Aguarde o salvamento antes de criar uma versão.','Wait until saving finishes to create a version.','Espera a que se guarde antes de crear una versión.'))
      return false
    }
    return !failed || chat.temporary || ask(t('O original pode ter alterações sem salvar. Criar outra versão mesmo assim?','The original may have unsaved changes. Create another version anyway?','El original puede tener cambios sin guardar. ¿Crear otra versión de todas formas?'))
  }
  async function activate(version: Conversation) {
    if (!await canBranch()) return
    setJump(undefined); resetPage(); close(); pendingEnd.current = true
    setError(''); setDrawer(false); setPopup(undefined)
    compare(undefined)
    setPartial(undefined)
    save(version)
    showVariant(undefined)
    setNotice(version.branch?.change==='answer'
      ?t('Versão salva. Use as setas para alternar.','Version saved. Use the arrows to switch.','Versión guardada. Usa las flechas para cambiar.')
      :t('Ramo criado.','Branch created.','Rama creada.'))
    requestAnimationFrame(() => textarea.current?.focus())
  }
  async function resend(index: number, prompt: Message, fresh = false, retry = false) {
    if (!await canBranch()) return
    const version = revisionBranch(chat,index,retry ? t('Nova resposta','New response','Nueva respuesta') : t('Pergunta editada','Edited question','Pregunta editada'),retry?'answer':'prompt',fresh ? 0 : index)
    const prior=chat.turns[index]
    if(!retry){
      const plan=prepare(version.turns,s,prompt,ceiling)
      if(!ready || plan.needsChoice || plan.tooLarge || (prompt.files?.some(f=>f.mask) && !model.picture)){
        const message=!ready?t('Conecte o modelo antes de enviar.','Connect the model before sending.','Conecta el modelo antes de enviar.')
          :prompt.files?.some(f=>f.mask) && !model.picture?t('Selecione um modelo de imagem.','Select an image model.','Selecciona un modelo de imagen.')
          :t('A edição excede o contexto disponível. Reduza o texto ou envie sem histórico.','Edit exceeds the context window. Shorten it or send without history.','La edición supera el contexto. Acorta el texto o envía sin historial.')
        return message
      }
    }
    close(); compare(undefined); setJump(undefined); resetPage(); showVariant(undefined)
    const size=prior.quoteSize && prompt.text.startsWith(prior.prompt.text.slice(0,prior.quoteSize))?prior.quoteSize:undefined
    void send({ version, prompt, size })
  }
  function action(turn: Turn, kind: Action) {
    const index = chat.turns.indexOf(turn)
    if (live || reading || index < 0) return
    if (kind === 'favoritePrompt' || kind === 'favoriteAnswer') {
      const turns = chat.turns.slice()
      turns[index] = { ...turn, [kind]: !turn[kind] }
      save({ ...chat, turns })
    } else if (kind === 'fork') branchHere(index)
    else if (kind === 'retry') resend(index,turn.prompt,false,true)
    else {
      setTarget({ index, side: kind === 'editPrompt' ? 'prompt' : 'answer' })
      open('revision')
    }
  }
  function branchHere(index:number) {
    const branch=fork(chat,index,t('Ramo','Branch','Rama'),index+1,true)
    const labels=new Set(chat.temporary?temporary.map(title):recent.map(c=>c.label))
    const label=branch.name
    for(let n=2;labels.has(branch.name!);n++)branch.name=label+' ('+n+')'
    return activate(branch)
  }
  // Keep the transcript memoized while typing without closing over a stale draft.
  const visitRecent=useHandler((row:Recent)=>{
    if(row.id===chat.id && !conflict){setDrawer(false);return}
    void visit(row)
  })
  const switcher = useMemo(() => chatSwitcher(), [])
  useLayoutEffect(() => {
    switcher?.update({
      account: suffix, active: chat.id, recent, metadata: groups.metadata, language,
      blocked: space!=='chat' || !!live || reading || moving || !!panel,
      available: () => !document.hidden && !controller.current && !document.querySelector('dialog[open]'),
      visit: visitRecent, fallback: () => open('history')
    })
  })
  useLayoutEffect(() => switcher?.dispose, [switcher])
  const act=useHandler(action)
  function toggleTemporary() {
    void visit(conversation(defaults, !chat.temporary),undefined,false,true)
  }
  const [managed,manage]=useState<(HistoryEntry & {displayTitle:string,displayBranch:boolean})>()
  const multi=!!managed && groups.multiple(managed.id)
  const managedDate=managed && new Date(managed.updated).toLocaleString(locale(),{dateStyle:'medium',timeStyle:'short'})
  const suggestion=useMemo(()=>managed ? topic(managed.turns) : undefined,[managed])
  const renameInput=useRef<HTMLInputElement>(null)
  const manageRecent=useHandler(async (row:Recent)=>{
    if(!db || moving || live || failed)return
    setMoving(true)
    try{
      if(pendingWrite.current && !await pendingWrite.current)throw new WorkspaceConflict()
      const entry=row.id===chat.id?chat:await db.card(row.id)
      if(!entry)throw new WorkspaceConflict()
      const source=groups.metadata(row.id)
      const shared=source && source.id!==row.id ? await db.card(source.id) : entry
      manage({...entry,starred:row.starred,displayTitle:row.label,displayBranch:row.branch,name:shared.name,folder:shared.folder,
        autoTitle:!shared.name && entry.turns.length && !isPlaceholder(row.label) ? row.label : automaticTitle(shared)??automaticTitle(entry)})
      open('manage')
    }catch{setError(t('Reabra o histórico para atualizar esta conversa.','Reopen history to refresh this chat.','Vuelve a abrir el historial.'))}
    finally{setMoving(false)}
  })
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
      setError(error instanceof WorkspaceConflict ? t('Outra aba mudou esta conversa. Reabra o histórico antes de excluir.','Another tab changed this chat. Reopen history before deleting.','Otra pestaña modificó el chat. Abre el historial de nuevo antes de eliminarlo.') :
        t('Não foi possível excluir a conversa.','Could not delete the chat.','No se pudo eliminar el chat.'))
      close()
    }
    finally { setMoving(false) }
  }
  async function attach(input: File[]) {
    if (reading || live || !input.length) return
    setError('')
    const audio=input.filter(file=>file.type.startsWith('audio/') || /\.(wav|mp3|m4a|webm|ogg|flac|mpga)$/i.test(file.name))
    if(audio.length){
      if(input.length!==1)return setError(t('Abra um áudio de cada vez.','Open one audio file at a time.','Abre un audio a la vez.'))
      return openVoice('gpt-transcribe',audio[0])
    }
    if (input.reduce((sum, f) => sum + f.size, 0) > 16 * 1024 * 1024) {
      setError(t('Selecione até 16 MB por vez.','Select up to 16 MB at a time.','Selecciona hasta 16 MB a la vez.')); return
    }
    setReading(true)
    try {
      const added = await Promise.all(input.map(readFile))
      setFiles(previous => [...previous, ...added])
    }
    catch (e) { setError(e instanceof TypeError ? t('Salve o texto em UTF-8 e tente novamente.','Save the text as UTF-8 and try again.','Guarda el texto en UTF-8 e inténtalo de nuevo.') : (e as Error).message) }
    finally { setReading(false); textarea.current?.focus() }
  }

  async function send(change?: { version: Conversation, prompt: Message, size?:number },references?:Attachment[]) {
    if (controller.current || reading) return
    const s=change?chat.settings:outbound
    const base = change?.version ?? chat
    const prompt: Message = change?.prompt ?? { role: 'user', text: composed, files:references?.length?[...files,...references]:files }
    if (!prompt.text.trim() && !prompt.files?.length) { textarea.current?.focus(); return }
    if(!change && references===undefined && s.vcs?.retrieve && !s.vcs.automatic && prompt.text.trim() && !model.picture) {
      open('references')
      return
    }
    const turns = base.turns
    let plan = prepare(turns, s, prompt, ceiling)
    if (plan.needsChoice || plan.tooLarge) {
      manageContext(plan.needsChoice
        ? t('O próximo envio excede a margem de entrada. Escolha como continuar e envie de novo. Seu rascunho foi mantido.','The next message exceeds the input budget. Choose how to continue and send again. Your draft was kept.','El envío supera el límite de entrada. Elige cómo continuar y vuelve a enviar. Se conservó el borrador.')
        : t('O pedido e os itens obrigatórios não cabem. Reduza o texto ou os anexos, ou desafixe mensagens antes de enviar.','The request and required items do not fit. Shorten the text, reduce attachments or unpin messages before sending.','La solicitud y los elementos obligatorios no caben. Reduce el texto o los adjuntos, o desfija mensajes antes de enviar.'))
      return
    }
    if(prompt.files?.some(f=>f.mask) && !model.picture) {open('image'); return}
    if (!ready) { open(s.provider==='studio'?'studio':'keys'); return }
    setJump(undefined); setPage(0)
    const abort = new AbortController()
    controller.current = abort
    pendingEnd.current = false
    const start = performance.now()
    const meter = textMeter()
    let answer = newAnswer(s.model)
    const quoteSize=change?change.size:prefix.length
    const parts=splitCitation(prompt.text,quoteSize)
    const makeTurn=():Turn=>({prompt,answer,...(parts.citation?{quoteSize}:{})})
    const snapshot=()=>({turn:makeTurn(),tokens:plan.tokens+meter.tokens(),omitted:plan.omitted})
    const frames=streamFrame(snapshot())
    const show=()=>frames.publish(snapshot())
    setLive({start,average:meter.average,revision:change?.version,original:parts.text,
      citation:parts.citation,initial:frames.read().turn,frame:frames})
    setError(''); setPopup(undefined); announce(t('Gerando resposta','Generating response','Generando respuesta'))
    if(!change){setCitation(''); setDraft(''); setFiles([])}
    finishUpload.current?.()
    const finish=replyTask(nativeApp)
    activeTask.current=finish
    if(nativeApp && !finish)setNotice(t('Mantenha o Lume aberto para concluir a resposta.','Keep Lume open to finish the reply.','Mantén Lume abierto hasta terminar la respuesta.'))
    const checkpoint=base.temporary?undefined:checkpoints(text=>{
      flushSync(()=>change?setRevisionText(text):setPartial(joinDraft(partial ?? '',text)))
    })
    let complete=false
    let frame = 0
    try {
      const workshop=s.vcs && !model.picture?await import('./vcs/automation.ts'):undefined
      if(workshop && s.vcs?.automatic && s.vcs.retrieve && references===undefined) {
        const found=await workshop.references(suffix,s,prompt.text,abort.signal,plan.inputRoom,plan.remainingBytes)
        abort.signal.throwIfAborted()
        answer={...answer,activities:[...new Set(found.files.map(f=>t('Referência · ','Reference · ','Referencia · ')+f.name)),...found.notes]}
        plan=prepare(turns,s,{...prompt,files:[...prompt.files??[],...found.files]},ceiling)
        if(plan.tooLarge || plan.needsChoice)throw Error(t('Limite de contexto. Reduza os documentos ou use Revisar no VCS.','Context limit. Reduce documents or use Review in the VCS.','Límite de contexto. Reduce los documentos o usa Revisar en el VCS.'))
        show()
      }
      const request={...s,system:plan.system,messages:[...plan.messages,plan.prompt]}
      if(!change && once)setNextTools(undefined)
      const stream=workshop?workshop.runVcs(request,suffix,abort.signal):reply(request,abort.signal)
      for await (const event of stream) {
        abort.signal.throwIfAborted()
        const ms = performance.now() - start
        if(event.type==='quota'){setQuota({...event,model:s.model,time:Date.now()});continue}
        if (event.type === 'text') meter.add(event.delta,ms)
        if(event.type==='image' && prompt.files?.[0]?.mask && s.picture?.preserve!==false) {
          event.file=await preserveOutside(prompt.files[0],event.file)
          abort.signal.throwIfAborted()
        }
        answer = applyEvent(answer, event, ms)
        if(event.type==='text')checkpoint?.update(answer.text,ms)
        if (!frame) frame = requestAnimationFrame(() => { frame = 0; show() })
      }
      abort.signal.throwIfAborted()
      const elapsed=performance.now()-start
      if(answer.stage)answer=applyEvent(answer,{type:'done'},elapsed)
      answer = { ...answer, ...meter.finish(answer), elapsed,
        inputBasis:inputBasis(plan,s,prompt,answer) }
      announce(t('Resposta concluída','Response complete','Respuesta completada'))
      complete=true
    } catch (e) {
      announce('')
      const msg = e instanceof TypeError ? t('Conexão interrompida. Verifique sua rede.','Connection interrupted. Check your network.','Conexión interrumpida. Comprueba tu red.') : (e as Error).message
      if (abort.signal.aborted) setNotice(t('Resposta cancelada.','Response canceled.','Respuesta cancelada.'))
      else {
        setError(msg)
        if (/limite de contexto|recusou o tamanho|pedido muito grande/i.test(msg)) {
          if (turns.length) setRejected({ chat: base.id, model: s.model, ceiling: Math.max(1, Math.floor(plan.tokens * .75)) })
          manageContext(t('O provedor recusou o tamanho do pedido. Reduza o histórico ou os anexos antes de reenviar.','Request too large for the provider. Reduce history or attachments and try again.','Solicitud demasiado grande para el proveedor. Reduce el historial o los archivos adjuntos e inténtalo de nuevo.'))
        } else if (/chave/i.test(msg)) {
          void checkKeys()
          open(s.provider==='studio'?'studio':'keys')
        }
      }
    } finally {
      meter.dispose()
      checkpoint?.dispose()
      cancelAnimationFrame(frame)
      controller.current = null
      // A minimized WebView may not get another animation frame. Start the
      // final transaction now and keep the native task until it settles.
      flushSync(()=>{
        if(complete){
          beforeAppend(base)
          // A completed retry can already contain the whole saved fragment.
          setPartial(change ? partial : !partial?.trim() || answer.text.startsWith(partial) ? undefined : partial)
          const turn=makeTurn()
          completed(turn)
          const next=stableTopic({ ...base, updated: Date.now(), turns: [...turns, turn], usageValid: true })
          if(account && !next.temporary)completedChat.current=next
          save(next)
        }else if(change){
          setPartial(joinDraft(partial ?? '',answer.text.trim() ? answer.text : '') || undefined)
          if(prompt.text!==chat.turns[change.version.branch!.at]?.prompt.text){
            setDraft(next=>joinDraft(prompt.text,next))
          }
        }else{
          setPartial(joinDraft(partial ?? '',answer.text.trim() ? answer.text : '') || undefined)
          setCitation(parts.citation); setDraft(next=>joinDraft(parts.text,next)); setFiles(prompt.files ?? [])
        }
        setRevisionText('')
        setLive(undefined)
      })
      if(finish || (complete && account && !base.temporary)){
        const saved=await pendingWrite.current
        const ok=!!saved && complete && !base.temporary
        if(finish && activeTask.current===finish){
          activeTask.current=undefined
          if(ok && account && navigator.onLine){
            // Retain the native host for the upload, not for optional exports.
            const release=()=>{
              clearTimeout(timer)
              finishUpload.current=undefined
              finish(true)
            }
            const timer=window.setTimeout(release,45000)
            finishUpload.current=release
          }else finish(ok)
        }
        if(ok && account)watcher.current?.completed()
      }
      requestAnimationFrame(() => {
        if(document.activeElement===document.body && !document.querySelector('dialog[open]') &&
          window.getSelection()?.isCollapsed!==false)textarea.current?.focus()
      })
    }
  }
  async function checkKeys() {
    const id=++keyCheck.current
    try {
      const available=await keys()
      if(keyCheck.current===id) setAccess(available)
    } catch {
      if(keyCheck.current===id) setNotice(t('Falha ao verificar as chaves. Tentaremos ao reconectar.','Could not check keys. Retrying on reconnect.','No se pudieron verificar las claves. Se reintentará al reconectar.'))
    }
  }
  useKeyEvents(useHandler(checkKeys),keyCheck)
  useEffect(() => {
    if (!db || (panel !== 'history' && panel !== 'projects' && panel !== 'tree') || (panel === 'tree' && chat.temporary)) return
    let cancelled = false
    void db.list().then(chats => {
      if (!cancelled) { setList(chats); setListReady(true) }
    }).catch(() => {
      if (!cancelled) { setError(t('Histórico indisponível neste navegador.','History unavailable in this browser.','Historial no disponible en este navegador.')); close() }
    })
    return () => { cancelled = true }
  }, [db,panel,chat.temporary,libraryRevision])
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
      if (space!=='chat' || panel || moving || e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return
      if (e.key === 'Escape') {
        if (popup) document.querySelector<HTMLButtonElement>('[data-popup] > button[aria-expanded="true"]')?.focus()
        setPopup(undefined); setDrawer(false)
      }
      if (e.repeat) return
      if ((e.ctrlKey || e.metaKey) && e.key==='.' && !e.altKey && !live && !reading) {
        e.preventDefault(); open('commands')
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === '/' || e.code === 'Slash') && !live && !reading) {
        e.preventDefault(); open('prompts')
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !live && !reading) {
        e.preventDefault()
        if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) switcher ? switcher.open() : open('quickSwitch')
        else open('history')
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
  }, [space, panel, popup, live !== undefined, reading, moving, switcher, chat.id])
  useEditorSize(textarea)
  useLayoutEffect(()=>{
    if (textarea.current) resizeEditor(textarea.current)
  }, [draft,citation,look.font,look.handles])
  useLayoutEffect(() => {
    const view = log.current
    if (!view) return
    const scroll = () => {
      if (pendingEnd.current && view.querySelector('[data-turn-index]')) {
        pendingEnd.current = false
        view.scrollTop = view.scrollHeight
      }
      setAway(view.scrollHeight - view.clientHeight - view.scrollTop > 90)
    }
    const observer = new ResizeObserver(scroll)
    observer.observe(view.firstElementChild!)
    observer.observe(view)
    view.addEventListener('scroll', scroll)
    scroll()
    return () => {
      observer.disconnect()
      view.removeEventListener('scroll', scroll)
    }
  }, [blank, chat.id, page])

  const syncBlocked=!!prompts.dialog || !!panel && !['account','history','tree'].includes(panel)
  async function refresh(probe=false) {
    if (!db || !account) return
    if (account.web && account.expires<=Date.now()) {
      if(!probe)queued.current='sync'
      void renewal.current?.restore()
      return
    }
    // A suspended WebView can miss the online event. A local save must
    // still force a merge even if Drive's version has not changed.
    if(queued.current==='sync') probe=false
    if (!navigator.onLine) {
      if(!probe) {
        queued.current='sync'
        syncProblem(t('Sem conexão. Sincronização pendente.','Offline. Sync pending.','Sin conexión. Sincronización pendiente.'))
      }
      return
    }
    if (running.current || failed || chat.temporary || syncBlocked || live || reading || moving || writing) {
      if(!probe) queued.current = 'sync'
      else if(!running.current) queued.current ??= 'probe'
      return
    }
    if(probe) {
      if(checkingDrive.current || queued.current) return
      checkingDrive.current=true
      try {
        // Re-evaluate the current editor and draft after awaiting Drive metadata.
        if(await remoteChanged(account) && !running.current && !document.hidden) void refreshRef.current()
      } catch {
        if(!running.current) syncProblem(t('Falha ao consultar o Drive. Verifique a conexão e a conta.','Could not check Drive. Check your connection and account.','No se pudo consultar Drive. Revisa la conexión y la cuenta.'))
      } finally { checkingDrive.current=false }
      return
    }
    queued.current = undefined
    running.current = true
    setSyncing(true)
    const atStart = revision.current
    try {
      const release=finishUpload.current
      const result = await sync(db,account,localStorage,async (changes,count,code)=>{
        if(release && release===finishUpload.current)release()
        setSyncSummary(old=>old?.count===count && old.code===code ? old : {count,code})
        if(changes.size)reloadLibrary(v=>v+1)
        const fresh = await db.recent()
        if (atStart === revision.current) {
          setRecent(fresh)
          if (changes.has(chat.id)) {
            const value = changes.get(chat.id)
            if (!value) switchChat(empty(conversation(defaults)),undefined,false,true)
            else {
              // Refresh the local revision before the next edit.
              setMoving(true)
              const state = await db.read(chat.id)
              if (state && atStart === revision.current) {
                last.current = {...state,pending:false}
                setChat(state.chat); setCitation(state.citation??''); setDraft(state.text); setFiles(state.files); setPartial(state.partial)
                setJump(undefined); resetPage()
              }
              setMoving(false)
            }
          }
        } else {
          // A draft typed during the network request must not postpone the
          // arrival of other chats until the next remote revision.
          setRecent(old=>{
            const active=last.current.chat.id
            return [...old.filter(row=>row.id===active),...fresh.filter(row=>row.id!==active)]
          })
          // Navigation and private drafts also advance revision. Only actual
          // writes schedule another upload, via their own save callbacks.
        }
      })
      window.dispatchEvent(new Event('lume-synced'))
      if(result.profileChanged) {
        setFolders(JSON.parse(preference(folderKey)??'[]'))
        setLight(preference('theme'+suffix)==='light')
        setEnter(preference('enter'+suffix)!=='false')
        pinSide(preference('sidebar.1'+suffix)!=='false')
        if(panelRef.current!=='personal') previewLook(appearance(preference('appearance.1'+suffix)))
        const restored=readDefaults(suffix)
        setDefaults(restored)
        if(atStart===revision.current && !chat.turns.length && !composed && !files.length && !s.system && !s.vcs && JSON.stringify(s)===JSON.stringify(defaults))
          setChat({...chat,settings:{...restored}})
      }
      setSyncIssue(!!result.warning)
      setSyncState(result.warning || t('Sincronizado às ','Synced at ','Sincronizado a las ') + new Date().toLocaleTimeString(locale()) +
        (result.jsonWrites==null ? '' : result.jsonWrites===0
          ? t(' · JSON em dia',' · JSON up to date',' · JSON al día')
          : t(' · Arquivos JSON atualizados',' · JSON files updated',' · Archivos JSON actualizados')+' ('+result.jsonWrites+')') +
        (result.deskImports ? ' · Work / Code +'+result.deskImports : '') +
        (result.copies ? t(' · Outra versão preservada',' · Another version preserved',' · Otra versión conservada') : ''))
    } catch(error) {
      setMoving(false)
      syncProblem(error instanceof Error && error.constructor===Error ? error.message : t('Não foi possível sincronizar. Tente de novo.','Could not sync. Try again.','No se pudo sincronizar. Inténtalo de nuevo.'))
    } finally { running.current=false; setSyncing(false) }
  }
  const refreshRef = useRef(refresh)
  useLayoutEffect(()=>{refreshRef.current=refresh})
  useEffect(()=>{
    if (queued.current && !syncing && !live && !reading && !writing && !moving && !failed && !chat.temporary && !syncBlocked) {
      const mode=queued.current
      queued.current=undefined
      if(mode==='sync' || !document.hidden) void refreshRef.current(mode==='probe')
    }
  },[syncing,live,reading,writing,moving,failed,chat.temporary,panel,syncBlocked])
  useDriveEvents(account,renewal,watcher,refreshRef,setSyncIssue,useHandler(syncProblem))
  useEffect(()=>{if(syncTick)watcher.current?.schedule()},[syncTick])
  useEffect(()=>{
    if(!account)return
    function saved(e:Event){
      if((e as CustomEvent<string>).detail===suffix)watcher.current?.schedule(1100)
    }
    window.addEventListener('lume-desks',saved)
    return ()=>window.removeEventListener('lume-desks',saved)
  },[account,suffix])

  const blocked = !!live || reading || moving
  // Navigation already blocks interactions. Keep memoized rows intact
  // until the next chat arrives. Older WebViews still need disabled buttons.
  const rowsBlocked=!!live || reading || (moving && !('inert' in HTMLElement.prototype))
  useLayoutEffect(()=>{
    navigation.current++
    showVariant(undefined)
  },[chat.id,page,!!live])
  function arrow(slot:number,side:Location['side']){
    const bar=side==='prompt'?'.prompt-actions':'.answer-foot'
    return log.current?.querySelector<HTMLElement>('[data-turn-index="'+slot+'"] '+bar+' .version-arrows')
  }
  useLayoutEffect(()=>{
    const mark=anchor.current
    anchor.current=undefined
    if(!mark || !log.current)return
    const node=arrow(mark.slot,mark.side)
    if(!node)return
    log.current.scrollTop+=node.getBoundingClientRect().top-mark.top
    node.focus({preventScroll:true})
  },[variant])
  async function goVersion(slot:number,to?:VersionTarget){
    if(blocked || !history[slot])return
    const seq=++navigation.current
    const returning=!to || (to.id===chat.id && to.index===slot)
    try{
      const turn=returning?history[slot]:chat.temporary?temporary.find(c=>c.id===to.id)?.turns[to.index]:await db?.previewTurn(to.id,to.index)
      if(seq!==navigation.current)return
      if(!turn)throw Error()
      const side=to?.side??shown?.to.side??'answer'
      const node=arrow(slot,side)
      if(node)anchor.current={slot,side,top:node.getBoundingClientRect().top}
      pendingEnd.current=false
      setJump(undefined)
      showVariant(returning?undefined:{slot,origin:history[slot],to,turn})
    }catch{
      if(seq===navigation.current)setError(t('Versão indisponível. Reabra o histórico.','Version unavailable. Reopen history.','Versión no disponible. Abre el historial.'))
    }
  }
  function openVariant(){
    if(!shown||blocked)return
    const {to}=shown
    const row=(chat.temporary?temporary:allRecent).find(c=>c.id===to.id)
    if(row)void visit(row,{index:to.index,side:to.side,version:true})
  }
  const selectVersion=useHandler(goVersion)
  const swipeHandlers=useSwipes({
    enabled:space==='chat' && look.swipes && !panel && !popup && !moving, mobile, drawer, chatId:chat.id,
    onSwipe:(zone,direction,index)=>{
      if(zone==='drawer'){setDrawer(false);return}
      if(zone==='menu'){setDrawer(true);return}
      if(blocked)return
      if(zone==='search'){open('history');return}
      const turn=history[index]
      if(!turn)return
      const step=steps[index-firstIndex]?.[zone]
      if(step){
        const target=direction==='left'?step.next:step.previous
        if(target)void goVersion(index,target)
      }else if(shown?.slot===index)return
      else if(direction==='left')action(turn,zone==='prompt'?'editPrompt':'editAnswer')
      else if(zone==='answer' && !citation && !model.picture)quote(turn.answer.text)
    }
  })
  async function openCopy(copy:{title:string,turns:{prompt:string,answer:string}[]}) {
    if (!db || blocked || running.current || pendingWrite.current || failed || chat.temporary || panelRef.current!=='account')
      throw Error(t('Aguarde o salvamento e tente de novo.','Wait for saving to finish and try again.','Espera a que se guarde y vuelve a intentar.'))
    // Only import text. A copy cannot supply IDs, model settings, VCS or tool grants.
    const value=conversation(chatDefaults(defaults))
    value.name=(t('Cópia','Copy','Copia')+(copy.title ? ' · '+copy.title : '')).slice(0,180).replace(/[\uD800-\uDBFF]$/,'')
    value.turns=copy.turns.map(({prompt,answer})=>({
      prompt:{role:'user',text:prompt}, answer:{...newAnswer(''),text:answer},
    }))
    const state=empty(value)
    setMoving(true)
    try {
      await db.save(state)
      setRecentState(old=>updateRecent(old,value.id,summarize(state)))
      if (account) tick(n=>n+1)
      if (panelRef.current==='account') switchChat(state)
    } finally { setMoving(false) }
  }
  const newChat = () => void visit(conversation(defaults),undefined,false,true)
  const activeTools = once || s.pro || s.web || s.code || s.image || !['auto', 'none'].includes(s.effort)
  const openAccount = () => {
    if(!db || failed || writing || chat.temporary) {
      setDrawer(false)
      setError(chat.temporary?t('Saia da conversa temporária para abrir sua conta.','Leave the temporary chat to access your account.','Sal del chat temporal para acceder a tu cuenta.'):writing?t('Aguarde o fim do salvamento.','Wait until saving finishes.','Espera a que termine el guardado.'):t('Ative o armazenamento local para conectar sua conta.','Enable local storage to connect your account.','Activa el almacenamiento local para conectar tu cuenta.'))
      return
    }
    open('account')
  }
  const closeSide = () => setDrawer(false)
  const theme = () => { setLight(!light); remember('theme', light ? 'dark' : 'light') }

  return <ResizeEnabled value={look.handles}><div inert={busy || locked} aria-busy={openingChat || undefined} style={themeStyle(look)} data-stats={look.stats} data-bubbles={look.bubbles}
    data-swipes={look.swipes} {...swipeHandlers}
    data-drawer={drawer} data-tools={look.tools} data-motion={animate} data-handles={look.handles} data-dense={look.dense} className={'app' + (light ? ' light' : '') + (side || mobile ? ' expanded' : '') + (reference ? ' split' : '')}
    onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); if (space==='chat' && !panel && !blocked) setDrag(true) } }}
    onDrop={e => { e.preventDefault(); setDrag(false); if (space==='chat' && !panel) void attach([...e.dataTransfer.files]) }}>
    {mobile && <button inert={!drawer} className="shade" aria-label={t('Recolher menu','Close menu','Cerrar menú')} onClick={closeSide}/>}
    <aside inert={space!=='chat' || (mobile && !drawer)} className="rail" aria-label={t('Barra lateral','Sidebar','Barra lateral')}>
      <IconButton className="rail-toggle" label={side ? t('Recolher barra lateral','Collapse sidebar','Contraer barra lateral') : t('Expandir barra lateral','Expand sidebar','Expandir barra lateral')} aria-expanded={side} onClick={toggleSide}>
        <span><img src="./lume.svg" alt="" width="24" height="24"/>Lume</span>{side ? <PanelLeft/> : <Menu/>}
      </IconButton>
      <nav className="lume-modes" aria-label={t('Modo','Mode','Modo')}>
        {side&&<button aria-pressed="true" onClick={()=>setDrawer(false)}>Chat</button>}
        {(['work','code'] as const).map(item=><button key={item} disabled={blocked} onClick={()=>{
          setDrawer(false);setPopup(undefined);setSpace(item)
        }}>{item==='work'?'Work':'Code'}</button>)}
      </nav>
      <IconButton className="new" disabled={blocked} label={t('Nova conversa','New chat','Nuevo chat')} onClick={newChat}><Plus/><span>{t('Nova conversa','New chat','Nuevo chat')}</span></IconButton>
      <IconButton label={t('Histórico (Ctrl + K)','History (Ctrl + K)','Historial (Ctrl + K)')} disabled={blocked} onClick={() => open('history')}><Search/><span>{t('Buscar conversas','Search chats','Buscar chats')}</span><kbd>Ctrl K</kbd></IconButton>
      <IconButton label={t('Projetos','Projects','Proyectos')} disabled={blocked} onClick={()=>open('projects')}><FolderKanban/><span>{t('Projetos','Projects','Proyectos')}</span></IconButton>
      <IconButton label={t('VCS e extensões','VCS & extensions','VCS y extensiones')} disabled={blocked} onClick={()=>open('workshop')}><Blocks/><span>{t('VCS e extensões','VCS & extensions','VCS y extensiones')}</span></IconButton>
      <IconButton label={t('Modo Teste','Test Mode','Modo de prueba')} disabled={blocked} onClick={()=>open('lab')}><FlaskConical/><span>{t('Modo Teste','Test Mode','Modo de prueba')}</span></IconButton>
      <IconButton label={t('Conversa temporária','Temporary chat','Chat temporal')} disabled={blocked} aria-pressed={chat.temporary} onClick={toggleTemporary}>
        <MessageCircleDashed/><span>{t('Temporária','Temporary','Temporal')}</span>
      </IconButton>
      {(!!history.length || chat.branch) && <div className="chat-nav" role="group" aria-label={t('Ações da conversa','Chat actions','Acciones del chat')}>
        {!!history.length && <IconButton label={t('Nesta conversa','In this chat','En este chat')} disabled={blocked} onClick={() => open('outline')}><ListTree/><span>{t('Índice','Outline','Índice')}</span></IconButton>}
        <IconButton label={t('Ramificações','Branches','Ramificaciones')} disabled={blocked} onClick={() => open('tree')}><GitBranch/><span>{t('Ramos','Branches','Ramas')}</span></IconButton>
        {!!history.length && <IconButton label={t('Exportar conversa','Export chat','Exportar chat')} onClick={() => open('export')}><Download/><span>{t('Exportar','Export','Exportar')}</span></IconButton>}
      </div>}
      <div className="recents">
        {(side || mobile) && <>
          <div className="recent-head">
            <label className="recent-filter" data-filtered={recentFilter!=='all'}>
              <select value={recentFilter} aria-label={t('Filtrar conversas','Filter chats','Filtrar chats')} onChange={e=>{
                const value=e.currentTarget.value
                if(value==='all'||value==='starred'||value==='drafts'||value==='branches'){
                  filterRecent(value)
                  e.currentTarget.closest('.recents')?.scrollTo(0,0)
                }
              }}>
                {Object.entries(recentFilters).map(([key,label])=><option value={key} key={key}>{label()}</option>)}
              </select>
              <ChevronDown aria-hidden size={14}/>
            </label>
            {recentFilter!=='all' && <IconButton label={t('Mostrar todas as conversas','Show all chats','Mostrar todos los chats')} onClick={()=>filterRecent('all')}><X/></IconButton>}
            <span className="space"/>
            <IconButton label={t('Alternar conversa (Ctrl + Shift + K)','Switch chat (Ctrl + Shift + K)','Cambiar de chat (Ctrl + Shift + K)')}
              aria-keyshortcuts="Control+Shift+K" aria-haspopup="dialog" disabled={blocked} onClick={switcher?.open??(()=>open('quickSwitch'))}>
              <ArrowLeftRight size={15}/>
            </IconButton>
            <IconButton label={previews?t('Ocultar início das conversas','Hide chat previews','Ocultar inicio de los chats'):t('Mostrar início das conversas','Show chat previews','Mostrar inicio de los chats')} aria-pressed={previews} onClick={()=>{
              if(remember('openings.1',String(!previews)))showPreviews(!previews)
            }}><TextQuote size={15}/></IconButton>
            <IconButton label={t('Mensagens favoritas','Starred messages','Mensajes favoritos')} disabled={blocked} onClick={() => {
              setOnlyStars(true); open('history')
            }}><Star size={15}/></IconButton>
          </div>
          {!filtered.length && <small role="status">{recentFilter==='all'
            ?t('Seus chats aparecerão aqui.','Your chats will appear here.','Tus chats aparecerán aquí.')
            :t('Nenhuma conversa neste filtro.','No chats match this filter.','No hay chats con este filtro.')}</small>}
          <RecentList rows={filtered} limit={recentLimit} previews={previews} active={chat.id} blocked={rowsBlocked} language={language} visit={visitRecent} manage={manageRecent}/>
          {filtered.length > recentLimit && <button onClick={() => setRecentLimit(n=>n+40)}>{t('Mostrar mais','Show more','Mostrar más')}</button>}
        </>}
      </div>
      <IconButton label={t('Comandos','Commands','Comandos')} className="commands-launch" aria-keyshortcuts="Control+. Meta+." disabled={blocked} onClick={()=>open('commands')}>
        <Command/><span>{t('Comandos','Commands','Comandos')}</span><kbd>Ctrl .</kbd>
      </IconButton>
      {!nativeApp && <DownloadLume choose={()=>open('download')}/>}
      <div className="rail-controls" role="group" aria-label={t('Preferências','Preferences','Preferencias')}>
      <IconButton label={t('Chaves de API','API keys','Claves de API')} className={access[s.provider] ? 'connected' : ''} disabled={!!live} onClick={() => open('keys')}><KeyRound/><span>{t('Chaves de API','API keys','Claves de API')}</span></IconButton>
      <IconButton label={t('Personalizar','Customize','Personalizar')} onClick={()=>open('personal')}><Palette/><span>{t('Personalizar','Customize','Personalizar')}</span></IconButton>
      {resizeToggle}
      <IconButton label={light ? t('Tema escuro','Dark theme','Tema oscuro') : t('Tema claro','Light theme','Tema claro')} onClick={theme}>{light ? <Moon/> : <Sun/>}<span>{light ? t('Tema escuro','Dark theme','Tema oscuro') : t('Tema claro','Light theme','Tema claro')}</span></IconButton>
      <IconButton label={t('Configurações','Settings','Configuración')} disabled={!!live} onClick={() => open('settings')}><Settings2/><span>{t('Configurações','Settings','Configuración')}</span></IconButton>
      </div>
    </aside>
    {look.handles && mobile && <Resize part="rail" suffix={suffix}/>}
    <main inert={space!=='chat' || drawer}>
      {look.handles && side && !mobile && <Resize part="rail" suffix={suffix}/>}
      {look.handles && reference && <Resize key={reference.id} part="comparison" suffix={suffix}/>}
      <header>
        <IconButton label={t('Abrir menu','Open menu','Abrir menú')} className="mobile menu-btn" onClick={toggleSide}><Menu/></IconButton>
        {!side && <div className="brand">Lume</div>}
        <div data-popup className="anchor choose">
          <button className="model" data-hint={modelTitle(s.model)+(s.pro?' Pro':'')} aria-label={modelTitle(s.model)+(s.pro?' Pro':'')} disabled={!!live} onClick={() => toggle('models')} aria-expanded={popup === 'models'}>
            <span>{(s.provider === 'groq' || s.provider === 'openrouter') &&
              <span className="model-provider">{providers[s.provider]}</span>}{model.label.replace(/^(Groq|OpenRouter) · /,'')}{s.pro?' Pro':''}</span>
            <ChevronDown size={16}/>
          </button>
          {popup === 'models' && <div className="popup"><ModelList context={modelContext} settings={s} rates={rates} voice={openVoice} studio={()=>open('studio')} images={()=>open('image')} access={access} current={model} defaultId={defaults.model}
            select={m => selectEngine(withModel(m,s))} setDefault={m => saveDefaults(withModel(m, defaults))}/></div>}
        </div>
        <div className="space"/>
        <ContextMeter model={model} history={history} preview={preview} frame={live?.frame}
          expenses={chat.expenses} rates={rates} open={popup==='context'} toggle={()=>toggle('context')}
          costs={()=>open('costs')} manageContext={()=>manageContext()}/>
        <button className={'system-btn' + (s.system ? ' on' : '')} disabled={!!live} aria-haspopup="dialog"
          data-hint={s.system ? t('Prompt do sistema ativo','System prompt active','Prompt del sistema activo') : t('Prompt do sistema','System prompt','Prompt del sistema')}
          aria-label={t('Prompt do sistema','System prompt','Prompt del sistema')} onClick={() => open('system')}>
          <TextQuote size={18}/><span>{t('Prompt do sistema','System prompt','Prompt del sistema')}</span>
        </button>
        <IconButton label={t('Nova conversa','New chat','Nuevo chat')} className="mobile fresh" disabled={blocked} onClick={newChat}><SquarePen/></IconButton>
        <button data-problem={syncIssue || undefined} className="profile-btn" onClick={openAccount} disabled={blocked} aria-haspopup="dialog"
          aria-label={account?t('Minha conta Google','My Google account','Mi cuenta de Google'):t('Entrar com Google','Sign in with Google','Acceder con Google')} data-hint={account ? syncIssue ? syncState : t('Minha conta','My account','Mi cuenta') : t('Entrar com Google','Sign in with Google','Acceder con Google')}>
          {account?<><span className="avatar">{account.email?.slice(0,1).toUpperCase() || <Cloud size={17}/>}</span>
            <span className="account-name">{t('Minha conta','My account','Mi cuenta')}</span></>:
            <><img alt="" src={google} width="16" height="16"/><span>{t('Entrar','Sign in','Acceder')}<span className="long-login">{t(' com Google',' with Google',' con Google')}</span></span></>}
        </button>
      </header>
      {(pages || nativeApp) && <Updates web={!nativeApp} disabled={space!=='chat' || blocked || writing || failed || syncing || chat.temporary || !!panel}
        idle={blank && !composed && !files.length && !partial && !s.vcs && !s.system && !reference && !popup && !drawer && !drag}/>}
      {s.vcs && <button className="vcs-active" disabled={blocked} onClick={()=>open('workshop')}><Blocks size={14}/><span>{s.vcs.name}</span></button>}
      {chat.temporary && <div className="temporary"><MessageCircleDashed size={15}/>{t(' Temporária · sem histórico',' Temporary · no history',' Temporal · sin historial')}</div>}
      <div className={'stage ' + (blank ? 'welcome' : 'talking')}>
        {blank ? <div className="intro">{look.wave && <><Wave light={light}/>{!animate && <button className="wave-play" onClick={enableAnimations}>{t('Ativar animações','Enable animations','Activar animaciones')}</button>}</>}<h1>{look.title==='Como posso ajudar?'?t('Como posso ajudar?','How can I help?','¿Cómo puedo ayudarte?'):look.title}</h1>
          {look.quick && starters.length>0?<div className="vcs-starters" role="group" aria-label={t('Sugestões do VCS','VCS starters','Sugerencias del VCS')}>
            {starters.slice(0,4).map(text=>{
              const label=templateLabel(text,t('meu rascunho','my draft','mi borrador'))
              return <button key={text} disabled={blocked} data-hint={label} onClick={()=>prompts.prepare(text)}><span>{label}</span><ArrowUpRight size={15}/></button>
            })}
            {starters.length>4 && <button disabled={blocked} onClick={()=>open('prompts')}>{t('Ver todos','See all','Ver todos')} ({starters.length})<ChevronDown size={15}/></button>}
          </div>:look.quick && <div className="quick-start">
            <button disabled={blocked} onClick={()=>open('image')}><ImagePlus size={16}/>{t('Criar imagem','Create image','Crear imagen')}</button>
            <button disabled={blocked} onClick={()=>open('prompts')}><TextQuote size={16}/>Prompts</button>
            <button disabled={blocked} onClick={()=>open('studio')}><Server size={16}/>{t('Modelos locais','Local models','Modelos locales')}</button>
          </div>}
        </div> :
          <div className="log" role="region" aria-label={t('Mensagens','Messages','Mensajes')} tabIndex={0} key={viewKey} ref={log}>
            <div className="limit">
              <Suspense fallback={<p>{t('Carregando conversa…','Loading chat…','Cargando chat…')}</p>}>
                {(firstIndex>0 || page>0) && <div className="paging">
                  <button disabled={blocked || !firstIndex} onClick={() => { pendingEnd.current = true; setJump(undefined); setPage(page+1) }}>{t('Anteriores','Older','Anteriores')}</button>
                  <small>{firstIndex+1}–{endIndex}{t(' de ',' of ',' de ')}{history.length}</small>
                  <button disabled={blocked || !page} onClick={() => { pendingEnd.current = false; setJump(undefined); setPage(page-1) }}>{t('Recentes','Recent','Recientes')}</button>
                </div>}
                {visible.map((turn, i) =>
                  <Exchange locale={language} tools={look.tools} frame={live?.initial===turn?live.frame:undefined} average={live?.initial===turn?live.average:undefined} justCompleted={turn===completedTurn && shown?.slot!==firstIndex+i} turn={shown?.slot===firstIndex+i?shown.turn:turn}
                    openVariant={shown?.slot===firstIndex+i?openVariant:undefined} busy={rowsBlocked} quote={quote} preview={previewImage} start={live?.initial === turn ? live.start : undefined} reuse={reuse} key={(shown?.slot===firstIndex+i?shown.to.id:live?.revision?.id??chat.id) + '-' + (firstIndex+i)}
                    turnIndex={firstIndex+i} choices={steps[i]} selectVersion={selectVersion}
                    jump={jump && history[jump.index] === turn ? jump : undefined}
                    pin={shown?.slot===firstIndex+i ? undefined : pin} act={live?.initial===turn || shown?.slot===firstIndex+i ? undefined : act}/>)}
              </Suspense>
            </div>
          </div>}
        {!blank && (page > 0 || away) && <div className="jump-end">
          <IconButton label={t('Ir para o fim','Jump to bottom','Ir al final')} onClick={toEnd}><ArrowDown size={17}/></IconButton>
        </div>}
        {!ready && <footer>
          <button disabled={!!live} onClick={() => open(s.provider==='studio'?'studio':'keys')}><KeyRound size={15}/>{s.provider==='studio'?t('Conectar modelo','Connect model','Conectar modelo'):t('Configurar chave de API','Set up API key','Configurar clave de API')}<ArrowUpRight size={14}/></button>
        </footer>}
        <div className="limit compose-area">
          {live && !animate && <button className="wave-play" onClick={enableAnimations}>{t('Ativar animações','Enable animations','Activar animaciones')}</button>}
          {!blank && !live && !panel && !drawer && !popup && !model.picture &&
            <SelectionQuote key={chat.id+'-'+page} log={log} quote={quote}/>}
          {!live && (needsChoice || preview.tooLarge || omitted > 0) &&
            <button className="limit-hint" onClick={() => manageContext(needsChoice ? t('O próximo envio pode ultrapassar a margem de entrada.','Your next message may exceed the input budget.','El próximo envío podría superar el límite de entrada.') : '')}>
              {needsChoice || preview.tooLarge ? t('Limite de contexto · Ver opções','Context limit · View options','Límite de contexto · Ver opciones') :
                (s.compact ? t('Compactação','Compaction','Compactación') : t('Rolagem infinita','Infinite scrolling','Desplazamiento infinito')) + ' · ' + (history.length - omitted) + t(' de ',' of ',' de ') + history.length + t(' interações completas',' full turns',' turnos completos')}
              <ChevronDown size={13}/>
            </button>}
          {error && <div role="alert" className="alert">{error}<IconButton label={t('Fechar aviso','Dismiss','Cerrar aviso')} onClick={() => setError('')}><X size={16}/></IconButton></div>}
          {!chat.temporary && failed && <div className="alert" role="alert">{conflict ? <>
            {t('Outra aba alterou esta conversa.','Another tab changed this chat.','Otra pestaña modificó este chat.')}
            <button disabled={blocked} onClick={() => {
              const name = t('Cópia · ','Copy · ','Copia · ') + (summarize(last.current)?.label ?? title(chat))
              save({...chat,id:crypto.randomUUID(),updated:Date.now(),branch:undefined,name})
            }}>{t('Salvar cópia','Save copy','Guardar copia')}</button>
          </> : t('Salvamento local indisponível. Exporte antes de sair.','Local saving unavailable. Export before leaving.','Guardado local no disponible. Exporta antes de salir.')}</div>}
          <div className="composer" data-touch={touchInput}>
            {look.handles && <>
              <Resize part="chat" suffix={suffix} preset={look.fluid?'fluid':look.width}/>
              <Resize part="editor" suffix={suffix} onReset={resizeEditor}/>
            </>}
            <Files files={files} preview={previewImage} edit={blocked?undefined:i=>{chooseMask(i);open('mask')}} remove={i => setFiles(files.filter((_, idx) => i !== idx))}/>
            <input ref={upload} type="file" accept={acceptFiles+',audio/*'} multiple hidden onChange={e => {
              void attach(Array.from(e.currentTarget.files ?? [])); e.currentTarget.value = ''
            }}/>
            {citation && <div className="draft-citation">
              <TextQuote size={17} aria-hidden="true"/>
              <details key={citation}>
                <summary>{citation}</summary>
                <blockquote>{citation}</blockquote>
              </details>
              <IconButton label={t('Remover citação','Remove quote','Quitar cita')} onClick={()=>{setCitation('');textarea.current?.focus()}}><X size={16}/></IconButton>
            </div>}
            <textarea ref={textarea} rows={1} readOnly={moving} data-expanded={touchInput?'':undefined} value={draft} enterKeyHint={touchInput?'enter':undefined} aria-label={t('Mensagem','Message','Mensaje')}
              placeholder={live ? t('Escreva a próxima mensagem…','Write the next message…','Escribe el siguiente mensaje…') : reading ? t('Lendo arquivos…','Reading files…','Leyendo archivos…') : model.picture ? files.length?t('Descreva a edição…','Describe the edit…','Describe la edición…'):t('Descreva a imagem…','Describe the image…','Describe la imagen…'):look.placeholder==='Mensagem…'?t('Mensagem…','Message…','Mensaje…'):look.placeholder}
              onChange={e => setDraft(e.target.value)}
              onPaste={e => {
                if (!e.clipboardData.files.length) return
                if (blocked) { setNotice(t('Aguarde para anexar arquivos.','Wait before attaching files.','Espera para adjuntar archivos.')); return }
                e.preventDefault()
                void attach([...e.clipboardData.files])
              }}
              onKeyDown={e => {
                if (live) return
                if (sendOnEnter(e.nativeEvent,touchInput,enter)) {
                  e.preventDefault(); void send()
                }
              }}/>
            <div className="composer-actions">
            <IconButton label={t('Anexar imagens e arquivos','Attach images and files','Adjuntar imágenes y archivos')} disabled={blocked} onClick={() => upload.current?.click()}><Plus size={21}/></IconButton>
            <div data-popup className="anchor tool-anchor">
              <IconButton className={activeTools || popup === 'tools' ? 'on' : ''}
                label={once?t('Ferramentas · Próximo envio','Tools · Next message','Herramientas · Próximo envío'):t('Ferramentas','Tools','Herramientas')}
                aria-expanded={popup === 'tools'} aria-controls={popup === 'tools' ? 'tools' : undefined}
                disabled={!!live} onClick={() => toggle('tools')}><SlidersHorizontal size={18}/>
                {once && <span className="tool-once" aria-hidden>1×</span>}</IconButton>
              {popup === 'tools' && <ToolsPanel value={outbound} apply={selectTools} once={once}
                scope={temporary=>setNextTools(temporary?{id:chat.id,original:s,value:outbound}:undefined)}
                voice={()=>openVoice()} recover={partial?.trim()?()=>open('recovery'):undefined}
                lab={()=>open('lab')} workshop={()=>open('workshop')} images={()=>open('image')}
                prompts={()=>open('prompts')} more={() => open('settings')}/>}
            </div>
            {(touchInput ? !!draft : draft.length>120 || draft.includes('\n')) && <IconButton className="expand-draft"
              label={t('Ampliar mensagem','Expand message','Ampliar mensaje')} onClick={()=>open('write')}><Maximize2 size={16}/></IconButton>}
            {live ? <IconButton key="stop" label={t('Parar resposta','Stop response','Detener respuesta')} className="send stop" onClick={() => controller.current?.abort()}><Square size={16} fill="currentColor"/></IconButton> :
              !composed.trim() && !files.length && !reading && !model.picture ?
              <IconButton key="voice" className="send voice-start" label={t('Conversar por voz','Voice chat','Conversar por voz')} onClick={()=>openVoice()}><AudioLines size={20}/></IconButton> :
              <IconButton key="submit"  className="send" label={t('Enviar mensagem','Send message','Enviar mensaje')} disabled={reading || (!composed.trim() && !files.length)} onClick={() => void send()}><ArrowUp/></IconButton>}
            </div>
          </div>
          {!chat.temporary && !failed && (!!composed || !!files.length) &&
            <DraftStatus key={chat.id} writing={writing} live={!!live}/>}
        </div>
      </div>
    </main>
    {space!=='chat'&&<PanelBoundary close={()=>setSpace('chat')}>
      <Suspense fallback={<Dialog heading="Lume" close={()=>setSpace('chat')}>{t('Abrindo…','Opening…','Abriendo…')}</Dialog>}>
        <StudioSpace resizeToggle={resizeToggle} key={space+suffix} mode={space} onMode={setSpace} suffix={suffix} defaults={defaults} folders={folders} store={changeFolders}
          access={access} rates={rates} keys={()=>open('keys')} workshop={()=>open('workshop')} projects={()=>open('projects')}
          drive={{connected:!!account,paused:!!chat.temporary||failed,syncing,status:syncState,issue:syncIssue,
            open:()=>open('account'),refresh:()=>void refresh()}}
          continueChat={(text,folder)=>void visit({...conversation(chatDefaults(defaults)),folder},undefined,false,true,text)}/>
      </Suspense>
    </PanelBoundary>}
    {reference && <Reference key={reference.id} chat={reference} close={() => compare(undefined)} disabled={blocked}
      swap={() => void visit(reference,undefined,true)}
      take={text => { setDraft(old => old ? old + '\n\n' + text : text); textarea.current?.focus() }}/>}
    {notice && <div className="toast" role="status">{notice}</div>}
    {drag && <div className="drag" onDragLeave={() => setDrag(false)}>{t('Solte os arquivos aqui','Drop files here','Suelta los archivos aquí')}</div>}
    {panel==='costs' && <Costs expenses={chat.expenses} storageId={chat.temporary?undefined:suffix+'.'+chat.id} quota={quota?.model===s.model?quota:undefined} turns={history} active={s.model} custom={rates} save={saveRate}
      close={close} nextInput={live?undefined:preview.tokens}/>}
    {panel==='personal' && <Personal value={look} mode={mode} setMode={previewMotion} reduced={reduced} preview={previewLook} close={()=>{
      previewMotion(undefined)
      previewLook(appearance(preference('appearance.1'+suffix)))
      close()
    }} apply={(value,reset)=>{
      if(motionPreview){
        if(!remember('motion.1',motionPreview))return
        setMotionSetting(motionPreview)
        previewMotion(undefined)
      }
      if(!remember('appearance.1',JSON.stringify(value)))return
      if(reset){
        try{resetSizes(localStorage,suffix)}
        catch{setNotice(t('Não foi possível restaurar todos os tamanhos.','Could not reset all sizes.','No se pudieron restablecer todos los tamaños.'))}
        window.dispatchEvent(new Event('lume-reset-sizes'))
      }
      close()
    }}/>}
    {panel==='recovery' && partial && <Dialog className="recovery" close={close}
      heading={t('Texto interrompido','Interrupted text','Texto interrumpido')}>
      <small>{t('Guardado neste dispositivo, fora do contexto da conversa.','Saved on this device, outside the chat context.','Guardado en este dispositivo, fuera del contexto del chat.')}</small>
      <pre tabIndex={0}>{partial}</pre>
      <div className="buttons">
        <button onClick={()=>{setPartial(undefined);close()}}>{t('Descartar','Discard','Descartar')}</button>
        <button className="primary" onClick={()=>{
          setDraft(text=>joinDraft(text,partial))
          setPartial(undefined);close();focusEnd()
        }}>{t('Trazer para o rascunho','Add to draft','Añadir al borrador')}</button>
      </div>
    </Dialog>}
    {prompts.dialog}
    {panel==='commands' && <Commands suffix={suffix} hasTurns={!!history.length} native={nativeApp} close={close}
      starters={starters} handles={look.handles} open={destination=>{
        if(destination==='work'||destination==='code'){
          if(!blocked){close();setDrawer(false);setSpace(destination)}
        }else if(destination==='handles'){close();toggleHandles()}
        else open(destination)
      }} insert={prompts.prepare}/>}
    {panel==='write' && <WritingRoom value={draft} change={setDraft} close={()=>{close();focusEnd()}}/>}
    {panel==='download' && <Dialog heading={t('Baixar Lume','Download Lume','Descargar Lume')} className="downloads" close={close}>
      <DownloadOptions/>
    </Dialog>}
    {panel && <PanelBoundary key={panel} close={close}>
    <Suspense fallback={<Dialog heading={t('Abrindo…','Opening…','Abriendo…')} close={close}>{null}</Dialog>}>
    {panel==='lab' && <Suspense fallback={<Dialog heading={t('Modo Teste','Test Mode','Modo de prueba')} close={close}>{t('Abrindo…','Opening…','Abriendo…')}</Dialog>}>
      <Lab suffix={suffix} initial={s.model} access={access} close={close}/>
    </Suspense>}
    {panel==='references' && s.vcs && <Suspense fallback={<Dialog heading={t('Referências','References','Referencias')} close={close}>{t('Abrindo…','Opening…','Abriendo…')}</Dialog>}>
      <References suffix={suffix} settings={outbound} query={composed} room={preview.inputRoom} bytes={preview.remainingBytes} close={close} submit={refs=>{close();void send(undefined,refs)}}/>
    </Suspense>}
    {panel==='manage' && managed && <Dialog heading={t('Conversa','Chat','Conversación')} close={close} className="chat-options">
      <small className="chat-place">{[
        managed.id===chat.id && t('Atual','Current','Actual'),
        managed.displayBranch && t('Ramo','Branch','Rama'),
        multi && (managed.branch?.kind || 'Original'),managedDate,
        folderPath(folders,managed.folder).map(f=>f.name).join(' / ')
      ].filter(Boolean).join(' · ')}</small>
      <form key={managed.id} className="row" onSubmit={e=>{
        e.preventDefault()
        const name=String(new FormData(e.currentTarget).get('name')??'').trim()
        organize({...managed,name:name||undefined});close()
      }}>
        <input ref={renameInput} name="name" className="space" aria-label={t('Título','Title','Título')} defaultValue={managed.displayTitle} maxLength={180} data-focus/>
        <button className="primary">{t('Renomear','Rename','Renombrar')}</button>
      </form>
      {suggestion && suggestion!==managed.displayTitle && <button className="title-suggestion" onClick={()=>{
        const input=renameInput.current
        if(input){input.value=suggestion;input.focus();input.select()}
      }}>
        <span>{t('Sugerir título','Suggest title','Sugerir título')}</span>
        <strong>{suggestion}</strong>
      </button>}
      {opening(managed) && opening(managed)!==managed.displayTitle && opening(managed)!==suggestion &&
        <small className="chat-opening">{opening(managed)}</small>}
      <button onClick={()=>{organize({...managed,starred:!managed.starred});close()}}>
        <Star size={17}/>{managed.starred?t('Remover dos favoritos','Unstar','Quitar de favoritos'):t('Favoritar conversa','Star chat','Marcar como favorita')}</button>
      {multi && <small className="scope-note">{t('Título e favorito valem para todas as versões deste chat.','Title and star apply to all versions of this chat.','El título y el favorito se aplican a todas las versiones del chat.')}</small>}
      <div className="remove-chat"><button className="danger" onClick={async()=>{
        if(await ask(multi
          ? t('Excluir só esta versão dos aparelhos sincronizados? As demais continuam no histórico.','Delete only this version from synced devices? Other versions stay in history.','¿Eliminar solo esta versión en los dispositivos sincronizados? Las demás seguirán en el historial.')
          : t('Excluir esta conversa do histórico e dos aparelhos sincronizados?','Delete this chat from history and synced devices?','¿Eliminar el chat del historial y los dispositivos sincronizados?'),t('Excluir','Delete','Eliminar'),managed.displayTitle+' · '+managedDate)){close();await remove(managed)}
      }}><Trash2 size={17}/>{multi?t('Excluir esta versão','Delete this version','Eliminar esta versión'):t('Excluir conversa','Delete chat','Eliminar conversación')}</button></div>
    </Dialog>}
    {panel==='voice' && <Suspense fallback={<Dialog heading="OpenAI" close={close}>{t('Abrindo…','Opening…','Abriendo…')}</Dialog>}>
      {voiceModel && specialMode(voiceModel)?<Special initial={voiceModel} ready={access.openai} charge={charge} keys={()=>open('voiceKeys')} close={close}/>:
      <Voice key={chat.id} animate={animate?undefined:enableAnimations} chat={chat} suffix={suffix} charge={charge}
        save={update=>{pendingEnd.current=false;setPage(0);setChat(current=>current.id===chat.id?withVoice(current,update):current)}}
        initial={voiceModel} initialFile={voiceFile} ready={access.openai} keys={()=>open('voiceKeys')} close={close}
        insert={text=>{setDraft(prev=>joinDraft(prev,text));close();focusEnd()}}/>}
    </Suspense>}
    {(panel==='workshop'||panel==='projects') && <Suspense fallback={<Dialog heading={t('Oficina','Workshop','Taller')} close={close}>{t('Abrindo…','Opening…','Abriendo…')}</Dialog>}>
      <Workshop rates={rates} projects={panel==='projects'?{
        folders,history:projectHistory,visit,store:changeFolders,
        start:(folder,settings,text)=>void visit({...conversation(settings),folder},undefined,false,true,text)
      }:undefined} suffix={suffix} chat={chat} draft={draft} access={access} close={close}
        prompt={{role:'user',text:composed,files}} ceiling={ceiling}
        start={settings=>void visit(conversation(settings,!!chat.temporary),undefined,false,true)}
        insert={text=>{setSpace('chat');setDraft(text);close();focusEnd()}} attach={input=>{setSpace('chat');close();void attach(input)}}
        apply={async value=>{
          if(value.provider!==s.provider || (value.provider==='studio' && value.model!==s.model)) {
            const dest=value.provider==='studio'?profiles().find(m=>m.id===value.model)?.base:providers[value.provider]
            if(!await ask(t('O próximo envio incluirá o histórico e anexos para ','The next message will send history and attachments to ','El próximo envío incluirá el historial y los archivos adjuntos para ')+dest+t('. Continuar?','. Continue?','. ¿Continuar?'))) return
          }
          // Applying a VCS is a settings change. Only the explicit branch command forks a conversation.
          setSpace('chat')
          save(applyAssistant(chat,value))
          close()
        }}/>
    </Suspense>}
    {panel === 'picture' && picture && <Picture file={picture} close={()=>{setPicture(undefined); close()}}/>}
    {panel === 'prompts' && <Prompts suffix={db?.suffix ?? ''} draft={draft} close={close}
      suggestions={starters} insert={prompts.prepare}/>}
    {panel === 'limit' && <ContextPanel chat={chat} reason={reason} tokens={preview.tokens}
      budget={preview.budget} apply={value => { configure(value); setError('') }} onExport={() => open('export')} close={close}/>}
    {panel === 'export' && <ExportPanel chat={chat} close={close}/>}
    {panel === 'account' && db && <AccountPanel openCopy={openCopy} summary={syncSummary} issue={syncIssue} db={db} account={account} close={close} refresh={()=>void refresh()} syncing={syncing} status={syncState}/>}
      {panel==='mask' && files[maskIndex] && <MaskEditor file={files[maskIndex]} close={close}
        apply={file=>{
          setFiles(old=>old.map((f,i)=>i===maskIndex?file:f))
          if(file.mask) open('image')
          else close()
        }}/>}
      {(panel==='studio'||panel==='image') && <Studio current={s} images={panel==='image'} access={access}
        masked={files.some(f=>!!f.mask)} defaultId={defaults.model} favorite={m=>saveDefaults(withModel(m,defaults))}
        apply={selectEngine} close={close}/>}
    {panel==='voiceKeys' && <KeyPanel selected="openai" state={access} update={a=>{keyCheck.current++;setAccess(a);setError('')}} close={()=>setPanel('voice')}/>}
    {panel === 'keys' && <KeyPanel selected={s.provider==='studio'?'openai':s.provider} state={access} update={a => { keyCheck.current++; setQuota(undefined); setAccess(a); setError('') }} close={close}/>}
    {panel === 'system' && <SystemPanel settings={s} apply={configure} close={close}/>}
    {panel === 'settings' && <SettingsPanel context={modelContext} rates={rates} access={access} value={s} defaults={defaults} save={saveDefaults} openKeys={() => open('keys')}
      touchInput={touchInput} enter={enter} setEnter={v => { setEnter(v); remember('enter', String(v)) }} apply={configure} close={close}/>}
    {panel === 'outline' && <Outline turns={history} close={close} select={index=>void visit(chat,{index,side:'prompt'})}/>}
    {panel==='quickSwitch'&&<QuickSwitch active={chat.id} rows={recent} metadata={groups.metadata} close={close}
      select={row=>{close();visitRecent(row)}} search={()=>open('history')}/>}
    {panel === 'history' && <Library loading={!!db && !listReady} initialFavorites={onlyStars} active={chat} list={list} select={visit} remove={remove} update={organize}
      compare={showReference} close={close} folders={folders} changeFolders={changeFolders}/>}
    {panel === 'tree' && <Tree loading={!!db && !chat.temporary && !listReady} active={chat} list={chat.temporary ? temporary : list} select={visit}
      compare={showReference} close={close} branch={()=>branchHere(chat.turns.length-1)}/>}
    {panel === 'revision' && target && <Revision chat={chat} target={target} close={close} connected={ready}
      submit={(prompt,fresh) => resend(target.index,prompt,fresh)}
      apply={(text,partial,revisions) => activate(editAnswer(chat,target.index,text,partial,revisions))}/>}
    </Suspense>
    </PanelBoundary>}
    <span className="sr" role="status">{responseStatus}</span>
  </div></ResizeEnabled>
}

document.documentElement.lang=locale()
const root = createRoot(document.getElementById('root')!)
let defaults = readDefaults()
async function start() {
  // Fetch the renderer while restoring a previous chat. A new workspace
  // stays lazy, and a failed prefetch still goes through the normal loader.
  if(activeId())void loadTranscript().catch(()=>console.warn('Não foi possível pré-carregar a conversa.'))
  // Never present an empty replacement workspace if the history engine is blocked.
  try { await prepareLogic() } catch {
    root.render(<div className="restore-warning" role="alert">{t(
      'Não foi possível carregar o histórico. Verifique a conexão e se o WebAssembly está habilitado. Seus dados não foram alterados.',
      'History could not load. Check your connection and make sure WebAssembly is enabled. Your data has not changed.',
      'No se pudo cargar el historial. Comprueba la conexión y si WebAssembly está habilitado. Tus datos no se han modificado.'
    )}<button type="button" onClick={()=>location.reload()}>{t('Tentar de novo','Try again','Volver a intentar')}</button></div>)
    return
  }
  try {await loadConnections();defaults=readDefaults()}
  catch {console.warn('Conexões pessoais indisponíveis neste dispositivo.')}
  const saved = nativeApp || webEnabled() ? await unlock('history-sync') : undefined
  const account:Account|undefined = saved && JSON.parse(saved)
  const db = await openWorkspace(() => {
    root.render(<div className="restore-warning" role="alert">{t('O histórico está aberto numa versão antiga. Feche as outras abas do Lume para continuar.','History is open in an older version. Close other Lume tabs to continue.','El historial está abierto en una versión anterior. Cierra las otras pestañas de Lume para continuar.')}</div>)
  },account ? '.'+account.id : '')
  if(account) defaults=readDefaults(db.suffix)
  const initial = await db.start(defaults)
  root.render(<App boot={startup({...initial,defaults,account})}/>)
}
void start().catch(() => root.render(<App boot={startup({state:empty(conversation(defaults)),recent:[],defaults})}/>))
