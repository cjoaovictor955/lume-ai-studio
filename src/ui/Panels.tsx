import {TextArea} from '../ui/PanelGrip.tsx'
import {specialMode,specialModels} from '../../shared/special.ts'
import {priceFormatter} from '../usage/modelPrice.ts'
import {inputByModel,type ModelContext} from '../chat/context.ts'
import {longThreshold,type Overrides} from '../usage/pricing.ts'
import {audioMode,speechModels} from '../../shared/audio.ts'
import {AudioLines} from 'lucide-react'
import {LanguagePicker} from './LanguagePicker.tsx'
import {PromptCache} from '../chat/cache.tsx'
import {locale, t} from './i18n.ts'
import {ask} from './interface.ts'
import {profiles} from '../models/connections.ts'
import { memo, useEffect, useMemo, useState } from 'react'
import { Server, ChevronLeft, ChevronRight, RefreshCw, Brain, Check, FileDown, Image, Infinity as InfinityIcon, Minimize2, ExternalLink, KeyRound, Search, Star } from 'lucide-react'
import { catalogModel, catalogWithFavorite, supportsPro, rememberModels, effortLabels, getModel, models, outputLimit, engines as providers, sampling, withModel, type Model } from '../../shared/models.ts'
import type { Effort, Provider, Settings } from '../../shared/types.ts'
import { download, exportFields, exportParts, plainOptions, modelTitle, type ExportOptions, keys, number, pages, type Conversation, type Keys } from '../chat/chat.ts'
import { Dialog, IconButton, Logo, Switch } from './common.tsx'

interface Modal { close: () => void }
const links: Record<Provider,string> = {
  openrouter: 'https://openrouter.ai/settings/keys',
  deepseek: 'https://platform.deepseek.com/api_keys',
  groq: 'https://console.groq.com/keys',
  openai: 'https://platform.openai.com/api-keys',
  anthropic: 'https://platform.claude.com/settings/keys',
  gemini: 'https://aistudio.google.com/apikey',
}

export function KeyPanel({ selected, state, update, close }: Modal & {
  selected: Provider, state: Keys, update: (state: Keys) => void
}) {
  const [provider, select] = useState(selected)
  const [remember, setRemember] = useState(pages)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function change(remove = false) {
    if (busy) return
    setBusy(true)
    try {
      update(await keys(provider, remove ? undefined : value.trim(), remember))
      setValue('')
      setError('')
      if (!remove) close()
    } catch (e) {
      setError(e instanceof TypeError ? t('O servidor local não respondeu.', 'The local server did not respond.', 'El servidor local no respondió.') : (e as Error).message)
    } finally { setBusy(false) }
  }
  return <Dialog heading={t('Chaves de API', 'API keys', 'Claves de API')} close={close}>
    <div className="provider-tabs">
      {(Object.keys(brands) as Provider[]).map(p =>
        <button key={p} aria-pressed={p === provider} disabled={busy} onClick={() => {
          setValue(''); setError(''); select(p)
        }}>{p === 'gemini' ? 'Gemini' : providers[p]}{state[p] && <Check size={14}/>}</button>)}
    </div>
    <form onSubmit={e => { e.preventDefault(); void change() }}>
      <label className="field">{state[provider] ? t('Substituir chave', 'Replace key', 'Reemplazar clave') : t('Chave da API', 'API key', 'Clave de API')} · {providers[provider]}
        <input data-focus autoComplete="off" spellCheck={false} type="password" required
          placeholder={state[provider] ? t('Chave configurada', 'Key configured', 'Clave configurada') : t('Cole sua chave aqui', 'Paste your key here', 'Pega tu clave aquí')}
          value={value} onChange={e => setValue(e.target.value)}/>
      </label>
      {pages && <Switch title={t('Lembrar neste navegador', 'Remember in this browser', 'Recordar en este navegador')} on={remember} change={setRemember} disabled={busy}
        text={remember ? t('Salva a chave criptografada neste perfil. Use só em dispositivos pessoais.', 'Saves the encrypted key in this profile. Use only on personal devices.', 'Guarda la clave cifrada en este perfil. Úsalo solo en dispositivos personales.') :
          t('A nova chave vale até recarregar a aba e substitui a cópia salva.', 'The new key replaces the saved copy and lasts until you reload this tab.', 'La nueva clave sustituye la copia guardada y dura hasta que recargues la pestaña.')}/>}
      <p>{pages ? t('O navegador envia a chave ao provedor. Scripts e extensões com acesso ao site podem usá-la.', 'Your browser sends the key to the provider. Scripts and extensions with access to this site can use it.', 'El navegador envía la clave al proveedor. Los scripts y las extensiones con acceso al sitio pueden usarla.') : t('A chave fica na memória do servidor local por até 4 horas sem uso.', 'The local server keeps the key in memory for up to 4 hours of inactivity.', 'El servidor local conserva la clave en memoria hasta 4 horas de inactividad.')} {t('A chave é usada ao abrir o catálogo da empresa ou enviar mensagens. O uso pode gerar cobranças.', 'Opening the provider’s catalog or sending messages uses your key. Charges may apply.', 'La clave se usa al abrir el catálogo del proveedor o enviar mensajes. El uso puede generar cargos.')}</p>
      {provider === 'openrouter' && <p>{t('O OpenRouter encaminha o conteúdo ao provedor que executa o modelo. Confira as regras de privacidade e os preços da sua conta.', 'OpenRouter forwards the content to the provider running the model. Check the privacy policies and pricing for your account.', 'OpenRouter envía el contenido al proveedor que ejecuta el modelo. Revisa las políticas de privacidad y los precios de tu cuenta.')}</p>}
      <a className="inline-link" target="_blank" rel="noreferrer" href={links[provider]}>{t('Obter chave em', 'Get a key from', 'Obtener clave en')} {providers[provider]} <ExternalLink size={14}/></a>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="buttons">
        {state[provider] && <button type="button" className="danger" disabled={busy} onClick={() => void change(true)}>{t('Remover chave', 'Remove key', 'Eliminar clave')}</button>}
        <button className="primary" disabled={!value.trim() || busy}><KeyRound size={16}/> {pages && !remember ? t('Usar nesta aba', 'Use in this tab', 'Usar en esta pestaña') : t('Salvar chave', 'Save key', 'Guardar clave')}</button>
      </div>
    </form>
  </Dialog>
}

export function SystemPanel({ settings, apply, close }: Modal & {
  settings: Settings, apply: (value: Settings) => void
}) {
  const [text, setText] = useState(settings.system)
  const model = getModel(settings.model)
  const field = model.picture ? '' : model.provider==='openai' ?
    (settings.promptCache?.provider==='openai' && settings.promptCache.mode==='explicit' ? 'role: developer' : 'instructions') :
    model.provider==='gemini' ? 'systemInstruction' : model.provider==='anthropic' ? 'system' : 'role: system'
  function commit() {
    const next = { ...settings, system: text.trim() ? text : '' }
    if (next.system && next.promptCache?.provider === 'gemini') delete next.promptCache
    apply(next)
    close()
  }
  async function dismiss() {
    if (text === settings.system || await ask(t('Descartar as alterações no prompt?', 'Discard prompt changes?', '¿Descartar los cambios del prompt?'), t('Descartar','Discard','Descartar'))) close()
  }
  return <Dialog heading={t('Prompt do sistema', 'System prompt', 'Prompt del sistema')} className="system" close={dismiss}>
    <p>{model.picture
      ? t('Este modelo de imagem recebe as instruções no início do pedido, sem um campo separado.', 'This image model receives the instructions at the start of the prompt, without a separate field.', 'Este modelo de imagen recibe las instrucciones al inicio de la petición, sin un campo separado.')
      : t('As instruções valem a partir do próximo envio nesta conversa. O modelo e o provedor podem impor restrições.', 'Instructions apply from the next message in this chat. The model and provider may impose restrictions.', 'Las instrucciones se aplican desde el próximo mensaje de este chat. El modelo y el proveedor pueden imponer restricciones.')}</p>
    <div className="system-route"><span>{model.label}</span>{field && <code>{field}</code>}</div>
    <TextArea slot="Panels1" data-focus aria-label={t('Instruções do sistema', 'System instructions', 'Instrucciones del sistema')} placeholder={t('Ex.: Responda em português, explique as decisões e inclua exemplos práticos.', 'E.g. Reply in English, explain your decisions and include practical examples.', 'Ej. Responde en español, explica tus decisiones e incluye ejemplos prácticos.')}
      value={text} onChange={e => setText(e.target.value)} onKeyDown={e=>{
        if ((e.ctrlKey || e.metaKey) && e.key==='Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); commit() }
      }}/>
    <div className="buttons">
      <small>{number(text.length)} {t('caracteres', 'characters', 'caracteres')}</small>
      <button type="button" className="plain" onClick={() => setText('')}>{t('Limpar', 'Clear', 'Borrar')}</button>
      <button className="primary" onClick={commit} data-hint="Ctrl / ⌘ + Enter">{t('Aplicar', 'Apply', 'Aplicar')}</button>
    </div>
  </Dialog>
}

const brands: Record<Provider,string> = {
  openai:'OpenAI', anthropic:'Anthropic', gemini:'Google', groq:'Groq', openrouter:'OpenRouter', deepseek:'DeepSeek',
}
async function discover(provider: Provider, signal: AbortSignal): Promise<Model[]> {
  if (pages) return (await import('../models/direct.ts')).listModels(provider,signal)
  const response = await fetch('/api/models',{ method:'POST', signal,
    headers:{ 'Content-Type':'application/json','X-Lume':'1' }, body:JSON.stringify({provider}) })
  if (!response.ok) throw new Error(t('Falha ao consultar modelos.', 'Could not retrieve models.', 'No se pudieron consultar los modelos.'))
  return response.json()
}

type ModelListProps={
  context:ModelContext
  settings:Settings
  rates:Overrides
  voice?:(id?:string)=>void
  studio?:()=>void, images?:()=>void
  current: Model, defaultId: string, select: (v: Model) => void, setDefault?: (v: Model) => void, access: Keys
}

const cleanModel = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '')
type Choice={model:Model,base:string,higher:string,search:string}
type PriceProps={choice:Choice,input:ReturnType<typeof inputByModel>,compare:boolean,tierLabel:string}

function PriceBadge({choice:{model,base,higher},input,compare,tierLabel}:PriceProps){
  if(base===higher)return <b className="model-price">{base}</b>
  const long=input(model)>longThreshold
  return <b className={compare?"model-price tier-price":"model-price"} data-hint={tierLabel+' · '+base+' → '+higher}>
    {(!long || compare) && <span className={long?'secondary-rate':''}>{base}</span>}
    <span className={long?'active-rate':compare?'secondary-rate':''}>↗{(long || compare) && higher}</span>
  </b>
}

const ModelEntry=memo(function ModelEntry({voice,select,setDefault,brand,active,favorite,...price}:
  Pick<ModelListProps,'voice'|'select'|'setDefault'> & PriceProps & {brand?:Provider,active:boolean,favorite:boolean}){
  const m=price.choice.model
  const mode=m.provider==='openai' && m.apiId && (specialMode(m.apiId)??audioMode(m.apiId))
  const route=voice && mode && m.unavailable
  return <div className="row model-entry">
    <button disabled={!!m.unavailable&&!route} data-hint={m.apiId ?? m.id} aria-pressed={active} onClick={() => route ? voice(m.apiId) : select(m)}>
      {!brand && <Logo provider={m.provider}/>}<span>{brand ? m.label.replace(/^(Groq|OpenRouter|DeepSeek) · /,'') : modelTitle(m.id)}</span>
      <PriceBadge {...price}/>
      <small>{route ? mode==='embed'?'Embeddings':mode==='moderate'?t('Moderação','Moderation','Moderación'):mode==='realtime'?'Realtime':t('Áudio','Audio','Audio') : m.unavailable ? t('Fora do chat', 'Unavailable in chat', 'No disponible en el chat') : m.picture ? t('Imagem', 'Image', 'Imagen') : m.estimated ? '—' : number(m.context)}</small>{active && <Check size={15}/>}
    </button>
    {!m.unavailable && setDefault && <IconButton label={favorite ? modelTitle(m.id) + t(' é o padrão', ' is the default', ' es el predeterminado') : t('Definir ', 'Set ', 'Establecer ') + modelTitle(m.id) + t(' como padrão', ' as default', ' como predeterminado')}
      aria-pressed={favorite} onClick={() => setDefault(m)}>
      <Star size={16} fill={favorite ? 'currentColor' : 'none'}/>
    </IconButton>}
  </div>
})

export function ModelList({ current, defaultId, select, setDefault, access, studio, images, voice, rates, context, settings }:ModelListProps) {
  const [query, setQuery] = useState('')
  const [brand, choose] = useState<Provider>()
  const [accountModels, setRemote] = useState<Model[]>()
  const [failed, fail] = useState(false)
  const [refresh, reload] = useState(0)
  const connected = !!brand && access[brand]
  const remote = connected ? accountModels : undefined
  useEffect(() => {
    // Access can expire while this picker is open. A reconnect must start
    // with the local list until the new account catalog arrives.
    if (!brand || !connected) {
      setRemote(undefined)
      fail(false)
      return
    }
    const abort = new AbortController()
    discover(brand,AbortSignal.any([abort.signal,AbortSignal.timeout(22000)])).then(list => {
      if (abort.signal.aborted) return
      rememberModels(list)
      setRemote(list)
    }).catch(() => { if (!abort.signal.aborted) fail(true) })
    return () => abort.abort()
  },[brand,connected,refresh])
  const favorite = getModel(defaultId)
  const [time,updateTime]=useState(Date.now)
  useEffect(()=>{
    // Peak rates switch at UTC hour boundaries. Refresh on return from sleep too.
    const tick=()=>updateTime(Date.now())
    const timer=setTimeout(tick,3600000-Date.now()%3600000+50)
    document.addEventListener('visibilitychange',tick)
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',tick)}
  },[time])
  const input=useMemo(()=>inputByModel(context,settings),[context,settings])
  const [compare,setCompare]=useState(false)
  const tierLabel=t('Acima de ','Above ','Por encima de ')+number(longThreshold)+t(' tokens de entrada',' input tokens',' tokens de entrada')
  const term = cleanModel(query)
  const searching = !!query.trim()
  const showModels=!!brand || searching
  const language=locale(),hasVoice=!!voice
  // Search only changes which rows are visible. Keep localized prices and row
  // identities stable between keystrokes, but refresh on a new catalog or tariff.
  const choices=useMemo(()=>{
    const price=priceFormatter(rates,time)
    function describe(model:Model):Choice {
      return {model,base:price(model),higher:price(model,longThreshold+1),
        search:cleanModel(providers[model.provider]+model.label+(model.apiId??model.id))}
    }
    if(!showModels)return [describe(favorite)]
    const audio=hasVoice && (!brand || brand==='openai') ? [...Object.values(speechModels).flat(),...specialModels]
      .filter(id=>id!=='gpt-6.3-astra').map(id=>catalogModel('openai',id)) : []
    return catalogWithFavorite(remote ?? [...models,...audio],favorite,brand).map(describe)
  },[rates,time,language,showModels,hasVoice,brand,remote,favorite])
  const matches=term ? choices.filter(choice=>choice.search.includes(term)) : choices
  const tiered=matches.some(({base,higher})=>base!==higher)
  return <div className="model-list">
    <div className="catalog-head">
      {brand && <div className="row">
        <button onClick={() => { choose(undefined); setQuery(''); setRemote(undefined); fail(false) }}>
          <ChevronLeft size={16}/><Logo provider={brand}/>{brands[brand]}</button>
        {connected && <IconButton label={t('Atualizar catálogo', 'Refresh catalog', 'Actualizar catálogo')} disabled={!remote && !failed}
          onClick={() => { setRemote(undefined); fail(false); reload(n=>n+1) }}><RefreshCw size={15}/></IconButton>}
      </div>}
      <label className="searchbox"><Search size={16}/><input type="search" aria-label={t('Buscar modelo', 'Search models', 'Buscar modelo')}
        placeholder={brand ? t('Buscar em ', 'Search in ', 'Buscar en ') + brands[brand] : t('Buscar modelo ou empresa', 'Search models or providers', 'Buscar modelo o proveedor')} value={query} onChange={e => setQuery(e.target.value)}/></label>
      <div className="price-key">{t('Entrada/saída · US$ por 1M','Input/output · USD per 1M','Entrada/salida · USD por 1M')}
        {tiered && <button type="button" className="tier-toggle" data-hint={tierLabel} aria-label={tierLabel}
          aria-pressed={compare} onClick={()=>setCompare(!compare)}>↗ &gt;272k</button>}
      </div>
    </div>
    {!brand && !searching && <button className="brand-option default-model" disabled={favorite.unavailable}
      onClick={() => select(favorite)} data-hint={modelTitle(favorite.id)}>
      <Star size={16} fill="currentColor"/><span>{modelTitle(favorite.id)}<small>{t('Favorito · Padrão', 'Favorite · Default', 'Favorito · Predeterminado')}</small></span>
      <PriceBadge choice={choices[0]} input={input} compare={compare} tierLabel={tierLabel}/>
    </button>}
    {!brand && studio && <button className="brand-option" onClick={studio}><Server size={18}/>{t('Modelos locais e APIs', 'Local models and APIs', 'Modelos locales y API')}<ChevronRight size={15}/></button>}
    {voice && brand==='openai' && !searching && <button className="brand-option" onClick={()=>voice()}><AudioLines size={17}/>{t('Áudio e voz','Audio & voice','Audio y voz')}<ChevronRight size={15}/></button>}
    {!brand && images && <button className="brand-option" onClick={images}><Image size={18}/>{t('Criar ou editar imagem', 'Create or edit an image', 'Crear o editar una imagen')}<ChevronRight size={15}/></button>}
    {!brand && (Object.keys(brands) as Provider[]).filter(p => !searching || cleanModel(providers[p]).includes(term)).map(p =>
      <button className="brand-option" key={p} onClick={() => { choose(p); setQuery('') }}>
        <Logo provider={p}/>{brands[p]}<small>{current.provider === p ? t('Atual', 'Current', 'Actual') : access[p] ? t('Conectado', 'Connected', 'Conectado') : ''}</small><ChevronRight size={15}/>
      </button>)}
    {brand && <small role="status" className="footnote">{!connected ? t('Lista local · Configure a chave para ver o catálogo completo.', 'Local list · Set up your key to see the full catalog.', 'Lista local · Configura tu clave para ver el catálogo completo.') :
      failed ? t('Falha na consulta. Mostrando a lista local.', 'Could not load the catalog. Showing the local list.', 'Error al consultar el catálogo. Se muestra la lista local.') : remote ? remote.length + (remote.length === 1 ? t(' modelo da conta', ' model in your account', ' modelo en tu cuenta') : t(' modelos da conta', ' models in your account', ' modelos en tu cuenta')) : t('Consultando a conta…', 'Checking your account…', 'Consultando tu cuenta…')}</small>}
    {showModels && <>
      {!matches.length && <small className="footnote">{t('Nenhum modelo encontrado.', 'No models found.', 'No se encontraron modelos.')}</small>}
      {matches.map(choice=><ModelEntry key={choice.model.id} choice={choice} input={input} compare={compare}
        tierLabel={tierLabel} brand={brand} active={choice.model.id===current.id} favorite={choice.model.id===defaultId}
        voice={voice} select={select} setDefault={setDefault}/>)}
      <small className="footnote">{t('A estrela define o padrão das novas conversas.', 'Use the star to set the default model for new chats.', 'Usa la estrella para elegir el modelo predeterminado de las nuevas conversaciones.')}</small>
    </>}
  </div>
}

export function ProMode({model,settings,change}:{model:Model,settings:Settings,change:(patch:Partial<Settings>)=>void}) {
  if(!supportsPro(model) || settings.vcs?.locked)return null
  return <Switch title="Pro" on={settings.pro===true} change={pro=>change({pro})}
    text={t('Mais processamento por resposta. Pode aumentar o tempo e o custo em tokens.','More work per response. May increase latency and token costs.','Más procesamiento por respuesta. Puede aumentar el tiempo y el coste en tokens.')}/>
}

export function EffortSlider({ model, value, change, compact }: { compact?:boolean, model: Model, value: Effort, change: (effort: Effort) => void }) {
  const [drag, setDrag] = useState<number>()
  if (model.efforts.length < 2) return <small className="footnote">{t('Raciocínio automático · sem ajustes para este modelo', 'Automatic reasoning · no settings for this model', 'Razonamiento automático · sin ajustes para este modelo')}</small>
  const max = model.efforts.length - 1
  const current = Math.min(max, Math.max(0,drag ?? model.efforts.indexOf(value)))
  const labels: Record<Effort,string> = {
    auto:t(effortLabels.auto,'Automatic','Automático'), none:t(effortLabels.none,'Off','Desactivado'),
    low:t(effortLabels.low,'Low','Bajo'), medium:t(effortLabels.medium,'Medium','Medio'),
    high:t(effortLabels.high,'High','Alto'), xhigh:t(effortLabels.xhigh,'Very high','Muy alto'),
    max:t(effortLabels.max,'Maximum','Máximo'),
  }
  const label = labels[model.efforts[current]]
  return <div className="effort-slider">
    <div className="row"><Brain size={17}/>{t('Raciocínio', 'Reasoning', 'Razonamiento')}<output>{label}</output></div>
    <div className="slider-line">
      <div className="track">
        <div className="fill" style={{transform: 'scaleX(' + current / max + ')'}}/>
        {model.efforts.map((v,i) => <i key={v} className={i <= current ? 'lit' : ''}/>)}
        <span style={{transform:'translateX(' + current / max * 100 + '%)'}}/>
      </div>
      <input type="range" min={0} max={max} step={1} value={current} aria-label={t('Raciocínio', 'Reasoning', 'Razonamiento')} aria-valuetext={label}
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setDrag(current) }} onPointerCancel={() => setDrag(undefined)}
        onPointerUp={e => { change(model.efforts[e.currentTarget.valueAsNumber]); setDrag(undefined) }}
        onChange={e => drag === undefined ? change(model.efforts[e.target.valueAsNumber]) : setDrag(e.target.valueAsNumber)}/>
    </div>
    {!compact && <><div className="ends"><small>{labels[model.efforts[0]]}</small><small>{labels[model.efforts[max]]}</small></div>
    <small className="effort-note">{model.efforts[current] === 'auto'
      ? t('O modelo decide e pode pular o raciocínio. Escolha um nível para solicitá-lo.', 'The model decides whether to reason. Choose a level to request reasoning.', 'El modelo decide si razona. Elige un nivel para solicitar razonamiento.')
      : model.efforts[current] === 'none' ? t('Raciocínio desativado para os próximos envios.', 'Reasoning is off for future messages.', 'Razonamiento desactivado para los próximos mensajes.')
        : t('O texto aparece no chat quando o provedor o disponibiliza.', 'The text appears in the chat when the provider makes it available.', 'El texto aparece en el chat cuando el proveedor lo ofrece.')}</small></>}
  </div>
}

export function ExportPanel({ chat, close }: Modal & { chat: Conversation }) {
  const [options, setOptions] = useState<ExportOptions>(plainOptions)
  const [markdown, setMarkdown] = useState(false)
  const language = locale()
  const fields: Record<keyof ExportOptions, string> = {
    prompts:t(exportFields.prompts,'Questions','Preguntas'),
    replies:t(exportFields.replies,'Replies','Respuestas'),
    queries:t(exportFields.queries,'Searches','Búsquedas'),
    sources:t(exportFields.sources,'Sources and links','Fuentes y enlaces'),
    thinking:t(exportFields.thinking,'Reasoning summary','Resumen del razonamiento'),
    scripts:t(exportFields.scripts,'Executed code','Código ejecutado'),
    outputs:t(exportFields.outputs,'Code output','Resultados del código'),
    attachments:t(exportFields.attachments,'Attachment names','Nombres de los archivos adjuntos'),
    system:t(exportFields.system,'System prompt','Prompt del sistema'),
  }
  const { parts, preview, count } = useMemo(() => {
    const parts = exportParts(chat, options, markdown)
    let count = 0
    let preview = ''
    for (const part of parts) {
      count += part.length
      if (preview.length < 1600) preview += part.slice(0, 1600 - preview.length)
    }
    if (count > preview.length) preview += '…'
    return { parts, preview, count }
  }, [chat, options, markdown, language])
  return <Dialog heading={t('Exportar conversa', 'Export chat', 'Exportar conversación')} className="export-panel" close={close}>
    <div className="formats">
      <button aria-pressed={!markdown} onClick={() => setMarkdown(false)}>{t('Texto (.txt)', 'Text (.txt)', 'Texto (.txt)')}</button>
      <button aria-pressed={markdown} onClick={() => setMarkdown(true)}>Markdown (.md)</button>
    </div>
    <div className="sections">
      {(Object.keys(exportFields) as (keyof ExportOptions)[]).map(key =>
        <label key={key}><input type="checkbox" checked={!!options[key]}
          onChange={e => setOptions({ ...options, [key]: e.target.checked })}/>{fields[key]}</label>)}
    </div>
    <small>{t('Inclui apenas dados disponíveis. Links e código escritos nas respostas fazem parte do texto.', 'Includes only available data. Links and code written in replies are part of the text.', 'Solo incluye los datos disponibles. Los enlaces y el código escritos en las respuestas forman parte del texto.')}</small>
    <details><summary>{t('Prévia ·', 'Preview ·', 'Vista previa ·')} {number(count)} {t('caracteres · ≈', 'characters · ≈', 'caracteres · ≈')} {number(Math.ceil(count / 3.5))} tokens</summary>
      <pre>{preview || t('Nenhum conteúdo selecionado.', 'No content selected.', 'No se seleccionó contenido.')}</pre>
    </details>
    <div className="buttons">
      <button className="plain" onClick={() => { setOptions(plainOptions); setMarkdown(false) }}>{t('Só conversa', 'Chat only', 'Solo conversación')}</button>
      <button className="primary" disabled={!count} onClick={() => download(chat, parts, markdown)}><FileDown size={16}/>{t('Baixar', 'Download', 'Descargar')} {markdown ? '.md' : '.txt'}</button>
    </div>
  </Dialog>
}

export function ContextPanel({ chat, apply, close, reason, tokens, budget, onExport }: Modal & {
  chat: Conversation, apply: (s: Settings) => void, reason: string, tokens: number, budget: number, onExport: () => void
}) {
  const settings = chat.settings
  function mode(compact: boolean, rolling: boolean) {
    apply(withModel(getModel(settings.model), { ...settings, compact, rolling }))
    close()
  }
  return <Dialog heading={reason ? t('Limite de contexto', 'Context limit', 'Límite de contexto') : t('Gerenciar contexto', 'Manage context', 'Gestionar contexto')} className="context-options" close={close}>
    <p>{reason || t('Escolha como usar o histórico nesta conversa. As mensagens originais ficam intactas.', 'Choose how to use the chat history. Original messages stay intact.', 'Elige cómo usar el historial de esta conversación. Los mensajes originales se conservan intactos.')}</p>
    <small>≈ {number(tokens)} {t('tokens · Meta de entrada de', 'tokens · Input target of', 'tokens · Objetivo de entrada de')} {number(budget)}</small>
    <button aria-pressed={!!settings.compact} onClick={() => mode(true, false)}>
      <Minimize2 size={19}/><span>{t('Compactar', 'Compact', 'Compactar')}<small>{t('Prioriza o início, os fixados, os assuntos relevantes e os trechos recentes. Meta de 32 mil tokens.', 'Prioritizes the beginning, pinned messages, relevant topics and recent excerpts. Targets 32,000 tokens.', 'Prioriza el inicio, los mensajes fijados, los temas relevantes y los fragmentos recientes. El objetivo es de 32 000 tokens.')}</small></span>
    </button>
    <button aria-pressed={!!settings.rolling} onClick={() => mode(false, true)}>
      <InfinityIcon size={20}/><span>{t('Rolagem infinita', 'Infinite scrolling', 'Desplazamiento infinito')}<small>{t('Retira as mensagens mais antigas do envio à medida que a conversa cresce. Preserva os fixados.', 'Leaves older messages out of requests as the chat grows. Keeps pinned messages.', 'Deja de enviar los mensajes más antiguos a medida que crece la conversación. Conserva los fijados.')}</small></span>
    </button>
    <button disabled={!chat.turns.length} onClick={onExport}>
      <FileDown size={19}/><span>{t('Exportar conversa', 'Export chat', 'Exportar conversación')}<small>{t('Comece com texto puro e escolha o que incluir. O arquivo ainda precisa caber no novo chat.', 'Start with plain text and choose what to include. The file still needs to fit in the new chat.', 'Empieza con texto sin formato y elige qué incluir. El archivo aún debe caber en el nuevo chat.')}</small></span>
    </button>
    {(settings.compact || settings.rolling) && <button className="reset-mode" onClick={() => mode(false, false)}>{t('Voltar a perguntar ao atingir o limite', 'Ask again when the limit is reached', 'Volver a preguntar al alcanzar el límite')}</button>}
  </Dialog>
}

export function SamplingFields({model,settings:s,change}:{
  model:Model,settings:Settings,change:(patch:Partial<Settings>)=>void
}) {
  if(model.picture) return null
  const limits=sampling(model,s.effort)
  if(!limits.adjustable) return <small className="footnote">{model.temperature && model.efforts.includes('none')
    ? t('Desative o raciocínio para ajustar a temperatura.','Turn off reasoning to adjust temperature.','Desactiva el razonamiento para ajustar la temperatura.')
    : t('Temperatura e Top-P indisponíveis nesta integração.','Temperature and Top-P are unavailable in this integration.','Temperatura y Top-P no disponibles en esta integración.')}</small>
  return <>
    {([
      ['temperature',t('Temperatura','Temperature','Temperatura'),0,2,true],
      ['topP','Top-P',0.01,1,limits.topP],
      ['repetition',t('Penalidade de repetição','Repetition penalty','Penalización por repetición'),0.01,2,limits.repetition],
    ] as const).map(([name,label,min,max,available])=>available && <label className="field" key={name}>{label}
      <input type="number" min={min} max={max} step="0.01" placeholder={t('Automático','Automatic','Automático')}
        value={s[name]??''} onChange={e=>change({[name]:e.target.value===''?undefined:e.target.valueAsNumber})}/>
    </label>)}
    {!limits.topP && <small>{t('O DeepSeek Flash fixa Top-P em 1 sem raciocínio.',
      'DeepSeek Flash fixes Top-P at 1 with reasoning off.','DeepSeek Flash fija Top-P en 1 sin razonamiento.')}</small>}
    {(model.provider==='studio'||model.provider==='openrouter') && <small>{t('O servidor escolhido pode ignorar ajustes incompatíveis.',
      'The selected server may ignore unsupported settings.','El servidor seleccionado puede ignorar ajustes no compatibles.')}</small>}
  </>
}

export function SettingsPanel({ access, rates, context, value, apply, save, close, defaults, openKeys, touchInput, enter, setEnter }: Modal & {
  context:ModelContext
  rates:Overrides
  access: Keys, value: Settings, defaults: Settings, apply: (v: Settings) => void, save: (value: Settings) => boolean,
  openKeys: () => void, touchInput:boolean, enter: boolean, setEnter: (v: boolean) => void
}) {
  const [s, set] = useState(value)
  const [keep, setKeep] = useState(false)
  const [fail, setFail] = useState(false)
  const [shortcut, setShortcut] = useState(enter)
  const model = getModel(s.model)
  const change = (patch: Partial<Settings>) => set(withModel(model, { ...s, ...patch }))
  const [choosing, setChoosing] = useState(false)
  if (choosing) return <Dialog key="picker" heading={t('Modelo da conversa', 'Chat model', 'Modelo de la conversación')} close={() => setChoosing(false)}>
    <ModelList rates={rates} context={context} settings={s} access={access} current={model} defaultId={defaults.model}
      select={m => { set(withModel(m,s)); setChoosing(false) }} setDefault={m => { if(save(withModel(m,defaults))) set(withModel(m,s)) }}/>
  </Dialog>
  return <Dialog heading={t('Configurações', 'Settings', 'Configuración')} close={close} className="settings">
    <form onSubmit={async e => {
      e.preventDefault()
      const switched=s.provider!==value.provider || (s.provider==='studio' && s.model!==value.model)
      const destination=s.provider==='studio'?profiles().find(p=>p.id===s.model)?.base ?? model.label:providers[s.provider]
      if (switched && !await ask(t('As próximas mensagens e o contexto desta conversa irão para ', 'Future messages and the context of this chat will be sent to ', 'Los próximos mensajes y el contexto de esta conversación se enviarán a ') + destination + t('. Continuar?', '. Continue?', '. ¿Continuar?'))) return
      if (keep && !save(s)) { setFail(true); return }
      apply(s); if(!touchInput)setEnter(shortcut); close()
    }}>
      <LanguagePicker/>
      <div className="field">{t('Modelo da conversa', 'Chat model', 'Modelo de la conversación')}<button className="brand-option" type="button" onClick={() => setChoosing(true)}>
        <Logo provider={s.provider}/>{model.label}<ChevronRight size={16}/></button></div>
      <ProMode model={model} settings={s} change={change}/>
      {s.vcs?.locked?<small>{t('Raciocínio travado pelo VCS', 'Reasoning locked by VCS', 'Razonamiento bloqueado por VCS')}</small>:<EffortSlider model={model} value={s.effort} change={effort => change({effort})}/>}
      <div className="settings-output">
        <label className="field">{t('Tokens de saída', 'Output tokens', 'Tokens de salida')}
          <input type="number" min={16} max={outputLimit(model)} placeholder={s.provider === 'anthropic' ? String(Math.min(16384,model.maxOutput)) : t('Automático', 'Automatic', 'Automático')}
            value={s.maxTokens ?? ''} onChange={e => change({ maxTokens: e.target.value ? Number(e.target.value) : undefined })}/>
        </label>
      </div>
      <SamplingFields model={model} settings={s} change={change}/>
      <PromptCache settings={s} change={change} chatOnly/>
      <h3>{t('Ferramentas', 'Tools', 'Herramientas')}</h3>
      <Switch title={t('Pesquisar na web', 'Search the web', 'Buscar en la web')} text={model.web ? t('O modelo pode consultar fontes externas.', 'The model can consult external sources.', 'El modelo puede consultar fuentes externas.') : t('Indisponível nesta integração.', 'Unavailable in this integration.', 'No disponible en esta integración.')}
        on={s.web} change={web => change({ web })} disabled={!model.web}/>
      <Switch title={t('Executar código', 'Run code', 'Ejecutar código')} text={model.code ? t('O código roda no ambiente do provedor.', 'Code runs in the provider’s environment.', 'El código se ejecuta en el entorno del proveedor.') : t('Indisponível neste modelo.', 'Unavailable for this model.', 'No disponible para este modelo.')} on={s.code} change={code => change({ code })} disabled={!model.code}/>
      {(s.code || (s.provider === 'openai' && (s.web || s.image))) && <div className="sandbox">
        {s.provider === 'openai' && <>
          {s.code && <label className="field">{t('Memória do sandbox', 'Sandbox memory', 'Memoria del entorno aislado')}
            <select value={s.memory ?? '1g'} onChange={e => change({memory: e.target.value as Settings['memory']})}>
              {['1','4','16','64'].map(n => <option key={n} value={n+'g'}>{n} GB</option>)}
            </select>
            <small>{t('Mais memória pode aumentar o custo do contêiner na OpenAI.', 'More memory may increase the cost of the OpenAI container.', 'Más memoria puede aumentar el coste del contenedor de OpenAI.')}</small>
          </label>}
          <label className="field">{t('Chamadas de ferramentas por resposta', 'Tool calls per reply', 'Llamadas a herramientas por respuesta')}
            <input type="number" min={1} max={100} placeholder={t('Padrão da OpenAI', 'OpenAI default', 'Valor predeterminado de OpenAI')} value={s.toolLimit ?? ''}
              onChange={e => change({toolLimit: e.target.value ? Number(e.target.value) : undefined})}/>
            <small>{t('Limite compartilhado entre código, busca e imagens.', 'Shared limit for code, search and images.', 'Límite compartido entre código, búsquedas e imágenes.')}</small>
          </label>
        </>}
        {s.code && <><Switch title={t('Reutilizar código e saída', 'Reuse code and output', 'Reutilizar código y resultados')} text={t('Reenvia trechos da última execução do mesmo provedor no contexto selecionado. Confira se os logs contêm dados sensíveis.', 'Resends excerpts from the last run with the same provider in the selected context. Check logs for sensitive data.', 'Reenvía fragmentos de la última ejecución del mismo proveedor en el contexto seleccionado. Revisa si los registros contienen datos sensibles.')}
          on={!!s.reuseCode} change={reuseCode => change({reuseCode})}/>
        <small>{t('Arquivos e variáveis do sandbox podem expirar. O Lume não executa código no seu computador.', 'Sandbox files and variables may expire. Lume does not run code on your computer.', 'Los archivos y las variables del entorno aislado pueden caducar. Lume no ejecuta código en tu equipo.')}</small></>}
      </div>}
      <Switch title={t('Gerar imagens', 'Generate images', 'Generar imágenes')} text={model.image ? t('Permite criar ou editar imagens no chat.', 'Create or edit images in the chat.', 'Permite crear o editar imágenes en el chat.') : t('Use Criar ou editar imagem em Ferramentas.', 'Use Create or edit an image under Tools.', 'Usa Crear o editar una imagen en Herramientas.')}
        on={s.image} change={image => change({ image })} disabled={!model.image || model.picture}/>
      <h3>{t('Preferências', 'Preferences', 'Preferencias')}</h3>
      <label className="field">{t('Ao atingir o limite de contexto', 'When the context limit is reached', 'Al alcanzar el límite de contexto')}
        <select value={s.compact ? 'compact' : s.rolling ? 'rolling' : 'ask'}
          onChange={e => change({compact: e.target.value === 'compact', rolling: e.target.value === 'rolling'})}>
          <option value="ask">{t('Perguntar antes de reduzir', 'Ask before reducing context', 'Preguntar antes de reducir el contexto')}</option>
          <option value="compact">{t('Compactar', 'Compact', 'Compactar')}</option>
          <option value="rolling">{t('Rolagem infinita', 'Infinite scrolling', 'Desplazamiento infinito')}</option>
        </select>
      </label>
      <Switch title={t('Reutilizar pesquisas', 'Reuse searches', 'Reutilizar búsquedas')} text={t('Inclui consultas, títulos e links anteriores do mesmo provedor, mesmo com a busca desligada. Pode ocupar até cerca de 1.400 tokens.', 'Includes previous queries, titles and links from the same provider even when search is off. May use up to about 1,400 tokens.', 'Incluye consultas, títulos y enlaces anteriores del mismo proveedor aunque la búsqueda esté desactivada. Puede ocupar hasta unos 1400 tokens.')}
        on={s.recallWeb !== false} change={recallWeb => change({recallWeb})}/>
      {touchInput?<small>{t('Enter insere uma nova linha. Toque na seta para enviar.','Enter adds a line. Tap the arrow to send.','Enter añade una línea. Toca la flecha para enviar.')}</small>:
      <Switch title={t('Enviar com Enter', 'Send with Enter', 'Enviar con Enter')} text={shortcut ? t('Shift + Enter insere uma nova linha.', 'Shift + Enter inserts a new line.', 'Shift + Enter inserta una nueva línea.') : t('Use Ctrl + Enter para enviar.', 'Use Ctrl + Enter to send.', 'Usa Ctrl + Enter para enviar.')}
        on={shortcut} change={setShortcut}/> }
      <Switch title={t('Usar como padrão em novos chats', 'Use as default for new chats', 'Usar como opción predeterminada en chats nuevos')} text={t('Salva modelo, ferramentas e parâmetros. O prompt do sistema e o VCS ficam nesta conversa.', 'Saves the model, tools and parameters. System instructions and VCS stay in this chat.', 'Guarda el modelo, las herramientas y los parámetros. Las instrucciones del sistema y el VCS se quedan en este chat.')}
        on={keep} change={setKeep}/>
      {fail && <p role="alert" className="error">{t('Sem espaço para salvar o padrão. Desmarque a opção para aplicar só nesta conversa.', 'Not enough space to save defaults. Uncheck this option to apply settings to this chat only.', 'No hay espacio para guardar la configuración predeterminada. Desmarca esta opción para aplicarla solo a esta conversación.')}</p>}
      <div className="buttons">
        <button type="button" className="plain" onClick={openKeys}><KeyRound size={16}/> {t('Chaves de API', 'API keys', 'Claves de API')}</button>
        <button className="primary">{t('Aplicar', 'Apply', 'Aplicar')}</button>
      </div>
    </form>
  </Dialog>
}
