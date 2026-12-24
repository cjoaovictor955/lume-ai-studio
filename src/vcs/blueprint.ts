import {models} from '../../shared/models.ts'
import type {Settings} from '../../shared/types.ts'

export type VcsFields={name:string,description:string,starters:string[],system:string}
export type Shareable={name:string,description?:string,starters?:string[],settings:Pick<Settings,'system'|'model'>}
export type Blueprint=VcsFields & {suggestedModel?:string}
export const maxBlueprintBytes=16*1024*1024
const format='lume-vcs'
const version=1
const allowed=new Set(['format','version','name','description','starters','system','suggestedModel'])

// A model hint is only a public catalog label. Never serialize local connection
// aliases, custom API IDs, device IDs or any of the original settings.
export function blueprint(agent:Shareable):Blueprint {
  const {name,description='',starters=[],settings}=agent
  const suggestedModel=models.find(m=>m.id===settings.model)?.label
  return {name,description,starters:[...starters],system:settings.system,suggestedModel}
}

export function vcsFields({name,description,starters,system}:Blueprint):VcsFields {
  return {name,description,starters:[...starters],system}
}

// Catch common accidental pastes. Human review remains necessary for free text.
const credential=/(?:\b(?:sk-|gsk_|AIza|ya29\.)[\w.-]{16,}|\bBearer\s+[\w+./=-]{12,}|(?:api[_-]?key|access_token|client_secret)["']?\s*[:=]\s*["']?[\w+./=-]{8,}|-----BEGIN (?:\w+ )?PRIVATE KEY-----|https?:\/\/[^\s/:@]+:[^\s/@]+@)/i
function checkText(field:unknown):asserts field is string {
  if(typeof field!=='string' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\u202a-\u202e\u2066-\u2069]/.test(field)) throw Error('invalid')
  if(credential.test(field)) throw Error('credential')
}
function validate(value:unknown):Blueprint {
  if(!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(k=>!allowed.has(k))) throw Error('invalid')
  const data=value as Record<string,unknown>
  const {name,description,system,starters=[],suggestedModel}=data
  if(data.format!==format || data.version!==version || !Array.isArray(starters)) throw Error('invalid')
  checkText(name)
  checkText(description)
  checkText(system)
  if(!name.trim() || /[\r\n]/.test(name) || /[\r\n]/.test(description)) throw Error('invalid')
  if(suggestedModel!==undefined) {
    checkText(suggestedModel)
    if(suggestedModel.length>256 || /[/:@\r\n]/.test(suggestedModel)) throw Error('invalid')
  }
  const lines:string[]=[]
  for(const field of starters) {
    checkText(field)
    for(const [line] of field.matchAll(/[^\r\n]+/g)) {
      if(!line.trim()) continue
      // Each starter can become a button. Bound the work of an untrusted file.
      if(lines.length>=4096) throw Error('starters')
      lines.push(line)
    }
  }
  // Keep older exports usable when the catalog changes.
  return {name,description,system,starters:lines,suggestedModel:models.find(m=>m.label===suggestedModel)?.label}
}

export function encodeBlueprint(value:Blueprint) {
  const data=validate({format,version,...vcsFields(value),suggestedModel:value.suggestedModel})
  const json=JSON.stringify({format,version,...data},null,2)
  if(new Blob([json]).size>maxBlueprintBytes) throw Error('size')
  return json
}

export async function readBlueprint(source:Blob|string) {
  const file=typeof source==='string'?new Blob([source]):source
  if(file.size>maxBlueprintBytes) throw Error('size')
  let data:unknown
  try {data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))}
  catch {throw Error('invalid')}
  return validate(data)
}
