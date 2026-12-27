import {logic} from '../platform/logic.ts'
import {foldLatin} from '../platform/native.ts'

export function foldChat(text:string):string {
  return logic().fold_chat(text,foldLatin)
}
