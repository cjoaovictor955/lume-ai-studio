import {TextArea} from '../ui/PanelGrip.tsx'
import {useState} from 'react'
import {Copy,Download,FileUp,Share2} from 'lucide-react'
import {Dialog,IconButton} from '../ui/common.tsx'
import {t} from '../ui/i18n.ts'
import {blueprint,encodeBlueprint,readBlueprint,vcsFields,type Blueprint,type Shareable,type VcsFields} from './blueprint.ts'
import './share.css'

function explain(error:unknown) {
  if(error instanceof Error && error.message==='starters')
    return t('Use até 4.096 iniciadores de conversa no JSON.','Use up to 4,096 conversation starters in the JSON.','Usa hasta 4096 iniciadores de conversación en el JSON.')
  if(error instanceof Error && error.message==='credential')
    return t('O texto parece conter uma credencial. Remova-a antes de continuar.','The text may contain a credential. Remove it before continuing.','El texto parece contener una credencial. Elimínala antes de continuar.')
  if(error instanceof Error && error.message==='size')
    return t('O arquivo JSON excede 16 MiB.','The JSON file exceeds 16 MiB.','El archivo JSON supera los 16 MiB.')
  return t('Use um arquivo JSON de VCS válido do Lume.','Use a valid Lume VCS JSON file.','Usa un archivo JSON de VCS válido de Lume.')
}

function download(json:string) {
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([json],{type:'application/json'}))
  link.download='lume-vcs.json'
  link.hidden=true
  document.body.appendChild(link)
  try {link.click()}
  finally {
    link.remove()
    setTimeout(()=>URL.revokeObjectURL(link.href),3000)
  }
}

function Preview({value,edit}:{value:Blueprint,edit?:(system:string)=>void}) {
  return <>
    <div className="vcs-fields" tabIndex={0}>
      <strong dir="auto">{value.name}</strong>
      {value.description && <span dir="auto">{value.description}</span>}
      {value.suggestedModel && <small>{t('Modelo sugerido','Suggested model','Modelo sugerido')} · {value.suggestedModel}</small>}
      {value.starters.length>0 && <div>
        <small>{t('Iniciadores de conversa','Conversation starters','Iniciadores de conversación')}</small>
        <div dir="auto">{value.starters.join('\n')}</div>
      </div>}
    </div>
    <label className="field">{t('Instruções','Instructions','Instrucciones')}
      <TextArea slot="VcsShare1" dir="auto" readOnly={!edit} spellCheck={false} rows={6}
        placeholder={t('Sem instruções','No instructions','Sin instrucciones')}
        value={value.system} onChange={event=>edit?.(event.currentTarget.value)}/>
    </label>
  </>
}

function ExportDialog({agent,close}:{agent:Shareable,close:()=>void}) {
  const [value,set]=useState(()=>blueprint(agent))
  const [error,fail]=useState('')
  const [copied,mark]=useState(false)
  async function send(copy:boolean) {
    fail('');mark(false)
    let json:string
    try {json=encodeBlueprint(value)}
    catch(error) {fail(explain(error));return}
    try {
      if(copy) {await navigator.clipboard.writeText(json);mark(true)}
      else download(json)
    } catch {
      fail(copy?t('Não foi possível copiar. Baixe o JSON.','Could not copy. Download the JSON file.','No se pudo copiar. Descarga el JSON.'):
        t('Não foi possível baixar. Copie o JSON.','Could not download. Copy the JSON instead.','No se pudo descargar. Copia el JSON.'))
    }
  }
  return <Dialog heading={t('Compartilhar VCS','Share VCS','Compartir VCS')} close={close} className="vcs-transfer">
    <p>{t('Revise os dados pessoais. Edite as instruções só nesta cópia. Documentos, conexões e permissões ficam de fora.',
      'Check for personal data. Edits here affect this copy only. Documents, connections and permissions are excluded.',
      'Revisa los datos personales. Edita las instrucciones solo en esta copia. No se incluyen documentos, conexiones ni permisos.')}</p>
    <Preview value={value} edit={system=>{set({...value,system});fail('');mark(false)}}/>
    {error && <p role="alert">{error}</p>}
    <div className="buttons">
      <button type="button" aria-live="polite" onClick={()=>void send(true)}><Copy size={15}/>{copied?t('Copiado','Copied','Copiado'):t('Copiar JSON','Copy JSON','Copiar JSON')}</button>
      <button type="button" className="primary" onClick={()=>void send(false)}><Download size={15}/>{t('Baixar JSON','Download JSON','Descargar JSON')}</button>
    </div>
  </Dialog>
}

export function ShareVcs({agent}:{agent:Shareable}) {
  const [open,show]=useState(false)
  return <>
    <IconButton label={t('Compartilhar ','Share ','Compartir ')+agent.name} onClick={()=>show(true)}><Share2 size={16}/></IconButton>
    {open && <ExportDialog agent={agent} close={()=>show(false)}/>}
  </>
}

type Create=(fields:VcsFields)=>void
function ImportDialog({create,close}:{create:Create,close:()=>void}) {
  const [value,set]=useState<Blueprint>()
  const [text,paste]=useState('')
  const [busy,wait]=useState(false)
  const [error,fail]=useState('')
  async function read(source:File|string) {
    wait(true);fail('')
    try {set(await readBlueprint(source));paste('')}
    catch(error) {fail(explain(error))}
    finally {wait(false)}
  }
  return <Dialog heading={t('Importar VCS','Import VCS','Importar VCS')} close={close} className="vcs-transfer">
    {value ? <>
      <p>{t('Revise o conteúdo antes de usar. A cópia começa com o modelo da conversa, sem ferramentas ou permissões.',
        'Review this content before use. Your copy starts with the current chat model and no tools or permissions.',
        'Revisa el contenido antes de usarlo. La copia empieza con el modelo del chat, sin herramientas ni permisos.')}</p>
      <Preview value={value}/>
      <div className="buttons">
        <button type="button" onClick={()=>set(undefined)}>{t('Voltar','Back','Volver')}</button>
        <button type="button" className="primary" onClick={()=>{close();create(vcsFields(value))}}>{t('Abrir no editor','Open in editor','Abrir en el editor')}</button>
      </div>
    </> : <>
      <label className="field">{t('Arquivo do Lume','Lume file','Archivo de Lume')}
        <input type="file" disabled={busy} accept=".json,application/json" onChange={event=>{
          const file=event.currentTarget.files?.[0]
          event.currentTarget.value=''
          if(file) void read(file)
        }}/>
      </label>
      <label className="field">{t('Ou cole o JSON','Or paste JSON','O pega el JSON')}
        <TextArea slot="VcsShare2" rows={4} spellCheck={false} disabled={busy} value={text} onChange={event=>{fail('');paste(event.currentTarget.value)}}/>
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="buttons"><button type="button" className="primary" disabled={busy || !text.trim()} onClick={()=>void read(text)}>
        {busy?t('Lendo…','Reading…','Leyendo…'):t('Prévia','Preview','Vista previa')}
      </button></div>
    </>}
  </Dialog>
}

export function ImportVcs({create}:{create:Create}) {
  const [open,show]=useState(false)
  return <>
    <IconButton label={t('Importar VCS','Import VCS','Importar VCS')} onClick={()=>show(true)}><FileUp size={17}/></IconButton>
    {open && <ImportDialog create={create} close={()=>show(false)}/>}
  </>
}
