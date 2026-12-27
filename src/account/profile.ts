import {documentFile} from '../vcs/extensions.ts'
import {readPrompts} from '../chat/drafts.ts'
import type {Conversation} from '../chat/chat.ts'
import {resolveModel} from '../../shared/models.ts'
import {logic} from '../platform/logic.ts'
import {hash,type HistoryResult} from './syncHistory.ts'

type Rows=Record<string,string>
type Store=Pick<Storage,'getItem'|'setItem'>
type Placement=Pick<Conversation,'id'|'folder'>
type Profile={rows:Rows,copies:number,upload:boolean,changed:boolean}
const io={resolveModel,readPrompts,hash,documentFile,uuid:()=>crypto.randomUUID()}

export function validateProfile(data:unknown):Rows {
  return logic().validate_profile(data,io)
}

export async function profilePlan(store:Store,suffix:string,chats:Placement[],remote:Rows,ids:Set<string>) {
  const wasm=logic()
  const plan:Profile=await wasm.profile_plan(store,suffix,chats,remote,ids,io)
  const {rows,copies,upload,changed}=plan
  // Keep the original snapshot and base private until the second revision check.
  return {
    rows,copies,upload,changed,
    verify:()=>wasm.verify_profile(store,suffix,chats,plan,io,false),
    commit:()=>wasm.verify_profile(store,suffix,chats,plan,io,true)
  }
}

export function profilePlacements(local:Placement[],plan:Pick<HistoryResult['plan'],'chats'|'changes'>,
  rows:Rows,readChat:(id:string)=>Promise<Conversation>):Promise<Map<string,Conversation|undefined>> {
  return logic().profile_placements(local,plan,rows,readChat)
}

export function importPreferences(store:Store,suffix:string):Promise<void> {
  return logic().import_preferences(store,suffix,io)
}
