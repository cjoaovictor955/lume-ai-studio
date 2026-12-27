import {documentFile} from '../vcs/extensions.ts'
import {readPrompts} from '../chat/drafts.ts'
import type {Conversation} from '../chat/chat.ts'
import type {Folder} from '../history/versions.ts'
import {resolveModel} from '../../shared/models.ts'

// Only these keys cross the device boundary. No vault, endpoint, active session or draft.
const collections=['prompts.1','folders.1','vcs.1','skills.1','plugins.1']
const single=['theme','enter','sidebar.1','defaults.1','appearance.1']
type Rows=Record<string,string>
type Store=Pick<Storage,'getItem'|'setItem'>
const invalid=()=>Error('Perfil incompatível. Os dados locais foram preservados.')
function check(key:string,value:string) {
  const [group,id,...extra]=key.split('/')
  if(typeof value!=='string' || extra.length) throw invalid()
  if(single.includes(group) && id===undefined) {
    if(group==='theme' ? !['light','dark'].includes(value) :
      group==='defaults.1' ? !resolveModel(JSON.parse(value)?.model) || typeof JSON.parse(value)?.system!=='string' :
      group==='appearance.1' ? !JSON.parse(value) || typeof JSON.parse(value)!=='object' :
      !['true','false'].includes(value)) throw invalid()
    return
  }
  if(!id || !/^[\w-]+$/.test(id)) throw invalid()
  if(group==='place' && /^[\w-]+$/.test(value)) return
  if(!collections.includes(group)) throw invalid()
  const row=JSON.parse(value)
  if(row?.id!==id) throw invalid()
  if(group==='prompts.1') readPrompts('['+value+']')
  else if(typeof row.name!=='string') throw invalid()
  if(group==='vcs.1' && (['automate','automatic','retrieve','deep','matchesOnly'].some(k=>row[k]!==undefined && typeof row[k]!=='boolean') ||
      (row.description!==undefined && typeof row.description!=='string') ||
      ['skills','plugins','starters'].some(k=>row[k]!==undefined && (!Array.isArray(row[k]) || !row[k].every((x:unknown)=>typeof x==='string'))))) throw invalid()
  if(group==='folders.1' && row.project!==undefined &&
    (typeof row.project?.vcs!=='string' || typeof row.project.notes!=='string')) throw invalid()
  if(group==='folders.1' && row.parent!==undefined && typeof row.parent!=='string') throw invalid()
  if(group==='vcs.1' && (!resolveModel(row.settings?.model) || typeof row.settings?.system!=='string'
      || !Array.isArray(row.docs) || !row.docs.every((d:{id:string,name:string})=>typeof d?.id==='string' && typeof d.name==='string'))) throw invalid()
  if(['skills.1','plugins.1'].includes(group) && typeof row.text!=='string') throw invalid()
}
export function validateProfile(data:unknown):Rows {
  if(!data || Array.isArray(data) || typeof data!=='object') throw invalid()
  for(const [key,value] of Object.entries(data)) check(key,value)
  return data as Rows
}
type Placement=Pick<Conversation,'id'|'folder'>
function snapshot(store:Store,suffix:string,chats:Placement[]) {
  const rows:Rows={}
  for(const group of [...single,...collections]) {
    const value=store.getItem('lume.'+group+suffix)
    if(value===null) continue
    if(single.includes(group)) rows[group]=value
    else {
      const items=JSON.parse(value)
      if(!Array.isArray(items)) throw invalid()
      for(const item of items) rows[group+'/'+item.id]=JSON.stringify(item)
    }
  }
  for(const c of chats) if(c.folder && rows['folders.1/'+c.folder]) rows['place/'+c.id]=c.folder
  return validateProfile(rows)
}
async function digests(rows:Rows) {
  return Object.fromEntries(await Promise.all(Object.entries(rows).map(async ([k,v])=>{
    const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))
    return [k,btoa(String.fromCharCode(...new Uint8Array(bytes)))]
  })))
}
export async function profilePlan(store:Store,suffix:string,chats:Placement[],remote:Rows,ids:Set<string>) {
  validateProfile(remote)
  const baseKey='lume.syncBase.1'+suffix
  const previous=store.getItem(baseKey)
  const base:Rows=JSON.parse(previous ?? '{}')
  const here=snapshot(store,suffix,chats)
  const left=await digests(here),right=await digests(remote)
  const rows:Rows={}
  let copies=0
  for(const k of new Set([...Object.keys(here),...Object.keys(remote)])) {
    const [group,id]=k.split('/')
    if(group==='place' && !ids.has(id)) continue
    const a=here[k],b=remote[k]
    if(a===b || right[k]===base[k]) { if(a!==undefined) rows[k]=a;continue }
    if(left[k]===base[k] || !a || (!base[k] && single.includes(group))) {
      if(b!==undefined) rows[k]=b
      continue
    }
    // Concurrent edits preserve both versions of user-authored material.
    rows[k]=a
    if(b && collections.includes(group) && (group!=='folders.1' || JSON.parse(b).project)) {
      const copy=JSON.parse(b)
      copy.id=crypto.randomUUID()
      if(group==='folders.1')copy.name+=' · 2'
      rows[group+'/'+copy.id]=JSON.stringify(copy)
      copies++
    }
  }
  for(const [k,v] of Object.entries(rows)) if(k.startsWith('place/') && !rows['folders.1/'+v]) delete rows[k]
  // Reuse digests for unchanged rows. A new digest is needed only for a conflict copy.
  const digested:Rows={}
  const fresh:Rows={}
  for(const [k,v] of Object.entries(rows)) {
    if(v===here[k]) digested[k]=left[k]
    else if(v===remote[k]) digested[k]=right[k]
    else fresh[k]=v
  }
  const next=JSON.stringify({...digested,...await digests(fresh)})
  const changed=(a:Rows,b:Rows)=>Object.keys({...a,...b}).some(k=>a[k]!==b[k])
  const verify=()=>{
    if(previous!==store.getItem(baseKey) || changed(here,snapshot(store,suffix,chats)))
      throw Error('Perfil alterado durante a sincronização. Sincronize novamente.')
  }
  function commit() {
    verify()
    if(!changed(here,rows) && previous===next) return
    for(const group of collections) {
      const items=Object.entries(rows).filter(([k])=>k.startsWith(group+'/')).map(([,v])=>JSON.parse(v))
      if(group==='folders.1') for(const folder of items as Folder[]) {
        if(folder.parent && !rows['folders.1/'+folder.parent]) delete folder.parent
      }
      const key='lume.'+group+suffix
      if(JSON.stringify(items)!==(store.getItem(key)??'[]')) store.setItem(key,JSON.stringify(items))
    }
    for(const group of single) if(rows[group]!==undefined) store.setItem('lume.'+group+suffix,rows[group])
    store.setItem(baseKey,next)
  }
  return {rows,copies,commit,verify,upload:changed(remote,rows),changed:changed(here,rows)}
}

export async function importPreferences(store:Store,suffix:string) {
  const source=snapshot(store,'',[])
  const dest=snapshot(store,suffix,[])
  for(const [k,v] of Object.entries(source)) if(k.startsWith('vcs.1/') && !dest[k]) {
    for(const doc of JSON.parse(v).docs) {
      const file=await documentFile('',doc.id)
      if(file && !await documentFile(suffix,doc.id)) await documentFile(suffix,doc.id,file)
    }
  }
  for(const group of collections) {
    const items=Object.entries({...source,...dest}).filter(([k])=>k.startsWith(group+'/')).map(([,v])=>JSON.parse(v))
    store.setItem('lume.'+group+suffix,JSON.stringify(items))
  }
  for(const k of single) if(source[k] && !dest[k]) store.setItem('lume.'+k+suffix,source[k])
}
