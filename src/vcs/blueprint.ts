import {logic} from '../platform/logic.ts'
import {models} from '../../shared/models.ts'
import type {Settings} from '../../shared/types.ts'

export type VcsFields={name:string,description:string,starters:string[],system:string}
export type Shareable={name:string,description?:string,starters?:string[],settings:Pick<Settings,'system'|'model'>}
export type Blueprint=VcsFields & {suggestedModel?:string}
export const maxBlueprintBytes=16*1024*1024

export function blueprint(agent:Shareable):Blueprint {
  return logic().vcs_blueprint(agent,models)
}

export function vcsFields(value:Blueprint):VcsFields {
  return logic().vcs_fields(value)
}

export function encodeBlueprint(value:Blueprint) {
  const json=JSON.stringify(logic().vcs_export_blueprint(value,models),null,2)
  if(new Blob([json]).size>maxBlueprintBytes) throw Error('size')
  return json
}

export async function readBlueprint(source:Blob|string):Promise<Blueprint> {
  const file=typeof source==='string'?new Blob([source]):source
  if(file.size>maxBlueprintBytes) throw Error('size')
  let data:unknown
  try {data=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer()))}
  catch {throw Error('invalid')}
  return logic().vcs_validate_blueprint(data,models)
}
