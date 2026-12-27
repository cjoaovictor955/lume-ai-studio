import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {IDBDatabase as MemoryDatabase,IDBFactory} from 'fake-indexeddb'
import {getModel,withModel} from '../../shared/models.ts'
import {conversation,newAnswer} from '../../src/chat/chat.ts'
import {empty,openWorkspace,pointTo,WorkspaceConflict} from '../../src/history/workspace.ts'
import {logic} from '../../src/platform/logic.ts'

const defaults=withModel(getModel())
const account='.example'
const key='lume.draft.reload.1'+account
const open=(suffix=account)=>openWorkspace(()=>assert.fail('Banco bloqueado'),suffix)
function setup(t:TestContext){
  function storage(){
    const data=new Map<string,string>()
    return {
      getItem:(k:string)=>data.get(k)??null,
      setItem:(k:string,v:string)=>data.set(k,v),
      removeItem:(k:string)=>data.delete(k)
    }
  }
  for(const [name,value] of Object.entries({sessionStorage:storage(),localStorage:storage(),indexedDB:new IDBFactory()})){
    const old=Object.getOwnPropertyDescriptor(globalThis,name)
    Object.defineProperty(globalThis,name,{configurable:true,value})
    t.after(()=>{
      if(old)Object.defineProperty(globalThis,name,old)
      else Reflect.deleteProperty(globalThis,name)
    })
  }
  const chat=conversation(defaults)
  pointTo(chat,account)
  return empty(chat)
}

// Interrupt only one real readwrite transaction. Its later requests and the
// revision token roll back together, just as they do on navigation.
function interruptNextWrite(t:TestContext){
  const transaction=MemoryDatabase.prototype.transaction
  t.mock.method(MemoryDatabase.prototype,'transaction',function(this:IDBDatabase,...args:Parameters<typeof transaction>){
    const tx=transaction.apply(this,args)
    if(tx.mode==='readwrite')queueMicrotask(()=>tx.abort())
    return tx
  },{times:1})
}

test('A recarga recupera a última linha após uma gravação intermediária e uma interrompida',async t=>{
  const first=setup(t)
  first.chat.turns.push({prompt:{role:'user',text:'Texto que não pode ir para o cache'},answer:newAnswer(defaults.model)})
  const db=await open()
  await db.save(first)
  const middle={...first,text:'Linha 1'}
  const last={...middle,text:'Linha 1\nLinha 2 🧉'}
  const writing=db.save(middle,first)
  interruptNextWrite(t)
  const interrupted=assert.rejects(db.save(last,middle),/interrompida/)
  db.keepDraft(last)
  const record=JSON.parse(sessionStorage.getItem(key)!)
  assert.deepEqual(Object.keys(record).sort(),['fresh','id','text','turns','versions'])
  assert.equal(record.versions.length,3)
  assert.equal(localStorage.getItem(key),null)
  await Promise.all([writing,interrupted])
  const unrelated=await (await open('.other')).start(defaults)
  assert.equal(unrelated.restoredDraft,undefined)
  assert.ok(sessionStorage.getItem(key))
  const {db:next,state,restoredDraft}=await (await open()).start(defaults)
  assert.equal(state.text,middle.text)
  assert.equal(restoredDraft,last.text)
  assert.equal(sessionStorage.getItem(key),null)
  assert.equal((await next.read(first.chat.id))?.text,middle.text)
  await next.save({...state,text:restoredDraft},state)
  const reread=await (await open()).start(defaults)
  assert.equal(reread.state.text,last.text)
  assert.equal(reread.restoredDraft,undefined)
  assert.deepEqual(reread.state.chat.turns,first.chat.turns)
  assert.ok(!JSON.stringify(await next.cloudSnapshot()).includes('Linha 2'))
})

test('Uma versão mais recente de outra aba prevalece sobre a cópia de recarga',async t=>{
  const state=setup(t)
  state.text='Inicial'
  const db=await open()
  await db.save(state)
  const other=await open()
  const edited=await other.read(state.chat.id)
  assert.ok(edited)
  const last={...state,text:'Aba A'}
  const writing=other.save({...edited,text:'Aba B'},edited)
  const conflict=assert.rejects(db.save(last,state),WorkspaceConflict)
  db.keepDraft(last)
  assert.ok(sessionStorage.getItem(key))
  await Promise.all([conflict,writing])
  const reloaded=await (await open()).start(defaults)
  assert.equal(reloaded.state.text,'Aba B')
  assert.equal(reloaded.restoredDraft,undefined)
  assert.equal(sessionStorage.getItem(key),null)
  db.keepDraft(last)
  assert.equal(sessionStorage.getItem(key),null)
})

test('Uma primeira digitação interrompida pode voltar sem criar conversas no banco',async t=>{
  const first=setup(t)
  const db=await open()
  const draft={...first,text:'Um café'}
  interruptNextWrite(t)
  const interrupted=assert.rejects(db.save(draft,first),/interrompida/)
  for(const state of [
    {...draft,pending:true}, {...draft,edit:{id:'edit',text:'em andamento'}},
    {...draft,chat:{...draft.chat,temporary:true}}
  ]){
    db.keepDraft(state)
    assert.equal(sessionStorage.getItem(key),null)
  }
  db.keepDraft(draft)
  await interrupted
  const restored=await (await open()).start(defaults)
  assert.equal(restored.restoredDraft,draft.text)
  assert.deepEqual(restored.recent,[])
  assert.equal(restored.state.text,'')
  assert.notEqual(restored.state.chat.id,first.chat.id)
})

test('O Rust rejeita cache corrompido, chat apagado, outro ramo, resposta nova e envios interrompidos',async t=>{
  const state=setup(t)
  const id=state.chat.id
  const record={id,versions:['v1','v2'],text:'rascunho',turns:0,fresh:false}
  const resume=logic().resume_draft
  assert.equal(resume(record,id,state,'v1'),record.text)
  assert.equal(resume({...record,text:''},id,{...state,text:'Apagar'},'v2'),'')
  for(const item of [null,{}, {...record,text:1}, {...record,versions:'v1'}, {...record,id:'outro'}, {...record,turns:1}])
    assert.equal(resume(item,id,state,'v1'),undefined)
  for(const item of [undefined,{...state,pending:true},{...state,edit:{}},{...state,chat:{...state.chat,id:'outro'}}])
    assert.equal(resume(record,id,item,'v1'),undefined)
  assert.equal(resume({...record,versions:[null]},id,undefined,null),undefined)
  const db=await open()
  state.text='Durável'
  await db.save(state)
  sessionStorage.setItem(key,'{')
  assert.equal((await db.start(defaults)).state.text,'Durável')
  assert.equal(sessionStorage.getItem(key),null)
  t.mock.method(sessionStorage,'setItem',()=>{throw Error('Sem espaço')})
  const last={...state,text:'Mais recente'}
  const writing=db.save(last,state)
  assert.doesNotThrow(()=>db.keepDraft(last))
  await writing
  assert.equal((await db.start(defaults)).state.text,last.text)
})
