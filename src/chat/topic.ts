import {bindings,ensureLogic} from '../platform/logic.ts'

// The native selector reads only bounded portions of the first user messages.
export function topic(turns:{prompt:{text:string}}[]){
  if(!turns.length)return
  ensureLogic()
  return bindings.chat_topic(turns)
}
