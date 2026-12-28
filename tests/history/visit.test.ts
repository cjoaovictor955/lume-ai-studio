import {test} from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory,IDBObjectStore} from 'fake-indexeddb'
import {openWorkspace,empty,WorkspaceConflict,type Snapshot} from '../../src/history/workspace.ts'
import {revisionBranch} from '../../src/history/versions.ts'
import {conversation,newAnswer} from '../../src/chat/chat.ts'
import {getModel,withModel} from '../../shared/models.ts'
import {logic} from '../../src/platform/logic.ts'

function fresh():Snapshot{
  const chat=conversation(withModel(getModel()))
  chat.turns=Array.from({length:100},(_,i)=>({
    prompt:{role:'user',text:'Pergunta '+i},answer:newAnswer(chat.settings.model)
  }))
  return {...empty(chat),text:'rascunho',files:[{name:'nota.txt',mime:'text/plain',data:'ok'}]}
}
const open=()=>openWorkspace(()=>assert.fail('Banco bloqueado'))
function setup(){
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
}

test('Alternar reaproveita três históricos imutáveis, mas sempre relê anexos, rascunho e edições',async t=>{
  setup()
  const db=await open()
  const rows=Array.from({length:4},fresh)
  for(const row of rows)await db.save(row)
  // Keep the raw IDB requests alive to make weak-cache hits deterministic.
  const bodies:IDBRequest[]=[]
  let drafts=0
  const get=IDBObjectStore.prototype.get
  t.mock.method(IDBObjectStore.prototype,'get',function(this:IDBObjectStore,key:IDBValidKey){
    const result=get.call(this,key)
    if(this.name==='chats')bodies.push(result)
    if(this.name==='drafts')drafts++
    return result
  })
  const [a,b,c,d]=rows.map(row=>row.chat.id)
  const first=(await db.visit(a))!
  await db.visit(b)
  await db.visit(c)
  const count=drafts
  const latest=(await db.visit(a))!
  assert.deepEqual(latest,first)
  assert.equal(latest.chat.turns,first.chat.turns)
  assert.notEqual(latest.chat,first.chat)
  assert.notEqual(latest.chat.settings,first.chat.settings)
  assert.notEqual(latest.files,first.files)
  assert.ok(drafts>count)
  assert.equal(bodies.length,3)
  await db.visit(d)
  await db.visit(b)
  assert.equal(bodies.length,5)
  assert.notEqual((await db.read(b))!.chat.turns,(await db.visit(b))!.chat.turns)
})

test('Troca confere a revisão de outra aba, sincronização e exclusão antes de exibir',async()=>{
  setup()
  const db=await open(),other=await open()
  const initial=fresh(),id=initial.chat.id
  await other.save(initial)
  const old=(await db.visit(id))!
  const next={...initial,chat:{...initial.chat,name:'Nova versão'},text:'outra aba'}
  await other.save(next,initial)
  await assert.rejects(db.save({...old,text:'exemplo'},old),WorkspaceConflict)
  assert.deepEqual(await db.visit(id),await other.read(id))
  const before=await other.cloudSnapshot()
  await other.applyCloud(before,new Map([[id,{...next.chat,name:'Pelo Drive'}]]),before.base)
  const restored=(await db.visit(id))!
  assert.equal(restored.chat.name,'Pelo Drive')
  assert.equal(restored.text,next.text)
  assert.deepEqual(restored.files,next.files)
  await other.list()
  await other.remove(id)
  assert.equal(await db.visit(id),undefined)
  await assert.rejects(db.save(restored),WorkspaceConflict)
})

test('Ao concluir uma edição, a troca não recupera uma parcial obsoleta da mesma revisão',async()=>{
  setup()
  const writer=await open(),viewer=await open()
  const original=fresh(),id=original.chat.id
  await writer.save(original)
  const revision=revisionBranch(original.chat,0,'Pergunta editada','prompt',0)
  const edit={id:revision.id,text:'Texto em edição',partial:'Trecho em edição'}
  await writer.save({...original,edit},original)
  const pending=(await viewer.visit(id))!
  assert.equal(pending.pending,true)
  assert.equal(pending.partial,edit.partial)
  revision.turns.push({prompt:{role:'user',text:edit.text},answer:newAnswer(revision.settings.model)})
  await writer.save(empty(revision))
  const result=(await viewer.visit(id))!
  assert.equal(result.chat.turns,pending.chat.turns)
  assert.equal(result.pending,false)
  assert.equal(result.partial,undefined)
  assert.equal(result.text,original.text)
})

test('A troca descarta chaves antigas, ausentes e incompatíveis com a revisão salva',()=>{
  const cache=new (logic().VisitCache)()
  const {chat}=fresh(),id=chat.id
  for(const version of [undefined,'','legacy','removed','abc','A'.repeat(36)]){
    cache.remember(id,{id,version},chat)
    assert.equal(cache.candidate(id),undefined)
  }
  const current={id,version:crypto.randomUUID()}
  cache.remember(id,current,chat)
  const found=cache.candidate(id)
  assert.equal(cache.reuse(found,current,id),chat)
  assert.equal(cache.reuse(found,current,undefined),undefined)
  assert.equal(cache.reuse(found,{...current,id:'outro'},id),undefined)
  assert.equal(cache.reuse(found,{id,version:crypto.randomUUID()},id),undefined)
})

test('WebView sem WeakRef abre uma cópia independente a cada troca',async t=>{
  setup()
  const db=await open(),row=fresh()
  await db.save(row)
  const prior=Object.getOwnPropertyDescriptor(globalThis,'WeakRef')!
  t.after(()=>{Object.defineProperty(globalThis,'WeakRef',prior)})
  Object.defineProperty(globalThis,'WeakRef',{configurable:true,value:undefined})
  const a=(await db.visit(row.chat.id))!
  const b=(await db.visit(row.chat.id))!
  assert.deepEqual(a,b)
  assert.notEqual(a.chat.turns,b.chat.turns)
})
