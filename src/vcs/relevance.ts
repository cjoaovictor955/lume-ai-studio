import {foldLatin,passageBonus} from '../platform/native.ts'
import {fold} from '../history/versions.ts'

const common=new Set(('de da do das dos os as um em na no nas nos para por que qual quais como com '+
  'el la los las del en un una con es cual cuales the and of is in on to for how what are').split(' '))
const words=(text:string)=>text.match(/[\p{L}\d_-]{2,}/gu)?.filter(word=>/[\p{L}\d]/u.test(word))??[]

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
  function rank(text:string){
    if(!terms.length)return 0
    const latin=canAccelerate && text.length>=256 && /[\xc0-\xff]/.test(text) && !/[^\x00-\xff]/.test(text)
    const key=(latin?foldLatin(text):undefined)??fold(text)
    const matches=terms.filter(term=>key.includes(term))
    if(!matches.length)return 0
    if(canAccelerate && key.length>=256){
      // Query terms take precedence if the entire query consists of common words.
      dictionary??=new TextEncoder().encode([...new Set([...terms,...common])].join(' ')+' ')
      const bonus=passageBonus(dictionary,key,terms.length)
      if(bonus!==undefined){
        const whole=Math.floor(bonus)
        return (wholeOnly?whole:matches.length)+whole/(2*terms.length)+(bonus-whole)
      }
    }
    const tokens=words(key)
    const whole=matches.filter(term=>tokens.includes(term)).length
    if(wholeOnly && !whole)return 0
    const adjacent=terms.length>1 && whole===terms.length &&
      (' '+tokens.filter(w=>!common.has(w) || terms.includes(w)).join(' ')+' ').includes(phrase)
    return (wholeOnly?whole:matches.length)+whole/(2*terms.length)+(adjacent ? 0.25 : 0)
  }
  return {terms,rank}
}
