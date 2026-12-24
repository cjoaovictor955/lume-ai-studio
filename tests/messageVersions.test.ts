import assert from 'node:assert/strict'
import test from 'node:test'
import {getModel,withModel} from '../shared/models.ts'
import {conversation,newAnswer,type Conversation} from '../src/chat.ts'
import {versionIndex,versionLink} from '../src/messageVersions.ts'
import {editAnswer,fork,revisionBranch} from '../src/versions.ts'
import {swipeAction} from '../src/useSwipes.ts'
import {empty,summarize} from '../src/workspace.ts'

function messages(count=2){
  const chat=conversation(withModel(getModel()))
  for(let i=0;i<count;i++)chat.turns.push({
    prompt:{role:'user',text:'Pergunta '+i},answer:{...newAnswer(chat.settings.model),text:'Resposta '+i}
  })
  return chat
}
const index=(...chats:Conversation[])=>versionIndex(chats.map(c=>summarize(empty(c))!))

test('Agrupa edições e regenerações em ordem de criação sem incluir VCS ou ramos manuais',()=>{
  const a=messages()
  const b=editAnswer(a,0,'Ajuste',false)
  const c=editAnswer(b,0,'Trecho',true)
  const d=revisionBranch(a,0,'Nova resposta','answer',0)
  assert.equal(versionLink(d),null)
  d.turns.push({...a.turns[0],answer:{...a.turns[0].answer,text:'Nova'}})
  b.branch!.created=10
  c.branch!.created=20
  d.branch!.created=30
  b.updated=999
  const manual=fork(a,0,'Branch',1,true)
  const vcs=fork(a,0,'Nova resposta')
  const at=index(d,manual,c,vcs,b,a)
  assert.equal(at(a.id,0)?.answer?.count,4)
  assert.equal(at(a.id,0)?.answer?.next?.id,b.id)
  assert.equal(at(b.id,0)?.answer?.next?.id,c.id)
  assert.equal(at(c.id,0)?.answer?.previous?.id,b.id)
  assert.equal(at(d.id,0)?.answer?.previous?.id,c.id)
  assert.equal(at(d.id,0)?.answer?.next,undefined)
  assert.equal(at(manual.id,0),undefined)
  assert.equal(at(vcs.id,0),undefined)
  assert.equal(at(a.id,1),undefined)
  assert.equal(a.turns[0].answer.text,'Resposta 0')
})

test('A pergunta editada volta à resposta de origem. A regeneração pertence só à pergunta escolhida',()=>{
  const a=messages(), b=editAnswer(a,1,'Dois',false)
  const c=revisionBranch(b,1,'Edit','prompt',1)
  c.turns.push({...b.turns[1],prompt:{role:'user',text:'Outra?'}})
  const d=editAnswer(c,1,'Quatro',true)
  const at=index(a,b,c,d)
  assert.equal(at(c.id,1)?.prompt?.previous?.id,b.id)
  assert.equal(at(d.id,1)?.prompt?.previous?.id,b.id)
  assert.equal(at(b.id,1,d.id)?.prompt?.next?.id,d.id)
  assert.equal(at(b.id,1)?.answer?.count,2)
  assert.equal(at(b.id,1)?.prompt?.position,1)
  assert.equal(at(d.id,1)?.prompt?.position,2)
  assert.equal(at(d.id,1)?.answer?.previous?.id,c.id)
  assert.equal(at(a.id,1)?.prompt?.next?.id,c.id)
})

test('A edição sem histórico na página anterior volta ao turno correto, sem copiar mensagens omitidas',()=>{
  const a=messages(23)
  const b=revisionBranch(a,6,'Edit','prompt',0)
  b.turns.push(a.turns[6])
  const c=editAnswer(a,19,'Nova',false)
  const at=index(a,b,c)
  assert.deepEqual(at(b.id,0)?.prompt?.previous,{id:a.id,index:6,side:'prompt'})
  assert.deepEqual(at(c.id,6)?.prompt?.next,{id:b.id,index:0,side:'prompt'})
  assert.equal(at(a.id,0),undefined)
  assert.equal(at(b.id,6),undefined)
})

test('Versões antigas localizadas e remoção da conversa original não oferecem destinos ausentes',()=>{
  const a=messages()
  const old=['Edited question','Pregunta editada','Pergunta editada'].map(kind=>{
    const version=fork(a,1,kind)
    delete version.branch!.change
    delete version.branch!.manual
    return version
  })
  assert.ok(old.every(chat=>versionLink(chat)?.side==='prompt'))
  const orphan=index(old[0])
  assert.equal(orphan(old[0].id,1),undefined)
  const siblings=index(...old)
  for(const v of old){
    const group=siblings(v.id,1)?.prompt
    assert.equal(group?.count,3)
    assert.notEqual(group?.previous?.id,a.id)
    assert.notEqual(group?.next?.id,a.id)
  }
  old[1].branch!.parent=old[1].id
  assert.equal(versionLink(old[1]),null)
})

test('Gestos ignoram deslocamento vertical, toque curto e seleção prolongada. A borda abre o menu móvel',()=>{
  const start={x:110,y:150,time:200,id:7,index:15,area:'answer' as const,chat:'a'}
  assert.equal(swipeAction(start,140,150,310,true),undefined)
  assert.equal(swipeAction(start,201,210,410,true),undefined)
  assert.equal(swipeAction(start,201,150,1500,true),undefined)
  assert.deepEqual(swipeAction(start,30,160,440,true),{zone:'answer',direction:'left',index:15})
  assert.equal(swipeAction({...start,area:'prompt'},199,160,440,true)?.zone,'prompt')
  assert.equal(swipeAction({...start,x:33},123,160,440,true)?.zone,'menu')
  assert.equal(swipeAction({...start,x:33},123,160,440,false)?.zone,'answer')
  assert.equal(swipeAction({...start,area:'drawer'},14,160,440,true)?.zone,'drawer')
  assert.equal(swipeAction({...start,area:'intro'},14,160,440,true)?.zone,'search')
  assert.equal(swipeAction({...start,area:'log'},14,160,440,true),undefined)
})
