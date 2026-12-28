import {resolveModel} from '../../shared/models.ts'
import {validPromptCache} from '../../shared/promptCache.ts'
import {logic} from '../platform/logic.ts'
import {t} from '../ui/i18n.ts'
import type {Desk} from './desks.ts'
import type {Mode} from './team.ts'

export type DeskEntry={mode:Mode,project:string,versions:Desk[]}
export type DeskBundle={version:1,entries:DeskEntry[]}

function invalid():never{
  throw Error(t('Dados inválidos em Work ou Code.','Invalid Work or Code data.','Datos no válidos en Work o Code.'))
}

function accepts(modelId:string,provider:string,cache:unknown){
  const model=resolveModel(modelId)
  if(!model||model.picture||model.provider!==provider)return false
  if(cache===undefined)return true
  if(!cache||typeof cache!=='object'||Array.isArray(cache))return false
  // Gemini cache references are device-local and omitted by the codec.
  return ('provider' in cache&&cache.provider==='gemini')||validPromptCache(model,cache)
}

export function projectId(value:unknown):string{
  return logic().desk_project_id(value)??invalid()
}

export function portableDesk(value:unknown):Desk{
  return logic().portable_desk(value,accepts)??invalid()
}

export function decodeDesks(value:unknown):DeskEntry[]{
  return logic().decode_desks(value,accepts)??invalid()
}
