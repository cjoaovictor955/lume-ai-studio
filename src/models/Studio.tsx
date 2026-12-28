import {TextArea} from '../ui/PanelGrip.tsx'
import {t} from '../ui/i18n.ts'
import {ask} from '../ui/interface.ts'
import {useRef,useState,useEffect} from 'react'
import {ChevronRight,ImagePlus,Plus,Server,Trash2,Star} from 'lucide-react'
import {getModel,imageDefaults,imageModels,engines,isModelId,pictureModel,withModel,type Model} from '../../shared/models.ts'
import type {ImageOptions,Settings} from '../../shared/types.ts'
import {validPicture,allowedImageSize} from '../../server/providers/images.ts'
import {PublicError} from '../../server/transport.ts'
import {Dialog,IconButton,Switch} from '../ui/common.tsx'
import type {Keys} from '../chat/chat.ts'
import {profiles,addConnection,removeConnection,discoverModels,type Profile} from './connections.ts'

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
    if(active==='manual' && !isModelId(custom.trim())) return fail(t('Confira o ID do modelo.', 'Check the model ID.', 'Revisa el ID del modelo.'))
    if(!validPicture(options)) return fail(t('Confira a resolução e os parâmetros avançados.', 'Check the resolution and advanced settings.', 'Revisa la resolución y los ajustes avanzados.'))
    if(model.provider==='openai' && options.width && options.height && !allowedImageSize(options.width,options.height))
      return fail(t('Use múltiplos de 16, até 3840 px por lado, proporção máxima 3:1 e de 655.360 a 8.294.400 pixels.','Use multiples of 16, at most 3840 px per side, ratio up to 3:1 and 655,360–8,294,400 pixels.','Usa múltiplos de 16, hasta 3840 px por lado, proporción máxima 3:1 y de 655.360 a 8.294.400 píxeles.'))
    if(masked && !precise) return fail(t('Para editar uma seleção, use GPT Image, WebUI ou uma API compatível com máscaras.', 'To edit a selection, use GPT Image, WebUI or an API that supports masks.', 'Para editar una selección, usa GPT Image, WebUI o una API compatible con máscaras.'))
    apply({...withModel(model,current),picture:options})
  }
  async function remove(p:Profile) {
    if(!await ask(t('Remover a conexão ', 'Remove the connection ', '¿Eliminar la conexión ')+p.name+t(' e a chave deste aparelho? As conversas serão mantidas.', ' and its key from this device? Your chats will be kept.', ' y su clave de este dispositivo? Se conservarán las conversaciones.'),t('Remover', 'Remove', 'Eliminar'),t('Remover conexão?', 'Remove connection?', '¿Eliminar conexión?'))) return
    wait(true)
    try {
      await removeConnection(p.id)
      setList(profiles())
      if(p.id===active) select(imageModels[0].id)
    } catch {fail(t('Não foi possível remover esta conexão.', 'Could not remove this connection.', 'No se pudo eliminar esta conexión.'))}
    finally {wait(false)}
  }
  return <Dialog className="studio" heading={page==='image'?t('Criar ou editar imagem', 'Create or edit an image', 'Crear o editar una imagen'):page==='add'?t('Adicionar modelo', 'Add model', 'Añadir modelo'):t('Meus modelos', 'My models', 'Mis modelos')} close={close}>
    {page==='add'?<ConnectionForm preset={preset} pick={pick} back={()=>go('models')} saved={id=>{
      setList(profiles())
      if(getModel(id).picture){select(id);setOptions(imageDefaults);go('image')}
      else apply(withModel(getModel(id),current))
    }}/>:page==='models'?<>
      <p>{t('Conecte um servidor local ou uma API compatível com OpenAI.', 'Connect a local server or an OpenAI-compatible API.', 'Conecta un servidor local o una API compatible con OpenAI.')}</p>
      {list.map(p=><div className="row saved-engine" key={p.id}>
        <button disabled={busy} onClick={()=>{
          if(p.kind==='chat') apply(withModel(getModel(p.id),current))
          else {select(p.id);setOptions(imageDefaults);go('image')}
        }}>
          {p.kind==='chat'?<Server size={18}/>:<ImagePlus size={18}/>}
          <span>{p.name}<small>{new URL(p.base).host}</small></span>
        </button>
        <IconButton label={t('Definir como padrão', 'Set as default', 'Establecer como predeterminado')} aria-pressed={p.id===defaultId} onClick={()=>favorite(getModel(p.id))}><Star size={16}/></IconButton>
        <IconButton label={t('Remover ', 'Remove ', 'Eliminar ')+p.name} disabled={busy} onClick={()=>void remove(p)}><Trash2 size={16}/></IconButton>
      </div>)}
      <button className="brand-option" onClick={()=>go('add')}><Plus size={18}/>{t('Adicionar modelo', 'Add model', 'Añadir modelo')}<ChevronRight size={16}/></button>
      <button className="brand-option" onClick={()=>go('image')}><ImagePlus size={18}/>{t('Criar ou editar imagem', 'Create or edit an image', 'Crear o editar una imagen')}<ChevronRight size={16}/></button>
    </>:<>
      <p>{t('Descreva a imagem no chat. Para editar, anexe uma referência ou pinte a área que deseja mudar.', 'Describe the image in the chat. To edit it, attach a reference or paint over the area you want to change.', 'Describe la imagen en el chat. Para editarla, adjunta una referencia o pinta el área que quieras cambiar.')}</p>
      <label className="field">{t('Modelo', 'Model', 'Modelo')}<select value={active} onChange={e=>{select(e.target.value);setOptions(imageDefaults);fail('')}}>
        {choices.map(m=><option key={m.id} value={m.id}>{engines[m.provider]} · {m.label}</option>)}
        <option value="manual">{t('Outro ID de modelo…', 'Other model ID…', 'Otro ID de modelo…')}</option>
      </select></label>
      {active==='manual' && <div className="picture-grid">
        <label className="field">{t('Serviço', 'Service', 'Servicio')}<select value={service} onChange={e=>{setService(e.target.value as typeof service);setOptions(imageDefaults)}}>
          <option value="openai">OpenAI</option><option value="gemini">Google</option><option value="openrouter">OpenRouter</option>
        </select></label>
        <label className="field">{t('ID da API', 'API ID', 'ID de la API')}<input value={custom} spellCheck={false} onChange={e=>setCustom(e.target.value)}/></label>
      </div>}
      <button className="connect-link" onClick={()=>{pick(3);go('add')}}><Plus size={16}/>{t('Modelo local ou outra API', 'Local model or another API', 'Modelo local u otra API')}</button>
      <div className="ratios" aria-label={t('Proporção', 'Aspect ratio', 'Relación de aspecto')}>
        {(['auto','1:1','3:2','2:3','16:9','9:16'] as const).filter(r=>!legacy || !r.includes('9')).map(r=>{
          const [w,h]=r.split(':').map(Number)
          return <button key={r} data-hint={r==='auto'?t('Proporção automática', 'Automatic aspect ratio', 'Relación de aspecto automática'):t('Proporção ', 'Aspect ratio ', 'Relación de aspecto ')+r}
            aria-pressed={!options.width && options.ratio===r} onClick={()=>{update({ratio:r,width:undefined,height:undefined});fail('')}}>
            {r==='auto'?<ImagePlus size={17}/>:<i style={{width:21*w/Math.max(w,h),height:21*h/Math.max(w,h)}}/>}
            {r==='auto'?'Auto':r}</button>
        })}
      </div>
      <div className="picture-grid">
        {model.provider==='gemini'?<label className="field">{t('Resolução', 'Resolution', 'Resolución')}<select value={options.resolution??''} onChange={e=>update({resolution:e.target.value as ImageOptions['resolution'] || undefined})}>
          <option value="">{t('Automática', 'Automatic', 'Automática')}</option><option>1K</option><option>2K</option><option>4K</option>
        </select></label>:<label className="field" data-hint={t('Qualidade maior pode demorar e custar mais', 'Higher quality may take longer and cost more', 'Una calidad mayor puede tardar más y costar más')}>{t('Qualidade', 'Quality', 'Calidad')}<select value={options.quality} onChange={e=>update({quality:e.target.value as ImageOptions['quality']})}>
          <option value="auto">{t('Automática', 'Automatic', 'Automática')}</option><option value="low">{t('Rápida', 'Fast', 'Rápida')}</option><option value="medium">{t('Média', 'Medium', 'Media')}</option><option value="high">{t('Alta', 'High', 'Alta')}</option>
        </select></label>}
        {precise && !legacy && <label className="field">{t('Resolução', 'Resolution', 'Resolución')}<select value={options.width!==undefined?'manual':'auto'} onChange={e=>update(e.target.value==='manual'?{width:1024,height:1024}:{width:undefined,height:undefined})}>
          <option value="auto">{t('Automática', 'Automatic', 'Automática')}</option><option value="manual">{t('Personalizada', 'Custom', 'Personalizada')}</option></select></label>}
      </div>
      {model.provider==='openai' && !legacy && <div className="image-sizes">
        {[[1024,1024],[2048,1152],[2560,1440],[3840,2160]].map(([w,h])=>{
          const vertical=options.width && options.height ? options.height>options.width : ['9:16','2:3'].includes(options.ratio)
          const [width,height]=vertical?[h,w]:[w,h]
          return <button key={w} aria-pressed={options.width===width && options.height===height}
            onClick={()=>{update({width,height});fail('')}}>{width} × {height}</button>
        })}
        {options.width && options.height && options.width!==options.height?<button onClick={()=>update({width:options.height,height:options.width})}>{t('Inverter','Swap','Invertir')}</button>:null}
      </div>}
      {model.provider==='openai' && options.width!==undefined && options.height!==undefined && <small>
        {options.width} × {options.height} px · {(options.width*options.height/1e6).toFixed(2)} MP
        {options.width*options.height>3686400 && model.apiId?.startsWith('gpt-image-2.5-')?' · Experimental':''}
      </small>}
      {options.width!==undefined && <div className="picture-grid">
        {(['width','height'] as const).map(k=><label className="field" key={k}>{k==='width'?t('Largura', 'Width', 'Ancho'):t('Altura', 'Height', 'Alto')} (px)
          <input type="number" min={64} step={sd?8:16} value={options[k]||''} onChange={e=>update({[k]:+e.target.value})}/></label>)}
      </div>}
      {precise && <details><summary>{t('Ajustes avançados', 'Advanced settings', 'Ajustes avanzados')}</summary>
        {sd?<><div className="picture-grid">
          <label className="field" data-hint={t('Repita a semente para reduzir variações', 'Reuse the seed to reduce variation', 'Reutiliza la semilla para reducir las variaciones')}>{t('Semente', 'Seed', 'Semilla')}<input type="number" min="0" placeholder={t('Aleatória', 'Random', 'Aleatoria')} value={options.seed??''} onChange={e=>update({seed:e.target.value?+e.target.value:undefined})}/></label>
          <label className="field">{t('Passos', 'Steps', 'Pasos')}<input type="number" min="1" max="150" placeholder="Auto" value={options.steps??''} onChange={e=>update({steps:e.target.value?+e.target.value:undefined})}/></label>
        </div>
        <label className="field">{t('Intensidade na edição ·', 'Edit strength ·', 'Intensidad de edición ·')} {Math.round((options.strength??.55)*100)}%<input type="range" min={0} max={1} step={.01} value={options.strength??.55} onChange={e=>update({strength:+e.target.value})}/></label>
        <label className="field">{t('Prompt negativo', 'Negative prompt', 'Prompt negativo')}<TextArea slot="Studio1" placeholder={t('O que evitar', 'What to avoid', 'Qué evitar')} value={options.negative??''} onChange={e=>update({negative:e.target.value})}/></label></>:<>
        {model.provider==='openai' && <label className="field">{t('Imagens por pedido','Images per request','Imágenes por solicitud')}
          <select value={options.variants??1} onChange={e=>update({variants:+e.target.value})}>{[1,2,3,4].map(n=><option key={n}>{n}</option>)}</select>
          {(options.variants??1)>1 && <small>{t('Cada imagem pode gerar cobrança.','Each image can incur a charge.','Cada imagen puede tener coste.')}</small>}
        </label>}
        {model.apiId && /^gpt-image-2\.[56]-/.test(model.apiId) && <label className="field" data-hint={t('Ajusta o planejamento antes de renderizar a imagem', 'Adjusts planning before rendering the image', 'Ajusta la planificación antes de renderizar la imagen')}>{t('Complexidade', 'Complexity', 'Complejidad')}<select value={options.complexity??''} onChange={e=>update({complexity:e.target.value as ImageOptions['complexity'] || undefined})}>
          <option value="">{t('Automática', 'Automatic', 'Automática')}</option><option value="low">{t('Baixa', 'Low', 'Baja')}</option><option value="medium">{t('Média', 'Medium', 'Media')}</option><option value="high">{t('Alta', 'High', 'Alta')}</option>
        </select></label>}
        <label className="field">{t('Formato', 'Format', 'Formato')}<select value={options.format??'png'} onChange={e=>update({format:e.target.value as ImageOptions['format'],transparent:false})}>
          <option value="png">PNG</option><option value="jpeg">JPEG</option><option value="webp">WebP</option></select></label>
        {model.provider==='openai' && (options.format==='webp'||options.format==='jpeg') && <label className="field">{t('Compressão','Compression','Compresión')} · {options.compression??100}%
          <input type="range" min={0} max={100} value={options.compression??100} onChange={e=>update({compression:+e.target.value})}/>
        </label>}
        <Switch title={t('Fundo transparente', 'Transparent background', 'Fondo transparente')} on={!!options.transparent} change={transparent=>update({transparent})} disabled={options.format==='jpeg'||model.apiId==='gpt-image-2'}/>
        </>}
        <Switch title={t('Preservar fora da seleção', 'Preserve outside selection', 'Conservar el área fuera de la selección')} text={t('Com máscara, mantém as dimensões originais e salva em PNG.', 'With a mask, keeps the original dimensions and saves as PNG.', 'Con una máscara, mantiene las dimensiones originales y guarda en PNG.')} on={options.preserve!==false} change={preserve=>update({preserve})}/>
      </details>}
      <small>{precise?t('Use um modelo com suporte a máscaras para editar uma área.', 'Use a model that supports masks to edit a specific area.', 'Usa un modelo compatible con máscaras para editar un área.'):t('Edição com referência inteira, sem máscara.', 'Edits use the entire reference image without a mask.', 'La edición usa toda la imagen de referencia sin máscara.')} {t('Só a mensagem atual, o prompt do sistema e os anexos atuais serão enviados.', 'Only the current message, system prompt and current attachments will be sent.', 'Solo se enviarán el mensaje actual, el prompt del sistema y los archivos adjuntos actuales.')}</small>
      <div className="buttons">
        <button onClick={()=>{setOptions(imageDefaults);fail('')}}>{t('Restaurar','Reset','Restaurar')}</button>
        <button onClick={()=>go('models')}>{t('Meus modelos', 'My models', 'Mis modelos')}</button>
        <button className="primary" onClick={confirm}>{t('Usar no chat', 'Use in chat', 'Usar en el chat')}</button>
      </div>
    </>}
    {error && <p className="error" role="alert">{error}</p>}
  </Dialog>
}

function ConnectionForm({preset,pick,back,saved}:{preset:number,pick:(i:number)=>void,back:()=>void,saved:(id:string)=>void}) {
  const presets=[
    {name:'Ollama',base:'http://127.0.0.1:11434/v1',kind:'chat'},
    {name:'LM Studio',base:'http://127.0.0.1:1234/v1',kind:'chat'},
    {name:t('Chat · API compatível', 'Chat · Compatible API', 'Chat · API compatible'),base:'',kind:'chat'},
    {name:'Stable Diffusion WebUI',base:'http://127.0.0.1:7860',kind:'sd'},
    {name:t('Imagens · API compatível', 'Images · Compatible API', 'Imágenes · API compatible'),base:'',kind:'images'},
  ] as const
  const type=presets[preset].kind
  const [url,address]=useState<string>(presets[preset].base)
  const [key,secret]=useState('')
  const [id,select]=useState('')
  const [context,limit]=useState('')
  const [items,set]=useState<Awaited<ReturnType<typeof discoverModels>>>([])
  const [error,fail]=useState('')
  const [pending,wait]=useState<'search'|'save'|null>(null)
  const busy=pending!==null
  const request=useRef<AbortController|null>(null)
  useEffect(()=>()=>request.current?.abort(),[])
  function clearCatalog() {
    set([]);fail('')
    if(items.some(m=>m.id===id)) choose('',[])
  }
  async function load() {
    if(busy) return
    wait('search');clearCatalog()
    const abort=request.current=new AbortController()
    try {
      const list=await discoverModels(url,key.trim(),type==='sd',AbortSignal.any([AbortSignal.timeout(15000),abort.signal]))
      if(abort.signal.aborted) return
      set(list)
      if(list.some(m=>m.id===id)) choose(id,list)
      else if(list.length===1 && (!id || items.some(m=>m.id===id))) choose(list[0].id,list)
      if(!list.length) fail(t('Catálogo vazio. Digite o ID manualmente.', 'Empty catalog. Enter the ID manually.', 'Catálogo vacío. Introduce el ID manualmente.'))
    } catch(e) {
      if(abort.signal.aborted) return
      if(e instanceof DOMException && e.name==='TimeoutError') fail(t('O servidor demorou mais de 15 s. Tente de novo ou digite o ID.', 'The server took over 15 s. Retry or enter the ID.', 'El servidor tardó más de 15 s. Reintenta o escribe el ID.'))
      else if(e instanceof PublicError) fail(t(e.message,'Check the key and the model catalog endpoint.','Revisa la clave y la dirección del catálogo.'))
      else fail(t('Confira o servidor, a chave e o CORS para ', 'Check the server, key and CORS settings for ', 'Revisa el servidor, la clave y la configuración de CORS para ')+location.origin+t('. Também é possível digitar o ID.', '. You can also enter the ID manually.', '. También puedes introducir el ID manualmente.'))
    } finally {
      request.current=null
      if(!abort.signal.aborted) wait(null)
    }
  }
  function choose(value:string,list=items) {
    select(value)
    limit(String(list.find(m=>m.id===value)?.context??''))
  }
  async function save(form:FormData) {
    if(busy) return
    wait('save');fail('')
    try {
      const model=id.trim()
      saved(await addConnection({kind:type,base:url,model,key:key.trim(),stream:!form.has('single'),
        name:String(form.get('name')||'').trim() || model || 'Stable Diffusion',context:context?Number(context):undefined}))
    } catch(e) {fail(t(e instanceof PublicError?e.message:'Confira a URL e o armazenamento do aparelho.', 'Check the model, URL and device storage.', 'Revisa el modelo, la URL y el almacenamiento del dispositivo.'))}
    finally {wait(null)}
  }
  return <form onSubmit={e=>{e.preventDefault();void save(new FormData(e.currentTarget))}}>
    <label className="field">{t('Conexão', 'Connection', 'Conexión')}<select disabled={busy} value={preset} onChange={e=>{
      const idx=+e.target.value;pick(idx);address(presets[idx].base);secret('');set([]);choose('',[]);fail('')
    }}>{presets.map((p,i)=><option value={i} key={p.name}>{p.name}</option>)}</select></label>
    <label className="field">{t('URL base', 'Base URL', 'URL base')}<input type="url" required disabled={busy} value={url} placeholder={t('https://servidor.exemplo/v1', 'https://server.example/v1', 'https://servidor.example/v1')} spellCheck={false}
      onChange={e=>{address(e.target.value);secret('');set([]);choose('',[]);fail('')}}/></label>
    <label className="field">{t('Chave Bearer · opcional', 'Bearer key · optional', 'Clave Bearer · opcional')}<input autoComplete="off" disabled={busy} type="password" value={key} onChange={e=>{secret(e.target.value);clearCatalog()}}/></label>
    <button type="button" disabled={!url || busy} className="connect-link" aria-live="polite" onClick={()=>void load()}>
      {pending==='search'?t('Buscando modelos…','Finding models…','Buscando modelos…'):items.length?t('Atualizar catálogo','Refresh catalog','Actualizar catálogo'):t('Buscar modelos', 'Find models', 'Buscar modelos')}
    </button>
    <label className="field">{type==='sd'?t('Checkpoint · opcional', 'Checkpoint · optional', 'Checkpoint · opcional'):t('ID do modelo', 'Model ID', 'ID del modelo')}<input list="available-models" disabled={busy} required={type!=='sd'} value={id}
      placeholder={type==='sd'?t('Usar o carregado no servidor', 'Use the one loaded on the server', 'Usar el que está cargado en el servidor'):t('Digite ou escolha na lista', 'Type or choose from the list', 'Escribe o elige de la lista')} spellCheck={false} onChange={e=>choose(e.target.value)}/></label>
    <datalist id="available-models">{items.map(m=><option value={m.id} key={m.id}/>)}</datalist>
    {(items.length>1 || (items.length===1 && items[0].id!==id)) &&
      <select disabled={busy} aria-label={t('Modelos encontrados', 'Models found', 'Modelos encontrados')} onChange={e=>choose(e.target.value)} value={id}>
        <option value="">{items.length} {items.length===1?t('modelo encontrado','model found','modelo encontrado'):t('modelos encontrados', 'models found', 'modelos encontrados')}</option>
        {items.map(m=><option value={m.id} key={m.id}>{m.id}</option>)}
      </select>}
    <details><summary>{t('Mais opções', 'More options', 'Más opciones')}</summary>
      <label className="field">{t('Apelido', 'Nickname', 'Alias')}<input name="name" placeholder={t('Nome na lista', 'Display name', 'Nombre en la lista')}/></label>
      {type==='chat' && <><label className="field">{t('Janela de contexto', 'Context window', 'Ventana de contexto')}<input type="number" disabled={busy} min="256" max="100000000" step="1" value={context} onChange={e=>limit(e.target.value)} placeholder={t('Automática ou estimada', 'Automatic or estimated', 'Automática o estimada')}/></label>
        <label className="row"><input type="checkbox" name="single"/>{t('Servidor sem streaming', 'Server without streaming', 'Servidor sin streaming')}</label></>}
    </details>
    <small>{t('Use servidores de confiança. A chave fica no cofre deste aparelho e segue para o endereço indicado. No celular, localhost é o próprio celular.', 'Use trusted servers. The key is stored in this device’s vault and sent to the specified address. On a phone, localhost refers to the phone itself.', 'Usa servidores de confianza. La clave se guarda en la bóveda de este dispositivo y se envía a la dirección indicada. En un móvil, localhost se refiere al propio móvil.')}</small>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="buttons"><button type="button" disabled={busy} onClick={back}>{t('Voltar', 'Back', 'Volver')}</button><button disabled={busy} className="primary">{pending==='save'?t('Salvando…','Saving…','Guardando…'):t('Salvar e usar', 'Save and use', 'Guardar y usar')}</button></div>
  </form>
}
