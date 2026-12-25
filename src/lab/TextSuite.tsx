import {useRef,useState} from 'react'
import {Download,Plus,Trash2,Upload} from 'lucide-react'
import {readFile} from '../chat/chat.ts'
import {IconButton} from '../ui/common.tsx'
import {t} from '../ui/i18n.ts'
import {exerciseLabel} from './experiments.ts'
import {quickSuite,readSuite,type TestCase} from './suite.ts'

export function saveJson(data:unknown,filename:string){
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'text/plain;charset=utf-8'}))
  link.download=filename
  document.body.appendChild(link)
  link.click();link.remove()
  setTimeout(()=>URL.revokeObjectURL(link.href),2000)
}

export function TextSuite({cases,change,current,level}:{
  cases:TestCase[],change:(cases:TestCase[])=>void,current:TestCase,level:number
}){
  const input=useRef<HTMLInputElement>(null)
  const [error,fail]=useState('')
  const [reading,busy]=useState(false)
  async function load(file:File){
    fail('')
    busy(true)
    try{
      const parsed=readSuite((await readFile(file)).data)
      if(input.current)change([...cases,...parsed])
    }catch(e){fail((e as Error).message)}
    finally{busy(false)}
  }
  return <details className="lab-suite">
    <summary>{t('Bateria de testes','Test suite','Batería de pruebas')}{cases.length?' · '+cases.length:''}</summary>
    <small>{t('Reúna tarefas e gabaritos para testar os mesmos casos em outros modelos.',
      'Collect tasks and answer keys to replay the same cases on other models.',
      'Agrupa tareas y soluciones para repetir los mismos casos con otros modelos.')}</small>
    <div className="row">
      <button disabled={reading||!current.text} onClick={()=>change([...cases,current])}><Plus size={15}/>{t('Adicionar tarefa','Add task','Añadir tarea')}</button>
      <button disabled={reading} onClick={()=>change([...cases,...quickSuite(level)])}>{t('Gerar 4 desafios','Generate 4 challenges','Generar 4 retos')}</button>
    </div>
    {!!cases.length && <ol>
      {cases.map((entry,i)=><li key={i}>
        <details>
          <summary>{i+1} · {exerciseLabel(entry.title)} · {entry.text.slice(0,55)}</summary>
          <pre>{entry.text}</pre>
          {entry.expected && <small>{t('Esperado','Expected','Esperado')} · {entry.expected}</small>}
        </details>
        <IconButton disabled={reading} label={t('Remover tarefa ','Remove task ','Quitar tarea ')+(i+1)}
          onClick={()=>change(cases.filter((_,index)=>index!==i))}><Trash2 size={15}/></IconButton>
      </li>)}
    </ol>}
    <div className="row">
      <input ref={input} type="file" accept=".json" hidden onChange={e=>{
        const file=e.currentTarget.files?.[0]
        e.currentTarget.value=''
        if(file)void load(file)
      }}/>
      <button disabled={reading} onClick={()=>input.current?.click()}><Upload size={15}/>{t('Importar JSON','Import JSON','Importar JSON')}</button>
      {!!cases.length && <button onClick={()=>saveJson(cases,'lume-tests.json')}><Download size={15}/>{t('Baixar bateria','Save suite','Guardar batería')}</button>}
    </div>
    {error && <p role="alert">{error}</p>}
  </details>
}
