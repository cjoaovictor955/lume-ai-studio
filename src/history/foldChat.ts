import {bindings,ensureLogic} from '../platform/logic.ts'
import {foldLatin} from '../platform/native.ts'

export function foldChat(text:string):string {
  ensureLogic()
  return bindings.fold_chat(text,foldLatin)
}
