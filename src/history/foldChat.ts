import { fold } from './fold.ts'
import { foldLatin } from '../platform/native.ts'

// ASCII is cheaper to lowercase directly. Only pay the Wasm copy for text
// with Latin accents. Unsupported characters still use the full Unicode fold.
export function foldChat(text: string) {
  if (/[\u00c0-\u00ff]/.test(text) && !/[\u0100-\uffff]/.test(text))
    return foldLatin(text) ?? fold(text)
  return fold(text)
}
