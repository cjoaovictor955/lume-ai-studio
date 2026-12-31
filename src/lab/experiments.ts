import {locale,t} from '../ui/i18n.ts'
import {logic} from '../platform/logic.ts'
import {resolveModel,acceptsWav,withModel} from '../../shared/models.ts'
import {estimate,newAnswer,reply,validUsage,type Generation} from '../chat/chat.ts'
import {conversationCost,incomplete,type Overrides} from '../usage/pricing.ts'
import type {Attachment,ChatRequest} from '../../shared/types.ts'
import {vision} from '../../server/providers/compatible.ts'

export type Sample={text:string,files?:Attachment[],audioWav?:string,expected?:string,span?:string}
export type Grading='exact'|'flexible'|'lines'|'json'
export type Trial=Pick<Generation,'model'|'usage'|'finishedAt'|'partialUsage'> & {
  alias?:string,vote?:boolean,batch?:number,title:string,span?:string,response:string,expected?:string,match?:boolean,grading?:Grading,
  elapsed:number,first?:number,input?:number,output?:number,warning?:string}

// undefined means automatic. Explicitly clearing the field opts out of grading.
export function answerKey(task:string,original:string,manual?:string,automatic?:string):string|undefined{
  return logic().lab_answer_key(task,original,manual,automatic)
}

// Reapply the selected rubric locally, retaining the original answer and key.
export function gradeTrial(trial:Trial,grading:Grading):Trial{
  return logic().lab_grade_trial(trial,grading)
}
export const exercises={
  Texto:['Memória longa','Conta encadeada','Ordenação','Regras concorrentes','JSON exato','Cruzar tabelas','Extrair pedido','Palavra inversa','Rastreamento','Leitura crítica','Personalizado'],
  Imagem:['Contar formas','Código minúsculo','Ler uma região','Procurar anomalias','Geometria','Descrever cores','Personalizado'],
  Áudio:['Ritmo e pausas','Transcrever','Eventos sonoros','Troca de idioma','Sobreposição de vozes','Personalizado'],
  Vídeo:['Leitura labial','Microgestos','Objeto em movimento','Mudança de cena','Continuidade','Texto passageiro','Personalizado']
}
export type Mode=keyof typeof exercises
export function exerciseLabel(title:string){
  switch(title){
    case 'Memória longa':return t(title,'Long memory','Memoria a largo plazo')
    case 'Conta encadeada':return t(title,'Chained arithmetic','Cálculo encadenado')
    case 'Ordenação':return t(title,'Sorting','Ordenación')
    case 'Regras concorrentes':return t(title,'Competing rules','Reglas en conflicto')
    case 'Cruzar tabelas':return t(title,'Join tables','Cruzar tablas')
    case 'Extrair pedido':return t(title,'Extract an order','Extraer pedido')
    case 'JSON exato':return t(title,'Exact JSON','JSON exacto')
    case 'Palavra inversa':return t(title,'Reverse a word','Palabra al revés')
    case 'Rastreamento':return t(title,'Tracking','Seguimiento')
    case 'Leitura crítica':return t(title,'Critical reading','Lectura crítica')
    case 'Personalizado':return t(title,'Custom','Personalizado')
    case 'Contar formas':return t(title,'Count shapes','Contar figuras')
    case 'Código minúsculo':return t(title,'Tiny code','Código diminuto')
    case 'Ler uma região':return t(title,'Read a region','Leer una región')
    case 'Procurar anomalias':return t(title,'Spot anomalies','Buscar anomalías')
    case 'Geometria':return t(title,'Geometry','Geometría')
    case 'Descrever cores':return t(title,'Describe colors','Describir colores')
    case 'Ritmo e pausas':return t(title,'Rhythm and pauses','Ritmo y pausas')
    case 'Transcrever':return t(title,'Transcribe','Transcribir')
    case 'Eventos sonoros':return t(title,'Sound events','Eventos sonoros')
    case 'Troca de idioma':return t(title,'Language switching','Cambio de idioma')
    case 'Sobreposição de vozes':return t(title,'Overlapping voices','Voces superpuestas')
    case 'Leitura labial':return t(title,'Lip reading','Lectura de labios')
    case 'Microgestos':return t(title,'Microgestures','Microgestos')
    case 'Objeto em movimento':return t(title,'Moving object','Objeto en movimiento')
    case 'Mudança de cena':return t(title,'Scene change','Cambio de escena')
    case 'Continuidade':return t(title,'Continuity','Continuidad')
    case 'Texto passageiro':return t(title,'Fleeting text','Texto fugaz')
    case 'Texto':return t(title,'Text','Texto')
    case 'Imagem':return t(title,'Image','Imagen')
    case 'Áudio':return t(title,'Audio','Audio')
    case 'Vídeo':return t(title,'Video','Vídeo')
    default:return title
  }
}
// Keep the public catalog lazy so language switches also update existing imports.
export const instructions:Record<string,string>={}
for(const title of [...exercises.Imagem,...exercises.Áudio,...exercises.Vídeo,'Leitura crítica']){
  if(title!=='Personalizado')Object.defineProperty(instructions,title,{
    enumerable:true,configurable:true,get:()=>logic().lab_instruction(title,locale())
  })
}
export function challenge(title:string,level:number,random=Math.random):Sample {
  return logic().lab_challenge(title,level,locale(),random)
}
export function supportsVision(id:string):boolean {
  return logic().lab_vision(id,resolveModel(id),vision)
}

const requestAdapters={
  resolveModel,acceptsWav,vision,estimate,withModel,
  get chat(){return Error(t('Escolha um modelo de conversa.','Choose a chat model.','Elige un modelo de chat.'))},
  get audio(){return Error(t('O envio de áudio neste modo precisa de Gemini ou GPT-6.3 Astra.','Audio input in this mode requires Gemini or GPT-6.3 Astra.','El envío de audio en este modo requiere Gemini o GPT-6.3 Astra.'))},
  get image(){return Error(t('Escolha um modelo com visão.','Choose a vision model.','Elige un modelo con visión.'))},
  get context(){return Error(t('A amostra excede a janela do modelo. Reduza a dificuldade.','Sample exceeds the context window. Lower the difficulty.','La muestra supera la ventana de contexto del modelo. Reduce la dificultad.'))}
}
export function requestFor(model:string,sample:Sample):ChatRequest {
  return logic().lab_request(model,sample,requestAdapters)
}

export function validateSuiteRequests(cases:Pick<Sample,'text'>[],models:string[],completed=0){
  logic().lab_check_suite(cases,models,requestAdapters,completed)
}

export async function* compareSample(models:readonly string[],title:string,sample:Sample,signal:AbortSignal,
  start:(model:string)=>void,progress:(text:string)=>void,send=reply) {
  signal.throwIfAborted()
  // Validate both targets before a potentially billable request to either.
  const requests:ChatRequest[]=logic().lab_requests(models as string[],sample,requestAdapters)
  for(const request of requests) {
    signal.throwIfAborted()
    start(request.model)
    yield await measure(request,title,sample,signal,progress,send)
  }
}

export async function experiment(model:string,title:string,sample:Sample,signal:AbortSignal,
  progress:(text:string)=>void,send=reply):Promise<Trial>{
  signal.throwIfAborted()
  return measure(requestFor(model,sample),title,sample,signal,progress,send)
}

async function measure(request:ChatRequest,title:string,sample:Sample,signal:AbortSignal,
  progress:(text:string)=>void,send:typeof reply):Promise<Trial>{
  const runtime=logic()
  const start=performance.now()
  const elapsed=()=>performance.now()-start
  const trial:Trial=runtime.lab_trial(request.model,title,sample)
  let done=false
  for await(const event of send(request,signal)){
    signal.throwIfAborted()
    done=runtime.lab_event(trial,event,validUsage,elapsed,progress)
    if(done)break
  }
  signal.throwIfAborted()
  return runtime.lab_finish(trial,done,elapsed,Date.now,
    t('Teste interrompido ou sem resposta.','Test interrupted or no response received.','Prueba interrumpida o sin respuesta.'))
}

export function trialCosts(rows:readonly Trial[],custom:Overrides){
  return conversationCost(logic().lab_turns(rows as Trial[],newAnswer),custom)
}

type BlindTrial=Pick<Trial,'alias'|'model'|'batch'|'vote'|'title'|'span'|'response'|'expected'|'match'|'grading'|'elapsed'|'first'|'input'|'output'>
type PricedTrial=Trial & {costUsd:number|null,estimatedCost:boolean,partialCost:boolean,unknownCache:boolean}

export function trialReport(rows:readonly Trial[],custom:Overrides,revealed:boolean):(BlindTrial|PricedTrial)[]{
  return logic().lab_report(rows as Trial[],revealed,(row:Trial)=>trialCosts([row],custom).total,incomplete)
}

type ResultStats={count:number,graded:number,hits:number,elapsed:number}
type ComparisonStats={starts:number,firstMs:number,votes:number,decisions:number}
type Comparison={
  complete:Set<number>,different:Set<number>,blind:Set<number>,pending:Set<number>,
  voted:number,models:Map<string,ComparisonStats>
}

// wasm-bindgen declares JS arrays as mutable even for borrowed inputs.
export function resultsByModel(rows:readonly Trial[]):Map<string,ResultStats>{
  return logic().lab_results(rows as Trial[])
}

export function comparisons(rows:readonly Trial[],grading:Grading,revealedThrough=0):Comparison{
  return logic().lab_comparisons(rows as Trial[],grading,revealedThrough)
}

export function toggleVote(rows:Trial[],batch:number,alias:string,revealedThrough:number):Trial[]{
  return logic().lab_toggle_vote(rows,batch,alias,revealedThrough)
}

export {envelope,movement,wav} from '../platform/media.ts'
