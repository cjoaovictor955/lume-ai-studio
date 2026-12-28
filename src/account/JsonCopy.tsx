import {useRef,useState} from 'react'
import {FolderOpen} from 'lucide-react'
import {t} from '../ui/i18n.ts'
import {ask} from '../ui/interface.ts'
import {readJsonCopy,type ConversationCopy} from './jsonCopy.ts'

function confirmCopy({title,turns}:ConversationCopy){
  // Keep the count and sync notice visible even if a file contains a huge title.
  const label=title.length>180 ? title.slice(0,180).replace(/[\ud800-\udbff]$/,'')+'…' :
    title || t('Sem título','Untitled','Sin título')
  const unit=turns.length===1?t('interação','exchange','interacción'):t('interações','exchanges','interacciones')
  const note=t('Só o texto será copiado. Se você estiver conectado, a nova conversa poderá sincronizar com o Drive.',
    'Only text will be copied. If you are signed in, the new chat may sync to Drive.',
    'Solo se copiará el texto. Si has iniciado sesión, la nueva conversación podrá sincronizarse con Drive.')
  return ask(label+' · '+turns.length+' '+unit+'\n\n'+note,t('Abrir','Open','Abrir'),
    t('Abrir como nova conversa?','Open as a new chat?','¿Abrir como nueva conversación?'))
}

export function JsonCopy({disabled,open}:{disabled:boolean,open:(copy:ConversationCopy)=>Promise<void>}){
  const input=useRef<HTMLInputElement>(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  async function load(file:File){
    if(disabled || busy)return
    setBusy(true)
    setError('')
    try {
      const copy=await readJsonCopy(file)
      if(!input.current)return
      const confirmed=await confirmCopy(copy)
      if(!confirmed || !input.current)return
      if(input.current.disabled){
        setError(t('Aguarde a conclusão da operação em andamento e tente novamente.',
          'Wait for the current operation to finish and try again.',
          'Espera a que termine la operación actual y vuelve a intentarlo.'))
        return
      }
      await open(copy)
    } catch(e) {
      setError(e instanceof Error && e.constructor===Error && e.message ? e.message :
        t('Não foi possível abrir a cópia JSON. Tente novamente.',
          'Could not open the JSON copy. Try again.','No se pudo abrir la copia JSON. Vuelve a intentarlo.'))
    } finally {setBusy(false)}
  }
  return <>
    <input hidden ref={input} type="file" accept=".json,application/json" disabled={disabled} onChange={e=>{
      const file=e.currentTarget.files?.[0]
      e.currentTarget.value=''
      if(file)void load(file)
    }}/>
    <button type="button" disabled={disabled || busy} onClick={()=>input.current?.click()}>
      <FolderOpen size={16}/>{busy?t('Abrindo…','Opening…','Abriendo…'):
        t('Abrir conversa JSON','Open JSON chat','Abrir conversación JSON')}
    </button>
    {error && <p className="error" role="alert">{error}</p>}
  </>
}
