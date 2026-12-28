import {TextArea} from '../ui/PanelGrip.tsx'
import {useState} from 'react'
import {createPortal} from 'react-dom'
import {Dialog} from '../ui/common.tsx'
import {t} from '../ui/i18n.ts'
import {fillFields,parseFields,type PromptForm} from './fields.ts'
import './promptFields.css'

export function FieldHelp() {
  return <small className="field-help">{t('Campo livre','Free text','Texto libre')} <code>{'{{?'+t('Tema','Topic','Tema')+'}}'}</code>
    {' · '}{t('Lista','Choices','Opciones')} <code>{'{{?'+t('Tom|Direto|Formal','Tone|Direct|Formal','Tono|Directo|Formal')+'}}'}</code></small>
}

export function usePromptFields(draft:string, insert:(text:string)=>void) {
  const [form,setForm] = useState<PromptForm>()
  function prepare(source:string) {
    const parsed = parseFields(source)
    if (parsed.fields.length) setForm(parsed)
    else insert(fillFields(parsed,draft,[]))
  }
  function close(){setForm(undefined)}
  // Keep the theme but render outside the Workshop's own form.
  const root=form && document.querySelector('.app')
  const dialog = form && root && createPortal(<Fields form={form} draft={draft} close={close}
    insert={text=>{close();insert(text)}}/>,root)
  return {prepare,dialog}
}

function Fields({form,draft,close,insert}:{form:PromptForm,draft:string,close:()=>void,insert:(text:string)=>void}) {
  const [values,set] = useState(()=>form.fields.map(()=>''))
  const preview = fillFields(form,draft,values)
  const ready = values.every(value=>value.trim())
  return <Dialog heading={t('Preencher prompt','Fill in prompt','Completar prompt')} close={close} className="prompt-fields">
    <form onSubmit={e=>{e.preventDefault();e.stopPropagation();if(ready)insert(preview)}}>
      {form.fields.map(({name,options},i)=>{
        const props={required:true,value:values[i],'data-focus':i===0 || undefined,
          onChange:(e:React.ChangeEvent<HTMLTextAreaElement|HTMLSelectElement>)=>set(values.map((v,index)=>index===i?e.target.value:v))}
        return <label className="field" key={name}>{name}
          {options.length ? <select {...props}><option value="" disabled>{t('Escolher…','Choose…','Elegir…')}</option>
            {options.map(option=><option key={option} value={option}>{option}</option>)}
          </select>:<TextArea slot="PromptFields1" {...props} dir="auto" rows={2}/>}
        </label>
      })}
      <div><small>{t('Prévia · só vai para o rascunho','Preview · inserts into draft only','Vista previa · solo se inserta en el borrador')}</small>
        <pre dir="auto" tabIndex={0}>{preview}</pre></div>
      <div className="buttons">
        <button type="button" onClick={close}>{t('Cancelar','Cancel','Cancelar')}</button>
        <button className="primary" disabled={!ready}>{t('Inserir','Insert','Insertar')}</button>
      </div>
    </form>
  </Dialog>
}
