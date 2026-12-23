import {ask} from './interface.ts'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { FlaskConical, Blocks, TextQuote, Server, ChevronLeft, ChevronRight, RefreshCw, Brain, Check, CodeXml, FileDown, Globe, Image, Infinity as InfinityIcon, Minimize2, Settings2, ExternalLink, KeyRound, Search, Star } from 'lucide-react'
import { rememberModels, effortLabels, getModel, models, engines as providers, withModel, type Model } from '../shared/models.ts'
import type { Effort, Provider, Settings } from '../shared/types.ts'
import { download, exportFields, exportParts, plainOptions, modelTitle, type ExportOptions, keys, number, pages, short, type Conversation, type Keys } from './chat.ts'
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
      setError(e instanceof TypeError ? 'O servidor local não respondeu.' : (e as Error).message)
    } finally { setBusy(false) }
  }
  return <Dialog heading="Chaves de API" close={close}>
    <div className="provider-tabs">
      {(Object.keys(brands) as Provider[]).map(p =>
        <button key={p} aria-pressed={p === provider} disabled={busy} onClick={() => {
          setValue(''); setError(''); select(p)
        }}>{p === 'gemini' ? 'Gemini' : providers[p]}{state[p] && <Check size={14}/>}</button>)}
    </div>
    <form onSubmit={e => { e.preventDefault(); void change() }}>
      <label className="field">{state[provider] ? 'Substituir chave' : 'Chave da API'} · {providers[provider]}
        <input data-focus autoComplete="off" spellCheck={false} type="password" required
          placeholder={state[provider] ? 'Chave configurada' : 'Cole sua chave aqui'}
          value={value} onChange={e => setValue(e.target.value)}/>
      </label>
      {pages && <Switch title="Lembrar neste navegador" on={remember} change={setRemember} disabled={busy}
        text={remember ? 'Salva a chave criptografada neste perfil. Use só em dispositivos pessoais.' :
          'A nova chave vale até recarregar a aba e substitui a cópia salva.'}/>}
      <p>{pages ? 'O navegador envia a chave ao provedor. Scripts e extensões com acesso ao site podem usá-la.' : 'A chave fica na memória do servidor local por até 4 horas sem uso.'} A chave é usada ao abrir o catálogo da empresa ou enviar mensagens. O uso pode gerar cobranças.</p>
      {provider === 'openrouter' && <p>O OpenRouter encaminha o conteúdo ao provedor que executa o modelo. Confira as regras de privacidade e os preços da sua conta.</p>}
      <a className="inline-link" target="_blank" rel="noreferrer" href={links[provider]}>Obter chave em {providers[provider]} <ExternalLink size={14}/></a>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="buttons">
        {state[provider] && <button type="button" className="danger" disabled={busy} onClick={() => void change(true)}>Remover chave</button>}
        <button className="primary" disabled={!value.trim() || busy}><KeyRound size={16}/> {pages && !remember ? 'Usar nesta aba' : 'Salvar chave'}</button>
      </div>
    </form>
  </Dialog>
}

export function SystemPanel({ settings, apply, close }: Modal & {
  settings: Settings, apply: (value: Settings) => void
}) {
  const [text, setText] = useState(settings.system)
  return <Dialog heading="Prompt do sistema" className="system" close={close}>
    <p>Defina como o modelo deve responder nesta conversa. O editor não limita caracteres. O texto ocupa espaço na janela de contexto.</p>
    <textarea data-focus aria-label="Instruções do sistema" placeholder="Ex.: Responda em português, explique as decisões e inclua exemplos práticos."
      value={text} onChange={e => setText(e.target.value)}/>
    <div className="buttons">
      <small>{number(text.length)} caracteres</small>
      <button type="button" className="plain" onClick={() => setText('')}>Limpar</button>
      <button className="primary" onClick={() => { apply({ ...settings, system: text }); close() }}>Aplicar</button>
    </div>
  </Dialog>
}

const brands: Record<Provider,string> = {
  openai:'OpenAI', anthropic:'Anthropic', gemini:'Google', groq:'Groq', openrouter:'OpenRouter', deepseek:'DeepSeek',
}
async function discover(provider: Provider, signal: AbortSignal): Promise<Model[]> {
  if (pages) return (await import('./direct.ts')).listModels(provider,signal)
  const response = await fetch('/api/models',{ method:'POST', signal,
    headers:{ 'Content-Type':'application/json','X-Lume':'1' }, body:JSON.stringify({provider}) })
  if (!response.ok) throw new Error('Falha ao consultar modelos.')
  return response.json()
}

export function ModelList({ current, defaultId, select, setDefault, access, studio, images }: {
  studio?:()=>void, images?:()=>void
  current: Model, defaultId: string, select: (v: Model) => void, setDefault: (v: Model) => void, access: Keys
}) {
  const [query, setQuery] = useState('')
  const [brand, choose] = useState<Provider>()
  const [remote, setRemote] = useState<Model[]>()
  const [failed, fail] = useState(false)
  const [refresh, reload] = useState(0)
  const connected = !!brand && access[brand]
  useEffect(() => {
    if (!brand || !connected) return
    const abort = new AbortController()
    discover(brand,AbortSignal.any([abort.signal,AbortSignal.timeout(22000)])).then(list => {
      if (abort.signal.aborted) return
      rememberModels(list)
      setRemote(list)
    }).catch(() => { if (!abort.signal.aborted) fail(true) })
    return () => abort.abort()
  },[brand,connected,refresh])
  const clean = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, '')
  const favorite = getModel(defaultId)
  const local = favorite.apiId && !models.some(m => m.id === favorite.id) ? [favorite,...models] : models
  const list = remote ?? local.filter(m => !brand || m.provider === brand)
  const term = clean(query)
  const matches = term ? list.filter(m => clean(providers[m.provider] + m.label + (m.apiId ?? m.id)).includes(term)) : list
  const searching = !!query.trim()
  return <div className="model-list">
    <div className="catalog-head">
      {brand && <div className="row">
        <button onClick={() => { choose(undefined); setQuery(''); setRemote(undefined); fail(false) }}>
          <ChevronLeft size={16}/><Logo provider={brand}/>{brands[brand]}</button>
        {connected && <IconButton label="Atualizar catálogo" disabled={!remote && !failed}
          onClick={() => { setRemote(undefined); fail(false); reload(n=>n+1) }}><RefreshCw size={15}/></IconButton>}
      </div>}
      <label className="searchbox"><Search size={16}/><input type="search" aria-label="Buscar modelo"
        placeholder={brand ? 'Buscar em ' + brands[brand] : 'Buscar modelo ou empresa'} value={query} onChange={e => setQuery(e.target.value)}/></label>
    </div>
    {!brand && !searching && <button className="brand-option default-model" disabled={favorite.unavailable}
      onClick={() => select(favorite)} data-hint={modelTitle(favorite.id)}>
      <Star size={16} fill="currentColor"/><span>{modelTitle(favorite.id)}</span><small>Padrão</small>
    </button>}
    {!brand && studio && <button className="brand-option" onClick={studio}><Server size={18}/>Modelos locais e APIs<ChevronRight size={15}/></button>}
    {!brand && images && <button className="brand-option" onClick={images}><Image size={18}/>Criar ou editar imagem<ChevronRight size={15}/></button>}
    {!brand && (Object.keys(brands) as Provider[]).filter(p => !searching || clean(providers[p]).includes(term)).map(p =>
      <button className="brand-option" key={p} onClick={() => { choose(p); setQuery('') }}>
        <Logo provider={p}/>{brands[p]}<small>{current.provider === p ? 'Atual' : access[p] ? 'Conectado' : ''}</small><ChevronRight size={15}/>
      </button>)}
    {brand && <small role="status" className="footnote">{!connected ? 'Lista local · Configure a chave para ver o catálogo completo.' :
      failed ? 'Falha na consulta. Mostrando a lista local.' : remote ? remote.length + (remote.length === 1 ? ' modelo da conta' : ' modelos da conta') : 'Consultando a conta…'}</small>}
    {(brand || searching) && <>
      {!matches.length && <small className="footnote">Nenhum modelo encontrado.</small>}
      {matches.map(m => <div className="row model-entry" key={m.id}>
        <button disabled={m.unavailable} data-hint={m.apiId ?? m.id} aria-pressed={m.id === current.id} onClick={() => select(m)}>
          {!brand && <Logo provider={m.provider}/>}<span>{brand ? m.label.replace(/^(Groq|OpenRouter|DeepSeek) · /,'') : modelTitle(m.id)}</span>
          <small>{m.unavailable ? 'Fora do chat' : m.picture ? 'Imagem' : m.estimated ? '≈' + short(m.context) : short(m.context)}</small>{m.id === current.id && <Check size={15}/>}
        </button>
        {!m.unavailable && <IconButton label={m.id === defaultId ? modelTitle(m.id) + ' é o padrão' : 'Definir ' + modelTitle(m.id) + ' como padrão'}
          aria-pressed={m.id === defaultId} onClick={() => setDefault(m)}>
          <Star size={16} fill={m.id === defaultId ? 'currentColor' : 'none'}/>
        </IconButton>}
      </div>)}
      <small className="footnote">A estrela define o padrão das novas conversas.</small>
    </>}
  </div>
}

export function EffortSlider({ model, value, change }: { model: Model, value: Effort, change: (effort: Effort) => void }) {
  const [drag, setDrag] = useState<number>()
  if (model.efforts.length < 2) return <small className="footnote">Raciocínio automático · sem ajustes para este modelo</small>
  const max = model.efforts.length - 1
  const current = Math.min(max, Math.max(0,drag ?? model.efforts.indexOf(value)))
  const label = effortLabels[model.efforts[current]]
  return <div className="effort-slider">
    <div className="row"><Brain size={17}/>Raciocínio<output>{label}</output></div>
    <div className="slider-line">
      <div className="track">
        <div className="fill" style={{transform: 'scaleX(' + current / max + ')'}}/>
        {model.efforts.map((v,i) => <i key={v} className={i <= current ? 'lit' : ''}/>)}
        <span style={{transform:'translateX(' + current / max * 100 + '%)'}}/>
      </div>
      <input type="range" min={0} max={max} step={1} value={current} aria-label="Raciocínio" aria-valuetext={label}
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setDrag(current) }} onPointerCancel={() => setDrag(undefined)}
        onPointerUp={e => { change(model.efforts[e.currentTarget.valueAsNumber]); setDrag(undefined) }}
        onChange={e => drag === undefined ? change(model.efforts[e.target.valueAsNumber]) : setDrag(e.target.valueAsNumber)}/>
    </div>
    <div className="ends"><small>{effortLabels[model.efforts[0]]}</small><small>{effortLabels[model.efforts[max]]}</small></div>
    <small className="effort-note">{model.efforts[current] === 'auto'
      ? 'O modelo decide e pode pular o raciocínio. Escolha um nível para solicitá-lo.'
      : model.efforts[current] === 'none' ? 'Raciocínio desativado para os próximos envios.'
        : 'O texto aparece no chat quando o provedor o disponibiliza.'}</small>
  </div>
}

export function ToolsPanel({ value, apply, more, images, prompts,workshop,lab }: {
  lab:()=>void
  workshop:()=>void
  prompts:()=>void
  images:()=>void
  value: Settings, apply: (s: Settings) => void, more: () => void
}) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const menu = box.current!
    const anchor = menu.parentElement!
    const position = () => {
      const parent = menu.offsetParent ?? anchor
      const rect = parent.getBoundingClientRect()
      const mobile = parent !== anchor
      const top = mobile ? document.querySelector('main header')?.getBoundingClientRect().bottom ?? 0 : 0
      menu.style.maxHeight = Math.max(60, rect.top - top - 20) + 'px'
      menu.style.left = Math.min(innerWidth-rect.left-menu.offsetWidth-10,Math.max(mobile ? 0 : -40, 10 - rect.left)) + 'px'
    }
    position()
    const resize = new ResizeObserver(position)
    resize.observe(anchor.closest('.composer') ?? anchor)
    window.addEventListener('resize', position)
    document.addEventListener('scroll', position, true)
    return () => {
      resize.disconnect()
      window.removeEventListener('resize', position)
      document.removeEventListener('scroll', position, true)
    }
  }, [])
  const model = getModel(value.model)
  const change = (patch: Partial<Settings>) => apply(withModel(model, { ...value, ...patch }))
  return <div className="popup toolbox" role="group" id="tools" aria-label="Ferramentas" ref={box}>
    <button onClick={images}><Image size={18}/>Criar ou editar imagem<ChevronRight size={14}/></button>
    {!model.picture && !value.vcs?.locked && <EffortSlider model={model} value={value.effort} change={effort => change({effort})}/>}
    <div className="tool-divider"/>
    {([['web', 'Pesquisar na web', Globe], ['code', 'Executar código', CodeXml],
      ['image', 'Imagens no chat', Image]] as const).map(([key, name, Icon]) =>
      !model.picture && model[key] && <button key={key} role="switch" aria-checked={value[key]} onClick={() => change({ [key]: !value[key] })}>
        <Icon size={17}/>{name}<span className="switch"/>
      </button>)}
    <div className="tool-divider"/>
    <button onClick={prompts}><TextQuote size={17}/>Prompts<kbd>Ctrl /</kbd></button>
    <button onClick={lab}><FlaskConical size={17}/>Modo Teste<ChevronRight size={14}/></button>
    <button onClick={workshop}><Blocks size={17}/>VCS e extensões<ChevronRight size={14}/></button>
    <button onClick={more}><Settings2 size={17}/>Mais ajustes</button>
  </div>
}

export function ExportPanel({ chat, close }: Modal & { chat: Conversation }) {
  const [options, setOptions] = useState<ExportOptions>(plainOptions)
  const [markdown, setMarkdown] = useState(false)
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
  }, [chat, options, markdown])
  return <Dialog heading="Exportar conversa" className="export-panel" close={close}>
    <div className="formats">
      <button aria-pressed={!markdown} onClick={() => setMarkdown(false)}>Texto (.txt)</button>
      <button aria-pressed={markdown} onClick={() => setMarkdown(true)}>Markdown (.md)</button>
    </div>
    <div className="sections">
      {(Object.keys(exportFields) as (keyof ExportOptions)[]).map(key =>
        <label key={key}><input type="checkbox" checked={!!options[key]}
          onChange={e => setOptions({ ...options, [key]: e.target.checked })}/>{exportFields[key]}</label>)}
    </div>
    <small>Inclui apenas dados disponíveis. Links e código escritos nas respostas fazem parte do texto.</small>
    <details><summary>Prévia · {number(count)} caracteres · ≈ {number(Math.ceil(count / 3.5))} tokens</summary>
      <pre>{preview || 'Nenhum conteúdo selecionado.'}</pre>
    </details>
    <div className="buttons">
      <button className="plain" onClick={() => { setOptions(plainOptions); setMarkdown(false) }}>Só conversa</button>
      <button className="primary" disabled={!count} onClick={() => download(chat, parts, markdown)}><FileDown size={16}/>Baixar {markdown ? '.md' : '.txt'}</button>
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
  return <Dialog heading={reason ? 'Limite de contexto' : 'Gerenciar contexto'} className="context-options" close={close}>
    <p>{reason || 'Escolha como usar o histórico nesta conversa. As mensagens originais ficam intactas.'}</p>
    <small>≈ {number(tokens)} tokens · Meta de entrada de {number(budget)}</small>
    <button aria-pressed={!!settings.compact} onClick={() => mode(true, false)}>
      <Minimize2 size={19}/><span>Compactar<small>Prioriza o início, os fixados, os assuntos relevantes e os trechos recentes. Meta de 32 mil tokens.</small></span>
    </button>
    <button aria-pressed={!!settings.rolling} onClick={() => mode(false, true)}>
      <InfinityIcon size={20}/><span>Rolagem infinita<small>Retira as mensagens mais antigas do envio à medida que a conversa cresce. Preserva os fixados.</small></span>
    </button>
    <button disabled={!chat.turns.length} onClick={onExport}>
      <FileDown size={19}/><span>Exportar conversa<small>Comece com texto puro e escolha o que incluir. O arquivo ainda precisa caber no novo chat.</small></span>
    </button>
    {(settings.compact || settings.rolling) && <button className="reset-mode" onClick={() => mode(false, false)}>Voltar a perguntar ao atingir o limite</button>}
  </Dialog>
}

export function SettingsPanel({ access, value, apply, save, close, defaults, openKeys, enter, setEnter }: Modal & {
  access: Keys, value: Settings, defaults: Settings, apply: (v: Settings) => void, save: (value: Settings) => boolean,
  openKeys: () => void, enter: boolean, setEnter: (v: boolean) => void
}) {
  const [s, set] = useState(value)
  const [keep, setKeep] = useState(false)
  const [fail, setFail] = useState(false)
  const [shortcut, setShortcut] = useState(enter)
  const model = getModel(s.model)
  const change = (patch: Partial<Settings>) => set(withModel(model, { ...s, ...patch }))
  const [choosing, setChoosing] = useState(false)
  if (choosing) return <Dialog key="picker" heading="Modelo da conversa" close={() => setChoosing(false)}>
    <ModelList access={access} current={model} defaultId={defaults.model}
      select={m => { set(withModel(m,s)); setChoosing(false) }} setDefault={m => save(withModel(m,defaults))}/>
  </Dialog>
  return <Dialog heading="Configurações" close={close} className="settings">
    <form onSubmit={async e => {
      e.preventDefault()
      if (s.provider !== value.provider && !await ask('As próximas mensagens e o contexto desta conversa irão para ' + providers[s.provider] + '. Continuar?')) return
      if (keep && !save(s)) { setFail(true); return }
      apply(s); setEnter(shortcut); close()
    }}>
      <div className="field">Modelo da conversa<button className="brand-option" type="button" onClick={() => setChoosing(true)}>
        <Logo provider={s.provider}/>{model.label}<ChevronRight size={16}/></button></div>
      {s.vcs?.locked?<small>Raciocínio travado pelo VCS</small>:<EffortSlider model={model} value={s.effort} change={effort => change({effort})}/>}
      <div className="settings-output">
        <label className="field">Tokens de saída
          <input type="number" min={16} max={model.maxOutput} placeholder={s.provider === 'anthropic' ? '16384' : 'Automático'}
            value={s.maxTokens ?? ''} onChange={e => change({ maxTokens: e.target.value ? Number(e.target.value) : undefined })}/>
        </label>
      </div>
      {model.temperature && s.effort === 'none' && <label className="field">Temperatura (0 a 2)
        <input type="number" min="0" max="2" step="0.01" placeholder="Automático" value={s.temperature ?? ''}
          onChange={e => change({ temperature: e.target.value ? Number(e.target.value) : undefined })}/>
      </label>}
      <h3>Ferramentas</h3>
      <Switch title="Pesquisar na web" text={model.web ? 'O modelo pode consultar fontes externas.' : 'Indisponível nesta integração.'}
        on={s.web} change={web => change({ web })} disabled={!model.web}/>
      <Switch title="Executar código" text={model.code ? "O código roda no ambiente do provedor." : "Indisponível neste modelo."} on={s.code} change={code => change({ code })} disabled={!model.code}/>
      {(s.code || (s.provider === 'openai' && (s.web || s.image))) && <div className="sandbox">
        {s.provider === 'openai' && <>
          {s.code && <label className="field">Memória do sandbox
            <select value={s.memory ?? '1g'} onChange={e => change({memory: e.target.value as Settings['memory']})}>
              {['1','4','16','64'].map(n => <option key={n} value={n+'g'}>{n} GB</option>)}
            </select>
            <small>Mais memória pode aumentar o custo do contêiner na OpenAI.</small>
          </label>}
          <label className="field">Chamadas de ferramentas por resposta
            <input type="number" min={1} max={100} placeholder="Padrão da OpenAI" value={s.toolLimit ?? ''}
              onChange={e => change({toolLimit: e.target.value ? Number(e.target.value) : undefined})}/>
            <small>Limite compartilhado entre código, busca e imagens.</small>
          </label>
        </>}
        {s.code && <><Switch title="Reutilizar código e saída" text="Reenvia trechos da última execução do mesmo provedor no contexto selecionado. Confira se os logs contêm dados sensíveis."
          on={!!s.reuseCode} change={reuseCode => change({reuseCode})}/>
        <small>Arquivos e variáveis do sandbox podem expirar. O Lume não executa código no seu computador.</small></>}
      </div>}
      <Switch title="Gerar imagens" text={model.image ? 'Permite criar ou editar imagens no chat.' : 'Use Criar ou editar imagem em Ferramentas.'}
        on={s.image} change={image => change({ image })} disabled={!model.image || model.picture}/>
      <h3>Preferências</h3>
      <label className="field">Ao atingir o limite de contexto
        <select value={s.compact ? 'compact' : s.rolling ? 'rolling' : 'ask'}
          onChange={e => change({compact: e.target.value === 'compact', rolling: e.target.value === 'rolling'})}>
          <option value="ask">Perguntar antes de reduzir</option>
          <option value="compact">Compactar</option>
          <option value="rolling">Rolagem infinita</option>
        </select>
      </label>
      <Switch title="Reutilizar pesquisas" text="Inclui consultas, títulos e links anteriores do mesmo provedor, mesmo com a busca desligada. Pode ocupar até cerca de 1.400 tokens."
        on={s.recallWeb !== false} change={recallWeb => change({recallWeb})}/>
      <Switch title="Enviar com Enter" text={shortcut ? 'Shift + Enter insere uma nova linha.' : 'Use Ctrl + Enter para enviar.'}
        on={shortcut} change={setShortcut}/>
      <Switch title="Usar como padrão em novos chats" text="Salva modelo, ferramentas, parâmetros e prompt do sistema no perfil atual."
        on={keep} change={setKeep}/>
      {fail && <p role="alert" className="error">Sem espaço para salvar o padrão. Desmarque a opção para aplicar só nesta conversa.</p>}
      <div className="buttons">
        <button type="button" className="plain" onClick={openKeys}><KeyRound size={16}/> Chaves de API</button>
        <button className="primary">Aplicar</button>
      </div>
    </form>
  </Dialog>
}
