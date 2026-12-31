import {logic} from '../platform/logic.ts'

type Excerpt={prefix:string,char:string,suffix:string}
type Difference={line:number,column:number,actual:Excerpt,expected:Excerpt}

export function differenceContext(actual:string,expected:string):Difference|undefined {
  return logic().vcs_difference(actual,expected,true)
}
