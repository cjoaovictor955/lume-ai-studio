import {t} from '../ui/i18n.ts'
import {list,replace,type Extension} from '../vcs/extensions.ts'

export const storageKey=(suffix:string)=>'lume.skills.1'+suffix

export function readLibrary(suffix:string){
  const items=list<Extension>(storageKey(suffix))
  const seen=new Set<string>()
  for(const item of items){
    if(typeof item?.id!=='string'||!item.id||seen.has(item.id)||
      typeof item.name!=='string'||!item.name.trim()||typeof item.text!=='string'||!item.text.trim())
      throw Error(t('Confira a biblioteca na Oficina.','Check the library in the Workshop.','Revisa la biblioteca en el Taller.'))
    seen.add(item.id)
  }
  return items
}

// Resolve against the current profile again at submission, including removals from other tabs.
export function selectedSkills(suffix:string,ids:string[]):Extension[]{
  if(!ids.length)return []
  const byId=new Map(readLibrary(suffix).map(item=>[item.id,item]))
  return [...new Set(ids)].map(id=>{
    const item=byId.get(id)
    if(!item)throw Error(t('Uma seleção não está mais na Oficina. Revise as Skills.',
      'A selection is no longer in the Workshop. Review your Skills.',
      'Una selección ya no está en el Taller. Revisa las Skills.'))
    return item
  })
}

export function installSkill(suffix:string,items:Extension[],entry:Pick<Extension,'name'|'text'>){
  const item={id:crypto.randomUUID(),name:entry.name,text:entry.text}
  replace(storageKey(suffix),items,[item,...items])
  return item
}
