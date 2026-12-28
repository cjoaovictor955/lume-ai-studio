import {TextArea} from '../ui/PanelGrip.tsx'
import {t} from '../ui/i18n.ts'
import {ask} from '../ui/interface.ts'
import { useMemo, useState } from 'react'
import { ArrowUpRight, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { Dialog, IconButton } from '../ui/common.tsx'
import { readPrompts, writePrompts, type SavedPrompt } from './drafts.ts'
import {FieldHelp} from './PromptFields.tsx'
import {templateLabel} from './fields.ts'
import { fold } from '../history/versions.ts'

const starters = (): SavedPrompt[] => [
  {id:'revise',title:t('Revisar texto', 'Revise text', 'Revisar texto'),text:t('Revise o texto a seguir. Preserve meu tom e o sentido original. Explique só as mudanças que afetam o sentido.\n\n{{rascunho}}', 'Revise the following text. Preserve my tone and the original meaning. Explain only changes that affect the meaning.\n\n{{rascunho}}', 'Revisa el siguiente texto. Conserva mi tono y el sentido original. Explica solo los cambios que afecten al sentido.\n\n{{rascunho}}')},
  {id:'compare',title:t('Comparar opções', 'Compare options', 'Comparar opciones'),text:t('Compare as opções usando os mesmos critérios. Mostre vantagens, riscos e o que faria você mudar a recomendação.\n\n{{rascunho}}', 'Compare the options using the same criteria. Show the advantages, risks and what would make you change your recommendation.\n\n{{rascunho}}', 'Compara las opciones con los mismos criterios. Expón las ventajas, los riesgos y qué te haría cambiar de recomendación.\n\n{{rascunho}}')},
  {id:'resume',title:t('Retomar o projeto', 'Resume project', 'Retomar el proyecto'),text:t('Resuma as decisões e pendências desta conversa. Inclua as restrições que precisamos preservar e sugira o próximo passo.\n\n{{rascunho}}', 'Summarize the decisions and open issues in this chat. Include the constraints we need to preserve and suggest the next step.\n\n{{rascunho}}', 'Resume las decisiones y los asuntos pendientes de esta conversación. Incluye las restricciones que debemos mantener y sugiere el próximo paso.\n\n{{rascunho}}')},
]

function load(key:string) {
  try { return readPrompts(localStorage.getItem(key)) }
  catch { return undefined }
}

export function Prompts({ suffix, draft, insert, close, suggestions=[] }: {
  suggestions?:string[]
  suffix:string, draft:string, insert:(text:string)=>void, close:()=>void
}) {
  const key = 'lume.prompts.1' + suffix
  const [saved, setSaved] = useState(()=>load(key))
  const [query, search] = useState('')
  const [editor, edit] = useState<SavedPrompt>()
  const [error, fail] = useState('')
  const [deleting, confirm] = useState(false)
  const suggestionRows=useMemo(()=>suggestions.map((text,i)=>({
    text,id:'vcs-'+i,title:templateLabel(text,t('meu rascunho','my draft','mi borrador'))
  })),[suggestions])
  const original = saved?.find(item=>item.id===editor?.id)
  function back() {
    edit(undefined)
    fail('')
    confirm(false)
  }
  function persist(remove=false) {
    if (!saved || !editor) return
    const rest = saved.filter(item=>item.id!==editor.id)
    const updated = remove ? rest : [{...editor,title:editor.title.trim()},...rest]
    try {
      writePrompts(localStorage,key,saved,updated)
      setSaved(updated)
      window.dispatchEvent(new Event('lume-profile'))
      search('')
      back()
    } catch (e) {
      fail(e instanceof Error && e.message.startsWith('Outra aba') ? t(e.message, 'Another tab changed the prompts. Copy your changes and reopen the list.', 'Otra pestaña modificó los prompts. Copia tus cambios y vuelve a abrir la lista.') :
        t('Não foi possível salvar neste dispositivo. Copie o texto antes de sair.', 'Could not save on this device. Copy the text before leaving.', 'No se pudo guardar en este dispositivo. Copia el texto antes de salir.'))
    }
  }
  if (editor) {
    async function cancel() {
      if (editor && (editor.text !== (original?.text ?? draft) || editor.title !== (original?.title ?? '')) &&
          !await ask(t('O texto alterado não será salvo.', 'Your changes will not be saved.', 'Los cambios no se guardarán.'),t('Descartar', 'Discard', 'Descartar'),t('Descartar alterações no prompt?', 'Discard changes to the prompt?', '¿Descartar los cambios del prompt?'))) return
      back()
    }
    return <Dialog key="edit" className="prompt-book" heading={original?t('Editar prompt', 'Edit prompt', 'Editar prompt'):t('Novo prompt', 'New prompt', 'Nuevo prompt')} close={cancel}>
      <form onSubmit={e=>{e.preventDefault(); persist()}}>
        <label className="field">{t('Nome', 'Name', 'Nombre')}<input data-focus required value={editor.title} placeholder={t('Ex. Revisão de código', 'E.g. Code review', 'Ej. Revisión de código')}
          onChange={e=>{confirm(false); edit({...editor,title:e.target.value})}}/></label>
        <label className="field">{t('Texto', 'Text', 'Texto')}<TextArea slot="Prompts1" rows={7} required value={editor.text}
          onChange={e=>{confirm(false); edit({...editor,text:e.target.value})}}/></label>
        <small>{t('Use', 'Use', 'Usa')} <code>{'{{rascunho}}'}</code> {t('onde quiser encaixar a mensagem atual. Sem esse campo, o prompt entra no fim do rascunho.', 'where you want to insert the current message. Without this field, the prompt is appended to the draft.', 'donde quieras insertar el mensaje actual. Sin este campo, el prompt se añade al final del borrador.')}</small>
        <FieldHelp/>
        {error && <p role="alert">{error}</p>}
        <div className="buttons">
          {original && <button className="danger" type="button" onClick={()=>deleting?persist(true):confirm(true)}>
            <Trash2 size={15}/>{deleting?t('Confirmar exclusão', 'Confirm deletion', 'Confirmar eliminación'):t('Excluir', 'Delete', 'Eliminar')}</button>}
          <button type="button" onClick={cancel}>{t('Voltar', 'Back', 'Volver')}</button>
          <button type="submit" className="primary" disabled={!editor.title.trim() || !editor.text.trim()}>{t('Salvar', 'Save', 'Guardar')}</button>
        </div>
      </form>
    </Dialog>
  }

  const term = fold(query.trim())
  const matches = (item:SavedPrompt) => !term || fold(item.title+' '+item.text).includes(term)
  const own = saved?.filter(matches) ?? []
  const examples = starters().filter(matches)
  const vcs=suggestionRows.filter(matches)
  function row(item:SavedPrompt, personal:boolean, suggestion=false) {
    return <div className="row prompt-row" key={item.id}>
      <button onClick={()=>insert(item.text)}>
        <span>{item.title}{!suggestion && <small>{item.text.slice(0,140)}</small>}</span>
        <ArrowUpRight size={15}/>
      </button>
      {personal && <IconButton label={t('Editar ', 'Edit ', 'Editar ')+item.title} onClick={()=>edit(item)}><Pencil size={15}/></IconButton>}
    </div>
  }
  return <Dialog key="list" className="prompt-book" heading="Prompts" close={close}>
    <div className="row book-search">
      <label className="searchbox"><Search size={16}/><input data-focus type="search" aria-label={t('Buscar prompts', 'Search prompts', 'Buscar prompts')}
        value={query} onChange={e=>search(e.target.value)} placeholder={t('Buscar prompts…', 'Search prompts…', 'Buscar prompts…')}/></label>
      <button className="primary" disabled={!saved} onClick={()=>edit({id:crypto.randomUUID(),title:'',text:draft})}><Plus size={16}/>{t('Novo', 'New', 'Nuevo')}</button>
    </div>
    <small>{saved?(suffix?t('Sincronizados pelo Drive. Selecione para inserir sem enviar.', 'Synced via Drive. Select to insert without sending.', 'Sincronizados con Drive. Selecciona para insertar sin enviar.'):t('Salvos neste dispositivo. Selecione para inserir sem enviar.', 'Saved on this device. Select to insert without sending.', 'Guardados en este dispositivo. Selecciona para insertar sin enviar.')):t('Lista local indisponível. Os exemplos continuam disponíveis.', 'Local list unavailable. Examples are still available.', 'La lista local no está disponible. Puedes seguir usando los ejemplos.')}</small>
    <div className="book-list">
      {!!vcs.length && <><h3>VCS</h3>{vcs.map(item=>row(item,false,true))}</>}
      {own.length>0 && <><h3>{t('Meus prompts', 'My prompts', 'Mis prompts')}</h3>{own.map(item=>row(item,true))}</>}
      {examples.length>0 && <><h3>{t('Exemplos', 'Examples', 'Ejemplos')}</h3>{examples.map(item=>row(item,false))}</>}
      {!examples.length && !own.length && !vcs.length && <p role="status">{t('Nenhum prompt encontrado.', 'No prompts found.', 'No se encontraron prompts.')}</p>}
    </div>
  </Dialog>
}
