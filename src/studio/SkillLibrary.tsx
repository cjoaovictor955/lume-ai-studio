import {useEffect,useMemo,useState} from 'react'
import {BookOpen,Check,ChevronDown,Download,Plus,Search,Sparkles,X} from 'lucide-react'
import {fold} from '../history/fold.ts'
import {logic} from '../platform/logic.ts'
import {t} from '../ui/i18n.ts'
import type {Extension} from '../vcs/extensions.ts'
import {installSkill,readLibrary,storageKey} from './library.ts'
import './skill-library.css'

type Props={suffix:string,selected:string[],onChange:(ids:string[])=>void}
type Entry={name:string,text:string,kind:'skill'|'ability',category:string}
type Filter=''|Entry['kind']|'installed'|'custom'
type Row={key:string,entry:Entry,installed?:Extension}

function snapshot(suffix:string){
  try {return {items:readLibrary(suffix),error:''}}
  catch {return {items:[],error:t('Não foi possível ler as Skills da Oficina.','Could not read Workshop Skills.','No se pudieron leer las Skills del Taller.')}}
}

function download(entry:Entry){
  const link=document.createElement('a')
  link.href=URL.createObjectURL(new Blob([entry.text],{type:'text/markdown;charset=utf-8'}))
  link.download='SKILL.md'
  link.hidden=true
  document.body.appendChild(link)
  try {link.click()}
  finally {
    link.remove()
    setTimeout(()=>URL.revokeObjectURL(link.href),3000)
  }
}

export function SkillLibrary(props:Props){
  return <Library key={props.suffix} {...props}/>
}

function Library({suffix,selected,onChange}:Props){
  const [library,setLibrary]=useState(()=>snapshot(suffix))
  const [filter,setFilter]=useState<Filter>('')
  const [query,search]=useState('')
  const [opened,open]=useState('')
  const [error,fail]=useState('')
  const {items}=library
  useEffect(()=>{
    function refresh(event:Event){
      if(event instanceof StorageEvent && event.key!==null && event.key!==storageKey(suffix))return
      setLibrary(snapshot(suffix))
    }
    window.addEventListener('storage',refresh)
    window.addEventListener('lume-profile',refresh)
    return ()=>{
      window.removeEventListener('storage',refresh)
      window.removeEventListener('lume-profile',refresh)
    }
  },[suffix])

  // Exact text also recognizes downloaded files imported through the Workshop.
  // Edited copies remain independently selectable, even if their titles match.
  const catalog=useMemo(()=>{
    const entries:Entry[]=logic().skill_catalog('','')
    return new Map(entries.map(entry=>[entry.text,entry]))
  },[])
  const custom=t('Personalizadas','Custom','Personalizadas')
  const rows=useMemo(()=>{
    const out:Row[]=[]
    const installed=new Map<string,Extension>()
    const kind=filter==='skill'||filter==='ability'?filter:''
    const terms=fold(query).split(/\s+/).filter(Boolean)
    for(const item of items){
      const source=catalog.get(item.text)
      const original=source?.name===item.name ? source : undefined
      if(original && filter!=='installed' && !installed.has(item.text)){
        installed.set(item.text,item)
        continue
      }
      const entry:Entry=original??{...item,kind:'skill',category:custom}
      if((kind && entry.kind!==kind)||(filter==='custom' && original))continue
      if(terms.length){
        const index=fold(entry.category+' '+entry.name+' '+entry.text)
        if(!terms.every(term=>index.includes(term)))continue
      }
      out.push({key:item.id,entry,installed:item})
    }
    if(filter!=='installed' && filter!=='custom'){
      const entries:Entry[]=logic().skill_catalog(query,kind)
      for(const entry of entries)out.push({key:'catalog:'+entry.name,entry,installed:installed.get(entry.text)})
    }
    return out
  },[items,catalog,custom,query,filter])

  function install(entry:Entry){
    try {
      installSkill(suffix,items,entry)
      fail('')
    } catch {
      setLibrary(snapshot(suffix))
      fail(t('Não foi possível instalar. Confira o espaço e a lista atualizada.',
        'Installation failed. Check storage and the refreshed list.',
        'No se pudo instalar. Revisa el espacio y la lista actualizada.'))
    }
  }
  const filters:[Filter,string][]=[
    ['',t('Todas','All','Todas')],['skill','Skills'],['ability',t('Habilidades','Abilities','Habilidades')],
    ['installed',t('Instaladas','Installed','Instaladas')],['custom',custom]
  ]
  const title=t('Skills e habilidades','Skills and abilities','Skills y habilidades')
  const find=t('Buscar por nome, tema ou instrução','Search by name, topic or instruction','Buscar por nombre, tema o instrucción')
  return <section className="skill-library" aria-label={title}>
    <div className="sl-heading"><BookOpen size={17}/><strong>{title}</strong>
      <small aria-live="polite">{selected.length} {t('selecionadas','selected','seleccionadas')}</small>
    </div>
    <small>{t('Instale na Oficina VCS e selecione o que usar nesta tarefa.',
      'Install in the VCS Workshop and select what to use for this task. Catalog in Portuguese.',
      'Instala en el Taller VCS y elige qué usar en esta tarea. Catálogo en portugués.')}</small>
    {selected.length>0 && <div className="sl-selection">{selected.map(id=>{
      const item=items.find(x=>x.id===id)
      const name=item?.name??t('Indisponível','Unavailable','No disponible')
      return <button key={id} type="button" aria-label={t('Desmarcar ','Deselect ','Deseleccionar ')+name}
        onClick={()=>onChange(selected.filter(x=>x!==id))}><span dir="auto">{name}</span><X size={13}/></button>
    })}</div>}
    <div className="sl-search"><Search size={15}/>
      <input type="search" aria-label={find} placeholder={find} value={query} onChange={e=>search(e.target.value)}/>
      <small role="status">{rows.length}</small>
    </div>
    <div className="sl-filters">{filters.map(([id,name])=><button type="button" key={id} aria-pressed={filter===id}
      onClick={()=>setFilter(id)}>{name}</button>)}</div>
    {(library.error||error) && <small role="alert">{library.error||error}</small>}
    <div className="sl-scroll" key={query+':'+filter}>
      {!rows.length && <small>{t('Nenhum item neste filtro.','No matching items.','Sin resultados para este filtro.')}</small>}
      {rows.map(({key,entry,installed})=>{
        const expanded=opened===key
        const active=!!installed&&selected.includes(installed.id)
        const Icon=entry.kind==='skill'?BookOpen:Sparkles
        const action=installed?(active?t('Selecionada','Selected','Seleccionada'):t('Selecionar','Select','Seleccionar')):t('Instalar','Install','Instalar')
        return <div className="sl-item" key={key}>
          <div className="sl-row">
            <button type="button" className="sl-preview" aria-expanded={expanded} onClick={()=>open(expanded?'':key)}>
              <Icon size={15}/>
              <span><span dir="auto">{entry.name}</span>
                <small>{entry.kind==='skill'?'Skill':t('Habilidade','Ability','Habilidad')} · {entry.category}
                  {installed && t(' · Instalada',' · Installed',' · Instalada')}</small>
              </span>
              <ChevronDown size={14}/>
            </button>
            <button type="button" className="sl-action" aria-label={action+' · '+entry.name} aria-pressed={installed?active:undefined}
              disabled={!!library.error}
              onClick={()=>installed?onChange(active?selected.filter(x=>x!==installed.id):[...selected,installed.id]):install(entry)}>
              {active?<Check size={14}/>:!installed?<Plus size={14}/>:null}{action}
            </button>
          </div>
          {expanded && <div className="sl-detail">
            <p dir="auto">{entry.text}</p>
            <button type="button" onClick={()=>download(entry)}><Download size={14}/>{t('Baixar','Download','Descargar')} SKILL.md</button>
          </div>}
        </div>
      })}
    </div>
  </section>
}
