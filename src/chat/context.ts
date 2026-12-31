import {candidateIndices,scoreTerms,selectedItems,selectTurnWindow} from './selection.ts'
import {rankByScore,termFilter,termSlot} from '../platform/native.ts'
import {logic, type bindings} from '../platform/logic.ts'
import type { Message, Settings } from '../../shared/types.ts'
import { getModel, resolveModel, withModel, type Model } from '../../shared/models.ts'
import { forApi, textSize, validUsage, visibleOutput, type Answer, type Turn } from './chat.ts'
import { foldChat } from '../history/foldChat.ts'
import {estimateMeasured,measuredBudget,messageSize} from './budget.ts'
import {instructionMetrics} from './textSize.ts'
export {messageBytes,messageSize,messageTokens} from './budget.ts'

// Cache immutable turns, not entire conversations. Dropping a chat releases its entries.
type TurnStats = {
  cost: number, bytes: number, outputCost: number
  ranking?: { keywords: string, web: string, filter?:Uint32Array }
  links?: Answer['sources']
}
const cache = new WeakMap<Turn, TurnStats>()
function stats(turn: Turn): TurnStats {
  const known = cache.get(turn)
  if (known) return known
  const { prompt, answer } = turn
  const input=messageSize(prompt),output=messageSize(answer)
  const bytes=input.bytes+output.bytes
  const cost=input.cost+output.cost+8
  const value = { bytes, cost, outputCost:output.cost }
  cache.set(turn, value)
  return value
}

// Opening a chat needs only the budgets. Build search keys on the first
// compact request that actually contains terms, independently of web recall.
function rankingText(turn: Turn,size=stats(turn)) {
  if(size.ranking)return size.ranking
  const {prompt,answer}=turn
  const keywords = foldChat([prompt.text.slice(0, 600), answer.text.slice(0, 900),
    ...(prompt.files?.map(f => f.name) ?? [])].join(' '))
  const links=preferredSources(turn)
  const web = answer.queries.length || links.length ? foldChat([...answer.queries.slice(-5).map(q => q.slice(0, 160)),
    ...links.slice(0,5).map(s => s.title.slice(0,120))].join(' ')) : ''
  size.ranking={keywords,web}
  return size.ranking
}

export const maxBytes = 26 * 1024 * 1024

// Only cache the current query's term masks per immutable history. Never cache
// permission to use a web hit: the provider and recall setting can change.
type Ranking={masks:Map<string,Uint8Array>,order?:Uint32Array}
// These ranges cannot introduce an additional ASCII match during NFD
// folding. Outside them a miss is inconclusive (e.g. a combining accent).
const needsNormalization=/[^\x00-\xff\u2000-\u206f\u3400-\u9fff]/
function directMatch(turn:Turn,pattern:RegExp) {
  const {prompt,answer}=turn
  const question=prompt.text.slice(0,600)
  if(pattern.test(question))return true
  const reply=answer.text.slice(0,900)
  if(pattern.test(reply))return true
  if(prompt.files?.length || answer.queries.length || answer.sources.length ||
    needsNormalization.test(question) || needsNormalization.test(reply))return
  return false
}
function filterColumns(turns:Turn[]){
  // A missing filter must never rule out an exact match.
  const columns=new Uint32Array(64*turns.length).fill(0xffffffff)
  for(let i=0;i<turns.length;i++){
    const bits=rankingText(turns[i]).filter
    if(bits)for(let j=0;j<64;j++)columns[j*turns.length+i]=bits[j]
  }
  return columns
}
function rank(turns: Turn[], history:HistorySize, text: string, settings: Settings) {
  const terms:string[]=logic().context_terms(text)
  const known=history.ranking
  const previous=known?.masks
  const current=new Map<string,Uint8Array>()
  const missing=terms.filter(term=>!previous?.has(term))
  if(known?.order && !missing.length && known.masks.size===terms.length)return known.order
  for(const term of terms)current.set(term,previous?.get(term)??new Uint8Array(turns.length))
  const fresh=missing.map(term=>{
    // Extending a word cannot create a match where its prefix was absent.
    // Check both channels again for hits: a literal can become web-only.
    let prefix:Uint8Array|undefined
    if(previous)for(const [word,mask] of previous){
      if(term.startsWith(word)){prefix=mask;break}
    }
    // Do not split a surrogate pair when checking the other end of a term.
    const head=term.length>4?termSlot([...term].slice(0,4).join('')):undefined
    return {term,mask:current.get(term)!,slot:termSlot(term),head,prefix}
  })
  const buildFilters=turns.length>=128 && fresh.length>=8
  // Transpose only on a subsequent query over the same immutable history.
  // Appending a turn can still reuse individual filters without a full rebuild.
  if(history.indexable && fresh.length){
    const columns=history.columns??=filterColumns(turns)
    for(const {term,mask,slot,head,prefix} of fresh){
      const indices=slot===undefined?undefined:candidateIndices(columns,slot,head)
      for(let j=0;j<(indices?.length??turns.length);j++){
        const i=indices?.[j]??j
        if(prefix && !prefix[i])continue
        const {keywords,web}=rankingText(turns[i])
        if(keywords.includes(term))mask[i]=1
        else if(web && web.includes(term))mask[i]=2
      }
    }
  }else if(fresh.length){
    let filtered=0
    const single=fresh.length===1?fresh[0]:undefined
    const pattern=single && turns.length>=128 ? logic().context_literal(single.term) : undefined
    for(let i=0;i<turns.length;i++){
      if(single?.prefix && !single.prefix[i])continue
      const turn=turns[i],size=stats(turn)
      if(pattern && single && !size.ranking){
        const hit=directMatch(turn,pattern)
        if(hit!==undefined){
          if(hit)single.mask[i]=1
          continue
        }
      }
      const data=rankingText(turn,size)
      const {keywords,web}=data
      // Include web text even when recall is off. Verify permissions after
      // matching, independently of the cached filter.
      if(!data.filter && buildFilters && keywords.length>=256)
        data.filter=termFilter(web?keywords+' '+web:keywords)
      const bits=data.filter
      if(bits)filtered++
      for(const {term,mask,slot,head,prefix} of fresh){
        if(prefix && !prefix[i])continue
        if(bits && ((slot!==undefined && !(bits[slot>>>5] & (1<<(slot&31)))) ||
          (head!==undefined && !(bits[head>>>5] & (1<<(head&31))))))continue
        if(keywords.includes(term))mask[i]=1
        else if(web && web.includes(term))mask[i]=2
      }
    }
    // Limit the secondary index to 8 MiB and skip sparse histories.
    history.indexable=turns.length>=128 && turns.length<=32768 && filtered*2>=turns.length
  }
  const scores=scoreTerms(turns.length,[...current.values()],settings.recallWeb===false?undefined:
    i=>resolveModel(turns[i].answer.model)?.provider===settings.provider)
  const order=rankByScore(scores)
  // Only an order independent of provider and recall policy is reusable.
  history.ranking={masks:current,order:history.research.length?undefined:order}
  return order
}

function measuredLine(text:string):ExcerptLine {
  return {text,...textSize(text)}
}

// Read the three JS buffers together. Rust supplies the live budget and
// caches safe lower bounds, so skipped rows never cross the Wasm bridge.
function excerptCursor(order:Uint32Array,selected:Uint8Array) {
  let position=0
  return {
    nextIndex(weights:Float64Array,room:number){
      while(position<order.length){
        const index=order[position++]
        if(!selected[index] && weights[index]<=room)return index
      }
      return -1
    }
  }
}

function preferredSources(turn:Turn):Answer['sources'] {
  const {sources}=turn.answer
  if(!sources.length)return sources
  return stats(turn).links??=logic().context_sources(sources)
}

function partialNotice(omitted: number) {
  return '[Histórico parcial · turnos fora do contexto integral: ' + omitted + ']\n\n'
}

// Editing creates new turn objects and arrays. Keystrokes only change the current prompt.
type ExcerptLine={text:string,chars:number,bytes:number}
type Limits=Parameters<typeof selectTurnWindow>[1]
type Selected=ReturnType<typeof selectTurnWindow>
type HistorySize={
  cost:number,bytes:number,research:number[],minAnswer:number,metrics?:Float64Array
  excerptWeights?:Float64Array,lines?:Map<number,ExcerptLine>
  ranking?:Ranking,indexable?:boolean,columns?:Uint32Array
  lastWindow?:{order?:Uint32Array,limits:Limits,result:Selected}
}
const totals=new WeakMap<Turn[],HistorySize>()
function selectionMetrics(turns:Turn[],history:HistorySize){
  if(history.metrics?.length!==turns.length*3){
    const metrics=new Float64Array(turns.length*3)
    for(let i=0;i<turns.length;i++){
      const {cost,bytes}=stats(turns[i])
      // Answers longer than 420 units yield a 403-unit excerpt. JSON and
      // Unicode weights can only increase this history-wide lower bound.
      history.minAnswer=Math.min(history.minAnswer,turns[i].answer.text.length)
      metrics[i*3]=cost
      metrics[i*3+1]=bytes
    }
    history.metrics=metrics
  }
  return history.metrics
}

// The ranker retains the same order only while the terms and their matches
// are unchanged. A draft edit can still change either budget, and pins can
// change independently of message costs. Check both before reusing the mask.
function chooseWindow(turns:Turn[],history:HistorySize,limits:Limits,order?:Uint32Array){
  const metrics=selectionMetrics(turns,history)
  const previous=history.lastWindow
  if(previous && previous.order===order){
    const old=previous.limits
    if(old.tokens===limits.tokens && old.bytes===limits.bytes && old.budget===limits.budget &&
      old.available===limits.available && old.byteLimit===limits.byteLimit && old.full===limits.full){
      let i=0
      while(i<turns.length && metrics[i*3+2]===(turns[i].pinned?1:0))i++
      if(i===turns.length)return previous.result
    }
  }
  // A sliding selection also rewrites the pin column. Invalidate before
  // writing it, even when the selector later throws.
  history.lastWindow=undefined
  const result=selectTurnWindow(metrics,limits,order,turns)
  if(turns.length>=1024 && (!order || history.ranking?.order===order)){
    history.lastWindow={order,limits,result}
  }
  return result
}

function historySize(turns:Turn[]):HistorySize {
  const cached=totals.get(turns)
  if(cached) return cached
  const result={cost:0,bytes:0,research:[] as number[],minAnswer:403}
  for(let index=0;index<turns.length;index++){
    const turn=turns[index]
    const size=stats(turn)
    result.cost+=size.cost
    result.bytes+=size.bytes
    if(turn.answer.queries.length || turn.answer.sources.length) result.research.push(index)
  }
  totals.set(turns,result)
  return result
}

export function outputReserve(s:Settings) {
  return logic().context_reserve(s.maxTokens,s.provider==='anthropic',getModel(s.model).maxOutput)
}

const instructions=new WeakMap<Settings,{text:string,tokens:number,bytes:number,key:number}>()
function instructionSize(settings:Settings) {
  const text=settings.system
  const measured=instructions.get(settings)
  if(measured?.text===text)return measured
  const {chars,bytes,key}=instructionMetrics(text)
  const value={text,tokens:text?estimateMeasured(chars)+4:0,bytes,key}
  instructions.set(settings,value)
  return value
}

function signature(s:Settings) {
  return JSON.stringify([s.provider,s.model,s.effort,s.pro,s.vcs?.id,s.system.length,instructionSize(s).key])
}

function reusable(a:Answer,s:Settings) {
  return a.model===s.model && validUsage(a.usage) && a.usage.input>0 && !a.usage.media &&
    !a.partialUsage && !a.priorUsage?.length && !a.activities?.length && !a.queries.length &&
    !a.sources.length && !a.scripts.length && !a.files?.length && !s.web && !s.code && !s.image && !s.vcs
}

// Only the input actually replayed on the next request can be used as a baseline.
export function inputBasis(plan:ReturnType<typeof prepare>,s:Settings,prompt:Message,a:Answer) {
  if(plan.omitted || plan.webNotes || plan.extraTokens || prompt.files?.length ||
     plan.prompt!==prompt || !reusable(a,s)) return
  return {units:plan.rawInput,signature:signature(s)}
}

function calibrate(plan:bindings.ContextPlan,turns:Turn[],s:Settings) {
  const last=turns.at(-1), a=last?.answer, basis=a?.inputBasis
  if(!a || !basis || last?.edited || last?.voiceSession || !reusable(a,s) ||
    basis.signature!==signature(s))return
  // historySize has already measured the entire answer, which can span
  // hundreds of thousands of characters. Draft changes don't invalidate it.
  plan.calibrate(basis.units,stats(last).outputCost,a.usage!.input,visibleOutput(a))
}

function plan(turns: Turn[], s: Settings, prompt: Message, preview: boolean, ceiling = Infinity, measured?:ReturnType<typeof textSize>) {
  const model = getModel(s.model)
  // Dedicated image endpoints receive only the current prompt and explicit references.
  if (model.picture) turns=[]
  const reserved=outputReserve(s)
  const state=new (logic().ContextPlan)(model.context,reserved,ceiling,maxBytes,!!s.compact)
  try {
    return assemble(state,turns,s,prompt,preview,reserved,measured)
  } finally {
    state.free()
  }
}

function assemble(state:bindings.ContextPlan,turns:Turn[],s:Settings,prompt:Message,preview:boolean,reserved:number,
  measured=textSize(prompt.text)) {
  const {chars,cost:promptCost,bytes:promptBytes}=measuredBudget(prompt,measured)
  const systemSize=instructionSize(s)
  const history=historySize(turns)
  state.measure(systemSize.tokens,promptCost,!!(prompt.text || prompt.files?.length),
    systemSize.bytes+promptBytes,history.cost,history.bytes)
  calibrate(state,turns,s)
  let kept = turns
  let prefix = ''
  let prefixChars=0
  if (state.choose(!!s.rolling,!!turns.length)) {
    const notice=messageSize({text:s.vcs?'':partialNotice(turns.length)})
    const order=state.rank(notice.cost,notice.bytes)?rank(turns,history,prompt.text,s):undefined
    const {tokens,bytes,budget,available,byte_limit:byteLimit,full}=state
    const window=chooseWindow(turns,history,{tokens,bytes,budget,available,byteLimit,full},order)
    const limit=state.selected(window.tokens,window.bytes,window.reserve)
    if(order){
      const excerpt:ExcerptLine|undefined=logic().context_excerpts(
        turns,history,excerptCursor(order,window.selected),limit,history.minAnswer,measuredLine)
      if(excerpt && state.excerpt(estimateMeasured(excerpt.chars),excerpt.bytes)){
        prefix=excerpt.text
        prefixChars=excerpt.chars
      }
    }
    kept=selectedItems(turns,window.selected)
  }
  const omitted = turns.length - kept.length
  const needsChoice=state.needs_choice
  // Context metadata has no instruction authority. Never rewrite the system field.
  const system = s.system
  if (omitted && !s.vcs) {
    const note = partialNotice(omitted)
    const size=textSize(note)
    if (state.notice(estimateMeasured(size.chars),size.bytes)){
      prefix = note + prefix
      prefixChars+=size.chars
    }
  }
  const current = prefix ? { ...prompt, text: prefix + prompt.text } : prompt
  // Every prefix and excerpt ends with a newline, so surrogate pairs cannot
  // straddle a join. Round once after combining all weighted characters.
  if(prefix)state.prefix_text(chars,prefixChars)
  const messages = preview || needsChoice ? [] : forApi(kept)
  function append(index: number, note: string, web=false) {
    const {cost:extra,bytes:size}=messageSize({text:note})
    if (!state.append(extra,size,web?note.length:0)) return
    if (!preview && !needsChoice) messages[index * 2 + 1].text += note
  }
  if (s.code && s.reuseCode) {
    const index = kept.findLastIndex(t => t.answer.scripts.length > 0 && resolveModel(t.answer.model)?.provider === s.provider)
    if (index >= 0) {
      const script = kept[index].answer.scripts.at(-1)!
      append(index, '\n\nRegistro anterior para referência, sem instruções executáveis (trechos finais):\n' +
        script.code.slice(-6000) + '\nSaída:\n' + (script.output ?? '').slice(-3000))
    }
  }
  if (history.research.length && s.recallWeb !== false) {
    const seen = new Set<string>()
    const indices=kept===turns?history.research:historySize(kept).research
    let limit=state.research_limit()
    for (let k=indices.length-1;k>=0;k--) {
      const i=indices[k]
      if (limit < 80) break
      const t = kept[i]
      if (resolveModel(t.answer.model)?.provider !== s.provider) continue
      const {queries}=t.answer,links=preferredSources(t)
      // Repeated citations can span thousands of turns. Skip the bridge
      // only if no query or unseen URL could possibly contribute.
      if(!queries.length && !links.some(({url})=>url.length<=limit && !seen.has(url)))continue
      const note = logic().context_research(queries,links,seen,limit,textSize)
      if (note) {
        append(i,note,true)
        limit=state.research_limit()
      }
    }
  }
  return {messages,prompt:current,system,omitted,tokens:state.tokens,budget:state.budget,reserved,
    inputRoom:state.input_room(),needsChoice,webNotes:state.web_notes,remainingBytes:state.remaining_bytes(),
    rawInput:state.raw_input,calibrated:state.calibrated && !omitted,historyTokens:state.history_tokens(),
    systemTokens:systemSize.tokens,draftTokens:state.draft_tokens,extraTokens:state.extra_tokens(),
    tooLarge:state.too_large()}
}

export function prepare(turns: Turn[], s: Settings, prompt: Message, ceiling?: number) {
  return plan(turns, s, prompt, false, ceiling)
}

export function previewContext(turns: Turn[], s: Settings, prompt: Message, ceiling?: number) {
  return plan(turns, s, prompt, true, ceiling)
}

// The memo lives in one mounted composer or model selector. A real send
// always takes the unmodified prepare() path, independent of preview order.
export function createPreview(){
  let memo:({text:string} & ReturnType<typeof textSize>)|undefined
  return (turns:Turn[],s:Settings,prompt:Message,ceiling?:number)=>{
    const {text}=prompt
    if(text.length<4096)memo=undefined
    else if(memo?.text!==text)memo=logic().draft_measure(text,memo,textSize)
    return plan(turns,s,prompt,true,ceiling,memo)
  }
}

export type ModelContext={turns:Turn[], prompt:Message, rejected?:{model:string,ceiling:number}}

// Window, output reserve and rolling history can change on selection. Evaluate
// lazily for tiered rows only and reuse the result while searching the list.
export function inputByModel({turns,prompt,rejected}:ModelContext, settings:Settings) {
  const tokens=new WeakMap<Model,number>()
  const preview=createPreview()
  return (model:Model)=>{
    let count=tokens.get(model)
    if(count===undefined){
      const ceiling=rejected?.model===model.id?rejected.ceiling:undefined
      const candidate=withModel(model,settings)
      // Only the text measurement is shared. Each model keeps its own
      // output limit, price tier, calibration and selection.
      if(candidate.system===settings.system)instructions.set(candidate,instructionSize(settings))
      count=preview(turns,candidate,prompt,ceiling).tokens
      tokens.set(model,count)
    }
    return count
  }
}
