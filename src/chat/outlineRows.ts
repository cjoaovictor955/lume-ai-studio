import type { Turn } from './chat.ts'
import { logic } from '../platform/logic.ts'

export const filters = ['Tudo', 'Favoritos', 'Raciocínio', 'Web', 'Código'] as const
type Filter = typeof filters[number]
type Row = {
  index: number, name: string, favorite: boolean, reasoning: boolean, web: boolean, code: boolean
}

const masks:Record<Filter,number>={Tudo:0,Favoritos:1,Raciocínio:2,Web:4,Código:8}
// Keep the host callbacks outside the lifetime of the Wasm handle. They
// must not capture the index that in turn holds a reference to them.
function outlineSource(turns:readonly Turn[],attachment:string) {
  return {
    name(index:number){
      const {prompt}=turns[index]
      return prompt.text.trim() || prompt.files?.[0]?.name || attachment
    },
    flags(index:number){
      const {answer,favoritePrompt,favoriteAnswer}=turns[index]
      return (favoritePrompt || favoriteAnswer?masks.Favoritos:0) |
        (answer.summary?masks.Raciocínio:0) | (answer.queries.length || answer.sources.length?masks.Web:0)
    },
    code(index:number){
      const {answer}=turns[index]
      return !!answer.scripts.length || answer.text.includes('```')
    }
  }
}

export function outlineRows(turns:readonly Turn[],attachment:string) {
  const source=outlineSource(turns,attachment)
  const index=new (logic().OutlineIndex)(source,turns.length)
  return (query:string,filter:Filter,limit:number):{rows:Row[],hasMore:boolean}=>{
    const positions=index.find(query,masks[filter],limit)
    const rows=new Array<Row>(Math.min(limit,positions.length))
    for(let i=0;i<rows.length;i++){
      const index=positions[i],bits=source.flags(index)
      rows[i]={index,name:source.name(index),favorite:!!(bits&masks.Favoritos),
        reasoning:!!(bits&masks.Raciocínio),web:!!(bits&masks.Web),code:source.code(index)}
    }
    return {rows,hasMore:positions.length>limit}
  }
}
