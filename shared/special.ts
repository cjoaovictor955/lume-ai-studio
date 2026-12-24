import type {Usage} from './media.ts'
export const specialModels=['omni-moderation-latest','omni-moderation-2024-09-26','text-embedding-3-large','text-embedding-3-small','text-embedding-ada-002']
export const specialMode=(id:string)=>specialModels.includes(id)?id.startsWith('omni-')?'moderate':'embed':undefined
export type SpecialRequest={model:string,text:string,second?:string,image?:string,dimensions?:number}
export type SpecialResult={flagged:boolean,scores:[string,number][]}|{vector:number[],similarity?:number,usage?:Usage}
