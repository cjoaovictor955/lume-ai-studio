import {test} from 'node:test'
import {logic} from '../../src/platform/logic.ts'
import assert from 'node:assert/strict'
import {IDBFactory,IDBObjectStore} from 'fake-indexeddb'
import {getModel,withModel} from '../../shared/models.ts'
import {conversation,newAnswer} from '../../src/chat/chat.ts'
import {empty,openWorkspace,WorkspaceConflict} from '../../src/history/workspace.ts'
import {fork} from '../../src/history/versions.ts'
import {compress,historyDelta,mergeHistory} from '../../src/account/syncHistory.ts'

test('Catálogo Rust limita o cache sem excluir entradas e não lê corpos privados',()=>{
  const rows=Array.from({length:4097},(_,i)=>({id:String(i),version:'v1',updated:i}))
  const engine=logic()
  const reader=new engine.CatalogReader(rows,rows.map(r=>r.id),new Map())
  for(let n=reader.request();n!==-1;n=reader.request()){
    reader.receive(n,{...rows[n],turns:[],get settings(){throw Error('leitura de credenciais')}})
  }
  const {entries,next,versions}=reader.finish()
  assert.equal(next.size,4096)
  assert.equal(entries.length,4097)
  assert.equal(versions.size,4097)
  const huge=new engine.CatalogReader([rows[0]],['0'],new Map())
  const text='🧩'.repeat(2*1024*1024)
  huge.receive(huge.request(),{...rows[0],turns:[{
    prompt:{text,files:[{name:'a',get data(){throw Error('leitura de anexo')}}]},
    answer:{text:'',get summary(){throw Error('leitura de raciocínio')}}
  }]})
  const result=huge.finish()
  assert.equal(result.next.size,0)
  assert.equal(result.entries[0].turns[0].prompt.text,text)
  assert.deepEqual(result.entries[0].turns[0].prompt.files,[{name:'a'}])
})

async function setup(){
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  const open=()=>openWorkspace(()=>assert.fail('blocked'),'.test')
  const chat=conversation({...withModel(getModel()),system:'Instrução interna'})
  chat.turns.push({
    prompt:{role:'user',text:'Projeto de teste',files:[{name:'tese.pdf',mime:'application/pdf',data:'privado'}]},
    answer:{...newAnswer(chat.settings.model),text:'Resposta inicial',summary:'raciocínio privado'}
  })
  const a=await open(),b=await open()
  await a.save(empty(chat))
  return {a,b,chat}
}

test('Biblioteca relê somente revisões alteradas e isola rótulos, arquivos e edições de outra aba',async t=>{
  const {a,b,chat}=await setup()
  const child=fork(chat,0,'Ramo',1,true)
  await b.save(empty(child))
  const initial=await a.list()
  const reference=structuredClone(initial)
  assert.doesNotMatch(JSON.stringify(initial),/intern[ao]|privado/)
  initial[0].turns[0].prompt.files![0].name='alterado'
  initial[0].turns[0].answer.text='alterado'
  initial.find(c=>c.branch)!.branch!.parent='alterado'
  const read=t.mock.method(IDBObjectStore.prototype,'get')
  const again=await a.list()
  assert.deepEqual(again,reference)
  assert.equal(read.mock.calls.length,0)
  const other=(await b.read(chat.id))!
  other.chat.turns[0].answer.text='Nova revisão'
  await b.save({...other,text:'Texto não enviado'})
  await assert.rejects(a.organize({...again.find(c=>c.id===chat.id)!,name:'invasão'}),WorkspaceConflict)
  const before=read.mock.calls.length
  const updated=await a.list()
  assert.equal(read.mock.calls.length-before,1)
  assert.equal(updated.find(c=>c.id===chat.id)!.turns[0].answer.text,'Nova revisão')
  assert.equal(updated.find(c=>c.id===child.id)!.turns[0].answer.text,'Resposta inicial')
  await assert.rejects(a.save(empty(chat)),WorkspaceConflict)
  assert.equal((await b.read(chat.id))!.text,'Texto não enviado')
  await b.remove(child.id)
  assert.deepEqual((await a.list()).map(c=>c.id),[chat.id])
})

test('Uma consulta ao catálogo nunca omite chats sem linha recente ou sem revisão',async()=>{
  const {a,chat}=await setup()
  await a.list()
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('lume-local.test')
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
  })
  for(const legacy of [true,false]){
    const tx=db.transaction(['recent','chats'],'readwrite')
    const rows=tx.objectStore('recent')
    chat.name=legacy?'Antigo':'Sem índice'
    tx.objectStore('chats').put(chat)
    if(legacy)rows.put({id:chat.id,label:chat.name,updated:chat.updated})
    else rows.delete(chat.id)
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
    const list=await a.list()
    assert.equal(list.length,1)
    assert.equal(list[0].name,chat.name)
    const delta=await historyDelta(a,{suffix:a.suffix,file:{id:'file',version:'1'},data:await compress([])})
    assert.equal(delta.legacy.get(chat.id)?.name,chat.name)
    assert.equal(delta.legacy.get(chat.id)?.turns[0].answer.text,'Resposta inicial')
  }
  db.close()
})

test('O worker não devolve corpos inalterados. Outra aba invalida a leitura para exportação',async()=>{
  const {a,b,chat}=await setup()
  const snapshot=await a.cloudSnapshot()
  const plan=await mergeHistory(snapshot.chats,[],{},new Set())
  await a.applyCloud(snapshot,new Map(),plan.next,'doc')
  const file={id:'doc',version:'3'}
  const data=await compress(plan.chats)
  const idle=await historyDelta(a,{suffix:a.suffix,file,data})
  assert.equal(idle.packed,undefined)
  assert.equal(idle.plan.changes.size,0)
  assert.equal(idle.legacy.size,0)
  assert.doesNotMatch(JSON.stringify(idle),/Resposta inicial|tese.pdf|privado|Instrução interna/)
  const version=idle.local.recent[0].version
  assert.equal((await a.syncedChat(chat.id,version)).turns[0].answer.text,'Resposta inicial')
  // A Drive JSON round-trip drops optional properties whose value is undefined.
  const remote=JSON.parse(JSON.stringify(plan.chats)) as typeof plan.chats
  remote[0].turns[0].answer.text='Mudança remota'
  const changed=await historyDelta(a,{suffix:a.suffix,file,data:await compress(remote)})
  assert.deepEqual(changed.plan.changes.get(chat.id),remote[0])
  const next=(await b.read(chat.id))!
  await b.save({...next,text:'Rascunho novo'})
  await assert.rejects(a.syncedChat(chat.id,version),WorkspaceConflict)
  await assert.rejects(a.applyCloud(changed.local,changed.plan.changes,changed.plan.next,'doc'))
  const preserved=(await b.read(chat.id))!
  assert.equal(preserved.text,'Rascunho novo')
  assert.equal(preserved.chat.turns[0].answer.text,'Resposta inicial')
})

test('Um índice local sem o corpo do chat não autoriza apagar a cópia do Drive',async()=>{
  const {a,chat}=await setup()
  const local=await a.cloudSnapshot()
  const plan=await mergeHistory(local.chats,[],{},new Set())
  await a.applyCloud(local,new Map(),plan.next,'doc')
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const open=indexedDB.open('lume-local.test')
    open.onsuccess=()=>resolve(open.result)
    open.onerror=()=>reject(open.error)
  })
  const tx=db.transaction('chats','readwrite')
  tx.objectStore('chats').delete(chat.id)
  await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
  db.close()
  const data=await compress(plan.chats)
  await assert.rejects(historyDelta(a,{suffix:a.suffix,file:{id:'doc',version:'2'},data}),/incompleto/)
  assert.equal((await a.cloudSnapshot()).recent[0].id,chat.id)
})
