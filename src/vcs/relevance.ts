import {documentWindow,foldLatin,passageBonus} from '../platform/native.ts'
import {fold} from '../history/fold.ts'

const common=new Set(('de da do das dos os as um em na no nas nos para por que qual quais como com '+
  'el la los las del en un una con es cual cuales the and of is in on to for how what are').split(' '))
const words=(text:string)=>text.match(/[\p{L}\d_-]{2,}/gu)?.filter(word=>/[\p{L}\d]/u.test(word))??[]
const encoder=new TextEncoder()

export function termsFor(query:string){
  const all=[...new Set(words(fold(query.slice(0,2000))))]
  const keywords=all.filter(term=>!common.has(term))
  return (keywords.length?keywords:all).slice(0,24)
}

// The integer part counts distinct terms. Whole words and phrases break ties.
export function passageRanker(query:string,wholeOnly=false,accelerate=true){
  const terms=termsFor(query)
  const phrase=' '+terms.join(' ')+' '
  const canAccelerate=accelerate && terms.every(term=>/^[a-z0-9_-]+$/.test(term))
  let dictionary:Uint8Array|undefined
  // Query terms take precedence if the entire query consists of common words.
  const entries=()=>dictionary??=encoder.encode([...new Set([...terms,...common])].join(' ')+' ')
  const rankBytes=canAccelerate && terms.length
    ? (bytes:Uint8Array)=>documentWindow(entries(),bytes,terms.length,wholeOnly)
    : undefined
  let scratch:Uint8Array|undefined
  function rank(text:string){
    if(!terms.length)return 0
    const project=canAccelerate && text.length>=256 && /[^\x00-\x7f]/.test(text)
    // PDF.js supplies strings. Score each complete window in one call, also
    // after an unsupported Unicode window has ended byte streaming.
    const completeWindow=project && text.length<=2400 && !!encoder.encodeInto
    if(completeWindow && rankBytes){
      scratch??=new Uint8Array(2400*3)
      const {written}=encoder.encodeInto(text,scratch)
      const result=rankBytes(scratch.subarray(0,written))
      if(result)return result.score
    }
    const projected=project && !completeWindow?foldLatin(text,true):undefined
    const key=projected??fold(text)
    const matches=terms.filter(term=>key.includes(term))
    if(!matches.length)return 0
    if(canAccelerate && key.length>=256){
      const bonus=passageBonus(entries(),key,terms.length,projected!==undefined)
      if(bonus!==undefined){
        const whole=Math.floor(bonus)
        return (wholeOnly?whole:matches.length)+whole/(2*terms.length)+(bonus-whole)
      }
    }
    const tokens=words(projected===undefined?key:fold(text))
    const whole=matches.filter(term=>tokens.includes(term)).length
    if(wholeOnly && !whole)return 0
    const adjacent=terms.length>1 && whole===terms.length &&
      (' '+tokens.filter(w=>!common.has(w) || terms.includes(w)).join(' ')+' ').includes(phrase)
    return (wholeOnly?whole:matches.length)+whole/(2*terms.length)+(adjacent ? 0.25 : 0)
  }
  return {terms,rank,rankBytes}
}

// Stable, bounded top four. Ties retain the earlier source passage. Once all
// four have every term and the phrase bonus no later window can improve them.
export function bestPassages(query:string,wholeOnly:boolean){
  const {terms,rank,rankBytes}=passageRanker(query,wholeOnly)
  const ceiling=terms.length+(terms.length>1 ? 0.75 : terms.length ? 0.5 : 0)
  const best:{score:number,text:string}[]=[]
  return {
    terms,
    rankBytes,
    get complete(){return best.length===4 && best[3].score===ceiling},
    offer(text:string,page?:number,score=rank(text)){
      if(!score && (wholeOnly || (terms.length && page===undefined)))return
      if(best.length===4 && score<=best[3].score)return
      let index=best.length
      while(index>0 && best[index-1].score<score)index--
      best.splice(index,0,{score,text:page===undefined?text:'Página '+page+'\n'+text})
      if(best.length>4)best.pop()
    },
    results:()=>best.map(hit=>hit.text),
  }
}
