import {documentWindow,foldLatin,passageBonus} from '../platform/native.ts'
import {bindings,ensureLogic} from '../platform/logic.ts'
import {fold} from '../history/fold.ts'

const common=new Set(('de da do das dos os as um em na no nas nos para por que qual quais como com '+
  'el la los las del en un una con es cual cuales the and of is in on to for how what are').split(' '))
const encoder=new TextEncoder()

export function termsFor(query:string):string[]{
  ensureLogic()
  return bindings.document_terms(query,common)
}

// The integer part counts distinct terms. Whole words and phrases break ties.
export function passageRanker(query:string,wholeOnly=false,accelerate=true){
  const terms=termsFor(query)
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
    const large=canAccelerate && text.length>=256
    const project=large && /[^\x00-\x7f]/.test(text)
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
    // The preceding scan already proved that an ASCII window has no marks.
    const key=projected??(large && !project?text.toLowerCase():fold(text))
    const matches=terms.filter(term=>key.includes(term))
    if(!matches.length)return 0
    const fast=canAccelerate && key.length>=256
      ?passageBonus(entries(),key,terms.length,projected!==undefined):undefined
    // Both Rust scorers return whole matches plus the phrase fraction.
    // Only re-fold a projection if its sentinels need Unicode tokenization.
    const bonus=fast??bindings.document_bonus(projected===undefined?key:fold(text),terms,matches,common)
    const whole=Math.floor(bonus)
    return (wholeOnly?whole:matches.length)+whole/(2*terms.length)+(bonus-whole)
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
    get hasHits(){return best.length!==0},
    get cutoff(){return best[3]?.score??0},
    get complete(){return best.length===4 && best[3].score===ceiling},
    offer(text:string,page?:number,score=rank(text)){
      const index=bindings.document_slot(best,score,!!terms.length,wholeOnly,page!==undefined)
      // Empty preview windows would displace actual text and a page
      // label alone would make them appear nonempty to the caller.
      if(index===undefined || (!score && !/\S/.test(text)))return
      // A retained substring can otherwise keep an entire decoded chunk alive.
      const copy=text.length>1?[text[0],text.slice(1)].join(''):text
      best.splice(index,0,{score,text:page===undefined?copy:'Página '+page+'\n'+copy})
      if(best.length>4)best.pop()
    },
    results:()=>best.map(hit=>hit.text),
  }
}
