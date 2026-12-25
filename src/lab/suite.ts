import {challenge,exercises,requestFor,type Sample} from './experiments.ts'
import {t} from '../ui/i18n.ts'

export type TestCase=Pick<Sample,'text'|'expected'> & {title:string}

export function quickSuite(level:number):TestCase[]{
  return ['Conta encadeada','Ordenação','Cruzar tabelas','Extrair pedido'].map(title=>{
    const {text,expected}=challenge(title,level)
    return {title,text,expected}
  })
}

export function readSuite(raw:string):TestCase[]{
  const invalid=()=>new Error(t('Bateria inválida. Use uma lista JSON com text e, opcionalmente, title e expected.',
    'Invalid suite. Use a JSON array with text and optional title and expected.',
    'Batería no válida. Usa una lista JSON con text y, opcionalmente, title y expected.'))
  let data:unknown
  try{data=JSON.parse(raw)}catch{throw invalid()}
  if(!Array.isArray(data) || !data.length)throw invalid()
  return data.map(item=>{
    if(typeof item?.text!=='string'|| !item.text.trim() ||
        item.expected!==undefined && typeof item.expected!=='string' ||
        item.title!==undefined && typeof item.title!=='string' ||
        Object.keys(item).some(k=>!['title','text','expected'].includes(k)))throw invalid()
    const title=exercises.Texto.includes(item.title)?item.title:'Personalizado'
    return {title,text:item.text.trim(),expected:item.expected?.trim()||undefined}
  })
}

// Check the entire queue before the first paid request. Imported cases never set
// a provider, system prompt, model, tool or attachment.
export function checkSuite(cases:TestCase[],models:string[]){
  cases.forEach((entry,index)=>{
    try{for(const model of models)requestFor(model,{text:entry.text})}
    catch(error){
      if(error instanceof Error)throw new Error('#'+(index+1)+' · '+error.message)
      throw error
    }
  })
}
