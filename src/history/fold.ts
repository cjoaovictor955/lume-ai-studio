import {logic} from '../platform/logic.ts'

// Shared by the history and document workers without importing the chat client.
export const fold = (text:string):string => logic().unicode_fold(text)
