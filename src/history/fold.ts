import {bindings,ensureLogic} from '../platform/logic.ts'

// Shared by the history and document workers without importing the chat client.
export function fold(text:string):string {
  ensureLogic()
  return bindings.unicode_fold(text)
}
