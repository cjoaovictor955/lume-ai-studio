import {ask} from './interface.ts'
import {useRef,useState,useEffect} from 'react'
import {ChevronRight,ImagePlus,Plus,Server,Trash2,Star} from 'lucide-react'
import {getModel,imageDefaults,imageModels,engines,isModelId,pictureModel,withModel,type Model} from '../shared/models.ts'
import type {ImageOptions,Settings} from '../shared/types.ts'
import {validPicture} from '../server/images.ts'
import {Dialog,IconButton,Switch} from './common.tsx'
import type {Keys} from './chat.ts'
import {profiles,addConnection,removeConnection,discoverModels,type Profile} from './connections.ts'

const presets=[
  {name:'Ollama',base:'http://127.0.0.1:11434/v1',kind:'chat'},
  {name:'LM Studio',base:'http://127.0.0.1:1234/v1',kind:'chat'},
  {name:'Chat · API compatível',base:'',kind:'chat'},
  {name:'Stable Diffusion WebUI',base:'http://127.0.0.1:7860',kind:'sd'},
  {name:'Imagens · API compatível',base:'',kind:'images'},
] as const
export function Studio({images,current,access,apply,close,defaultId,favorite,masked}:{
  images:boolean,current:Settings,access:Keys,apply:(s:Settings)=>void,close:()=>void,defaultId:string,
  favorite:(m:Model)=>void,masked:boolean
}) {
  const [list,setList]=useState(profiles)
  const [page,show]=useState<'models'|'image'|'add'>(images?'image':'models')
  const [preset,pick]=useState(images?3:0)
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  const local=list.filter(p=>p.kind!=='chat').map(p=>getModel(p.id))
  const initial=getModel(current.model)
  const [active,select]=useState(initial.picture && !initial.unavailable?initial.id:
    local[0]?.id ?? imageModels.find(m=>m.provider!=='studio' && access[m.provider])?.id ?? imageModels[0].id)
  const [options,setOptions]=useState<ImageOptions>(current.picture ?? imageDefaults)
  const choices=[...local,...imageModels]
  if(initial.picture && !initial.unavailable && !choices.some(m=>m.id===initial.id)) choices.push(initial)
  const [custom,setCustom]=useState('')
  const [service,setService]=useState<'openai'|'gemini'|'openrouter'>('openai')
  const model=active==='manual'?pictureModel(service,custom.trim()):getModel(active)
  const kind=list.find(p=>p.id===model.id)?.kind
  const sd=kind==='sd', precise=sd || kind==='images' || model.provider==='openai'
  const legacy=model.provider==='openai' && model.apiId?.startsWith('gpt-image-1')
  const update=(patch:Partial<ImageOptions>)=>setOptions(o=>({...o,...patch}))
  function go(to:typeof page) {fail('');show(to)}
  function confirm() {
    if(active==='manual' && !isModelId(custom.trim())) return fail('Confira o ID do modelo.')
    if(!validPicture(options)) return fail('Confira a resolução e os parâmetros avançados.')
    if(masked && !precise) return fail('Para editar uma seleção, use GPT Image, WebUI ou uma API compatível com máscaras.')
    apply({...withModel(model,current),picture:options})
  }
  async function remove(p:Profile) {
    if(!await ask('Remover a conexão '+p.name+' e a chave deste aparelho? As conversas serão mantidas.','Remover','Remover conexão?')) return
    wait(true)
    try {
      await removeConnection(p.id)
      setList(profiles())
      if(p.id===active) select(imageModels[0].id)
    } catch {fail('Não foi possível remover esta conexão.')}
    finally {wait(false)}
  }
  return <Dialog className="studio" heading={page==='image'?'Criar ou editar imagem':page==='add'?'Adicionar modelo':'Meus modelos'} close={close}>
    {page==='add'?<ConnectionForm preset={preset} pick={pick} back={()=>go('models')} saved={id=>{
      setList(profiles())
      if(getModel(id).picture){select(id);setOptions(imageDefaults);go('image')}
      else apply(withModel(getModel(id),current))
    }}/>:page==='models'?<>
      <p>Conecte um servidor local ou uma API compatível com OpenAI.</p>
      {list.map(p=><div className="row saved-engine" key={p.id}>
        <button disabled={busy} onClick={()=>{
          if(p.kind==='chat') apply(withModel(getModel(p.id),current))
          else {select(p.id);setOptions(imageDefaults);go('image')}
        }}>
          {p.kind==='chat'?<Server size={18}/>:<ImagePlus size={18}/>}
          <span>{p.name}<small>{new URL(p.base).host}</small></span>
        </button>
        <IconButton label="Definir como padrão" aria-pressed={p.id===defaultId} onClick={()=>favorite(getModel(p.id))}><Star size={16}/></IconButton>
        <IconButton label={'Remover '+p.name} disabled={busy} onClick={()=>void remove(p)}><Trash2 size={16}/></IconButton>
      </div>)}
      <button className="brand-option" onClick={()=>go('add')}><Plus size={18}/>Adicionar modelo<ChevronRight size={16}/></button>
      <button className="brand-option" onClick={()=>go('image')}><ImagePlus size={18}/>Criar ou editar imagem<ChevronRight size={16}/></button>
    </>:<>
      <p>Descreva a imagem no chat. Para editar, anexe uma referência ou pinte a área que deseja mudar.</p>
      <label className="field">Modelo<select value={active} onChange={e=>{select(e.target.value);setOptions(imageDefaults);fail('')}}>
        {choices.map(m=><option key={m.id} value={m.id}>{engines[m.provider]} · {m.label}</option>)}
        <option value="manual">Outro ID de modelo…</option>
      </select></label>
      {active==='manual' && <div className="picture-grid">
        <label className="field">Serviço<select value={service} onChange={e=>{setService(e.target.value as typeof service);setOptions(imageDefaults)}}>
          <option value="openai">OpenAI</option><option value="gemini">Google</option><option value="openrouter">OpenRouter</option>
        </select></label>
        <label className="field">ID da API<input value={custom} spellCheck={false} onChange={e=>setCustom(e.target.value)}/></label>
      </div>}
      <button className="connect-link" onClick={()=>{pick(3);go('add')}}><Plus size={16}/>Modelo local ou outra API</button>
      <div className="ratios" aria-label="Proporção">
        {(['auto','1:1','3:2','2:3','16:9','9:16'] as const).filter(r=>!legacy || !r.includes('9')).map(r=>{
          const [w,h]=r.split(':').map(Number)
          return <button key={r} data-hint={r==='auto'?'Proporção automática':'Proporção '+r}
            aria-pressed={!options.width && options.ratio===r} onClick={()=>update({ratio:r,width:undefined,height:undefined})}>
            {r==='auto'?<ImagePlus size={17}/>:<i style={{width:21*w/Math.max(w,h),height:21*h/Math.max(w,h)}}/>}
            {r==='auto'?'Auto':r}</button>
        })}
      </div>
      <div className="picture-grid">
        {model.provider==='gemini'?<label className="field">Resolução<select value={options.resolution??''} onChange={e=>update({resolution:e.target.value as ImageOptions['resolution'] || undefined})}>
          <option value="">Automática</option><option>1K</option><option>2K</option><option>4K</option>
        </select></label>:<label className="field" data-hint="Qualidade maior pode demorar e custar mais">Qualidade<select value={options.quality} onChange={e=>update({quality:e.target.value as ImageOptions['quality']})}>
          <option value="auto">Automática</option><option value="low">Rápida</option><option value="medium">Média</option><option value="high">Alta</option>
        </select></label>}
        {precise && !legacy && <label className="field">Resolução<select value={options.width!==undefined?'manual':'auto'} onChange={e=>update(e.target.value==='manual'?{width:1024,height:1024}:{width:undefined,height:undefined})}>
          <option value="auto">Automática</option><option value="manual">Personalizada</option></select></label>}
      </div>
      {options.width!==undefined && <div className="picture-grid">
        {(['width','height'] as const).map(k=><label className="field" key={k}>{k==='width'?'Largura':'Altura'} (px)
          <input type="number" min={64} step={sd?8:16} value={options[k]||''} onChange={e=>update({[k]:+e.target.value})}/></label>)}
      </div>}
      {precise && <details><summary>Ajustes avançados</summary>
        {sd?<><div className="picture-grid">
          <label className="field" data-hint="Repita a semente para reduzir variações">Semente<input type="number" min="0" placeholder="Aleatória" value={options.seed??''} onChange={e=>update({seed:e.target.value?+e.target.value:undefined})}/></label>
          <label className="field">Passos<input type="number" min="1" max="150" placeholder="Auto" value={options.steps??''} onChange={e=>update({steps:e.target.value?+e.target.value:undefined})}/></label>
        </div>
        <label className="field">Intensidade na edição · {Math.round((options.strength??.55)*100)}%<input type="range" min={0} max={1} step={.01} value={options.strength??.55} onChange={e=>update({strength:+e.target.value})}/></label>
        <label className="field">Prompt negativo<textarea placeholder="O que evitar" value={options.negative??''} onChange={e=>update({negative:e.target.value})}/></label></>:<>
        {model.apiId?.startsWith('gpt-image-2.5-') && <label className="field" data-hint="Ajusta o planejamento antes de renderizar a imagem">Complexidade<select value={options.complexity??''} onChange={e=>update({complexity:e.target.value as ImageOptions['complexity'] || undefined})}>
          <option value="">Automática</option><option value="low">Baixa</option><option value="medium">Média</option><option value="high">Alta</option>
        </select></label>}
        <label className="field">Formato<select value={options.format??'png'} onChange={e=>update({format:e.target.value as ImageOptions['format'],transparent:false})}>
          <option value="png">PNG</option><option value="jpeg">JPEG</option><option value="webp">WebP</option></select></label>
        <Switch title="Fundo transparente" on={!!options.transparent} change={transparent=>update({transparent})} disabled={options.format==='jpeg'}/>
        </>}
        <Switch title="Preservar fora da seleção" text="Com máscara, mantém as dimensões originais e salva em PNG." on={options.preserve!==false} change={preserve=>update({preserve})}/>
      </details>}
      <small>{precise?'Use um modelo com suporte a máscaras para editar uma área.':'Edição com referência inteira, sem máscara.'} Só a mensagem atual, o prompt do sistema e os anexos atuais serão enviados.</small>
      <div className="buttons">
        <button onClick={()=>go('models')}>Meus modelos</button>
        <button className="primary" onClick={confirm}>Usar no chat</button>
      </div>
    </>}
    {error && <p className="error" role="alert">{error}</p>}
  </Dialog>
}

function ConnectionForm({preset,pick,back,saved}:{preset:number,pick:(i:number)=>void,back:()=>void,saved:(id:string)=>void}) {
  const type=presets[preset].kind
  const [url,address]=useState<string>(presets[preset].base)
  const [key,secret]=useState('')
  const [id,select]=useState('')
  const [context,limit]=useState('')
  const [items,set]=useState<Awaited<ReturnType<typeof discoverModels>>>([])
  const [error,fail]=useState('')
  const [busy,wait]=useState(false)
  const request=useRef<AbortController|null>(null)
  useEffect(()=>()=>request.current?.abort(),[])
  async function load() {
    wait(true);fail('')
    const abort=request.current=new AbortController()
    try {
      const list=await discoverModels(url,key.trim(),type==='sd',AbortSignal.any([AbortSignal.timeout(15000),abort.signal]))
      set(list)
      if(list.length===1) choose(list[0].id,list)
      if(!list.length) fail('Catálogo vazio. Digite o ID manualmente.')
    } catch {fail('Confira o servidor, a chave e o CORS para '+location.origin+'. Também é possível digitar o ID.')}
    finally {wait(false)}
  }
  function choose(value:string,list=items) {
    select(value)
    limit(String(list.find(m=>m.id===value)?.context??''))
  }
  async function save(form:FormData) {
    wait(true);fail('')
    try {
      const model=id.trim()
      saved(await addConnection({kind:type,base:url,model,key:key.trim(),stream:!form.has('single'),
        name:String(form.get('name')||'').trim() || model || 'Stable Diffusion',context:context?Number(context):undefined}))
    } catch(e) {fail(e instanceof Error?e.message:'Falha ao salvar o modelo.')}
    finally {wait(false)}
  }
  return <form onSubmit={e=>{e.preventDefault();void save(new FormData(e.currentTarget))}}>
    <label className="field">Conexão<select disabled={busy} value={preset} onChange={e=>{
      const idx=+e.target.value;pick(idx);address(presets[idx].base);secret('');set([]);choose('',[]);fail('')
    }}>{presets.map((p,i)=><option value={i} key={p.name}>{p.name}</option>)}</select></label>
    <label className="field">URL base<input type="url" required disabled={busy} value={url} placeholder="https://servidor.exemplo/v1" spellCheck={false}
      onChange={e=>{address(e.target.value);secret('');set([]);choose('',[])}}/></label>
    <label className="field">Chave Bearer · opcional<input autoComplete="off" disabled={busy} type="password" value={key} onChange={e=>secret(e.target.value)}/></label>
    <button type="button" disabled={!url || busy} className="connect-link" onClick={()=>void load()}>Buscar modelos</button>
    <label className="field">{type==='sd'?'Checkpoint · opcional':'ID do modelo'}<input list="available-models" required={type!=='sd'} value={id}
      placeholder={type==='sd'?'Usar o carregado no servidor':'Digite ou escolha na lista'} spellCheck={false} onChange={e=>choose(e.target.value)}/></label>
    <datalist id="available-models">{items.map(m=><option value={m.id} key={m.id}/>)}</datalist>
    {items.length>1 && <select aria-label="Modelos encontrados" onChange={e=>choose(e.target.value)} value={id}><option value="">{items.length} modelos encontrados</option>{items.map(m=><option value={m.id} key={m.id}>{m.id}</option>)}</select>}
    <details><summary>Mais opções</summary>
      <label className="field">Apelido<input name="name" placeholder="Nome na lista"/></label>
      {type==='chat' && <><label className="field">Janela de contexto<input type="number" min="256" step="1" value={context} onChange={e=>limit(e.target.value)} placeholder="Automática ou estimada"/></label>
        <label className="row"><input type="checkbox" name="single"/>Servidor sem streaming</label></>}
    </details>
    <small>Use servidores de confiança. A chave fica no cofre deste aparelho e segue para o endereço indicado. No celular, localhost é o próprio celular.</small>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="buttons"><button type="button" disabled={busy} onClick={back}>Voltar</button><button disabled={busy} className="primary">Salvar e usar</button></div>
  </form>
}
