import {logic} from '../platform/logic.ts'
import type {Folder} from './versions.ts'

// Keep opaque IDs in JS, including imported strings with lone surrogates.
// A snapshot belongs to one immutable folders array. As in folderPath, the
// first row with a matching ID wins when importing duplicate definitions.
export function folderIndex(folders:readonly Folder[]){
  const keys=new Map<string,number>()
  for(let i=0;i<folders.length;i++){
    const {id}=folders[i]
    if(id && !keys.has(id))keys.set(id,i+1)
  }
  const key=(id?:string)=>id ? keys.get(id)??0 : 0
  const parents=new Uint32Array(folders.length)
  for(let i=0;i<folders.length;i++)parents[i]=key(folders[i].parent)
  const {FolderIndex}=logic()
  const index=new FolderIndex(parents)
  const labels=new Map<string,string>()
  function path(id?:string){
    return id?Array.from(index.path(key(id)),i=>folders[i]):[]
  }
  function label(id?:string){
    if(!id || !keys.has(id))return ''
    const cached=labels.get(id)
    if(cached!==undefined)return cached
    const value=path(id).map(f=>f.name).join(' / ')
    labels.set(id,value)
    return value
  }
  function inside<T extends {folder?:string}>(list:readonly T[],id:string):T[]{
    const root=key(id)
    if(!root || !list.length)return []
    const chats=new Uint32Array(list.length)
    for(let i=0;i<list.length;i++)chats[i]=key(list[i].folder)
    const positions=index.members(root,chats)
    const out=new Array<T>(positions.length)
    for(let i=0;i<positions.length;i++)out[i]=list[positions[i]]
    return out
  }
  return {path,label,inside}
}
