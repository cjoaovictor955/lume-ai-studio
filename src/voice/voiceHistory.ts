import type {ToolEvent} from './voiceTools.ts'
import {applyEvent,estimate,newAnswer,type Conversation,type Turn} from '../chat/chat.ts'
import {bindings,ensureLogic} from '../platform/logic.ts'
import {PublicError} from '../../server/transport.ts'
import {measured,timed,type Usage,type Expense,type HistoryMessage} from '../../shared/media.ts'
import {t} from '../ui/i18n.ts'
import type {Attachment,Message} from '../../shared/types.ts'

type VoiceSeed={
  instructions:string,history:HistoryMessage[],remaining:number,
  clipped:boolean,omitted:number,included:number
}
function voiceText(message:Message):string {
  return message.files?.length?bindings.voice_content(message.text,message.files):message.text
}
function project(turn:Turn) {
  const messages:HistoryMessage[]=[]
  let weight=0
  for(const message of [turn.prompt,turn.answer]){
    const text=voiceText(message)
    if(!text.trim())continue
    weight+=estimate(text)
    messages.push({role:message.role,text})
  }
  return {messages,weight}
}
export function voiceSeed(chat:Conversation,limit:number,live:boolean,extra:string,refs:Attachment[]=[]):VoiceSeed{
  ensureLogic()
  // Batch the one full scan. Rust requests message text only for candidate turns.
  const {turns,settings}=chat
  const pins:number[]=[]
  for(let i=0;i<turns.length;i++)if(turns[i].pinned)pins.push(i)
  const seed:VoiceSeed|null=bindings.voice_seed({turns,settings,pins,project},limit,live,extra,refs,estimate)
  if(seed===null)throw new PublicError(t('O contexto fixado excede o limite de voz. Reduza as instruções ou as mensagens fixadas.','Pinned context exceeds the voice limit. Reduce instructions or pinned messages.','El contexto fijado supera el límite de voz. Reduce las instrucciones o los mensajes fijados.'))
  return seed
}

export type SessionUpdate={id:string,turns:Turn[],expenses:Expense[]}
export function withVoice(chat:Conversation,update:SessionUpdate):Conversation{
  ensureLogic()
  return bindings.with_voice(chat,update)
}

const journalApi={newAnswer,applyEvent,measured,timed,string:String,clone:(usage:Usage)=>structuredClone(usage)}
export function voiceJournal(model:string){
  ensureLogic()
  let journal:bindings.VoiceJournal|undefined=new bindings.VoiceJournal(model,crypto.randomUUID(),journalApi)
  return {
    snapshot(fallbackSeconds?:number):SessionUpdate{
      if(!journal)throw Error('Sessão de voz encerrada.')
      return journal.snapshot(fallbackSeconds)
    },
    ingest:(event:Record<string,unknown>):boolean=>journal?.ingest(event)??false,
    record:(event:ToolEvent):void=>journal?.record(event),
    dispose(){
      const state=journal
      journal=undefined
      state?.free()
    }
  }
}
