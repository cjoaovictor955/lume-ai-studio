import {ask} from './interface.ts'
import { useState } from 'react'
import { ArrowUpRight, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { Dialog, IconButton } from './common.tsx'
import { readPrompts, writePrompts, useTemplate, type SavedPrompt } from './drafts.ts'
import { fold } from './versions.ts'

const starters: SavedPrompt[] = [
  {id:'revise',title:'Revisar texto',text:'Revise o texto a seguir. Preserve meu tom e o sentido original. Explique só as mudanças que afetam o sentido.\n\n{{rascunho}}'},
  {id:'compare',title:'Comparar opções',text:'Compare as opções usando os mesmos critérios. Mostre vantagens, riscos e o que faria você mudar a recomendação.\n\n{{rascunho}}'},
  {id:'resume',title:'Retomar o projeto',text:'Resuma as decisões e pendências desta conversa. Inclua as restrições que precisamos preservar e sugira o próximo passo.\n\n{{rascunho}}'},
]

function load(key:string) {
  try { return readPrompts(localStorage.getItem(key)) }
  catch { return undefined }
}

export function Prompts({ suffix, draft, insert, close }: {
  suffix:string, draft:string, insert:(text:string)=>void, close:()=>void
}) {
  const key = 'lume.prompts.1' + suffix
  const [saved, setSaved] = useState(()=>load(key))
  const [query, search] = useState('')
  const [editor, edit] = useState<SavedPrompt>()
  const [error, fail] = useState('')
  const [deleting, confirm] = useState(false)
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
      fail(e instanceof Error && e.message.startsWith('Outra aba') ? e.message :
        'Não foi possível salvar neste dispositivo. Copie o texto antes de sair.')
    }
  }
  if (editor) {
    async function cancel() {
      if (editor && (editor.text !== (original?.text ?? draft) || editor.title !== (original?.title ?? '')) &&
          !await ask('O texto alterado não será salvo.','Descartar','Descartar alterações no prompt?')) return
      back()
    }
    return <Dialog key="edit" className="prompt-book" heading={original?'Editar prompt':'Novo prompt'} close={cancel}>
      <form onSubmit={e=>{e.preventDefault(); persist()}}>
        <label className="field">Nome<input data-focus required value={editor.title} placeholder="Ex. Revisão de código"
          onChange={e=>{confirm(false); edit({...editor,title:e.target.value})}}/></label>
        <label className="field">Texto<textarea rows={7} required value={editor.text}
          onChange={e=>{confirm(false); edit({...editor,text:e.target.value})}}/></label>
        <small>Use <code>{'{{rascunho}}'}</code> onde quiser encaixar a mensagem atual. Sem esse campo, o prompt entra no fim do rascunho.</small>
        {error && <p role="alert">{error}</p>}
        <div className="buttons">
          {original && <button className="danger" type="button" onClick={()=>deleting?persist(true):confirm(true)}>
            <Trash2 size={15}/>{deleting?'Confirmar exclusão':'Excluir'}</button>}
          <button type="button" onClick={cancel}>Voltar</button>
          <button type="submit" className="primary" disabled={!editor.title.trim() || !editor.text.trim()}>Salvar</button>
        </div>
      </form>
    </Dialog>
  }

  const term = fold(query.trim())
  const matches = (item:SavedPrompt) => !term || fold(item.title+' '+item.text).includes(term)
  const own = saved?.filter(matches) ?? []
  const examples = starters.filter(matches)
  function row(item:SavedPrompt, personal:boolean) {
    return <div className="row prompt-row" key={item.id}>
      <button onClick={()=>insert(useTemplate(item.text,draft))}>
        <span>{item.title}<small>{item.text.slice(0,140)}</small></span>
        <ArrowUpRight size={15}/>
      </button>
      {personal && <IconButton label={'Editar '+item.title} onClick={()=>edit(item)}><Pencil size={15}/></IconButton>}
    </div>
  }
  return <Dialog key="list" className="prompt-book" heading="Prompts" close={close}>
    <div className="row book-search">
      <label className="searchbox"><Search size={16}/><input data-focus type="search" aria-label="Buscar prompts"
        value={query} onChange={e=>search(e.target.value)} placeholder="Buscar prompts…"/></label>
      <button className="primary" disabled={!saved} onClick={()=>edit({id:crypto.randomUUID(),title:'',text:draft})}><Plus size={16}/>Novo</button>
    </div>
    <small>{saved?(suffix?'Sincronizados pelo Drive. Selecione para inserir sem enviar.':'Salvos neste dispositivo. Selecione para inserir sem enviar.'):'Lista local indisponível. Os exemplos continuam disponíveis.'}</small>
    <div className="book-list">
      {own.length>0 && <><h3>Meus prompts</h3>{own.map(item=>row(item,true))}</>}
      {examples.length>0 && <><h3>Exemplos</h3>{examples.map(item=>row(item,false))}</>}
      {!examples.length && !own.length && <p role="status">Nenhum prompt encontrado.</p>}
    </div>
  </Dialog>
}
