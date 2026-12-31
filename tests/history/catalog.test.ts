import {test} from 'node:test'
import {logic} from '../../src/platform/logic.ts'
import {copyEntry,projectTurns,readCatalog,smallChat} from '../../src/history/catalog.ts'
import assert from 'node:assert/strict'
import {IDBFactory,IDBObjectStore,IDBKeyRange} from 'fake-indexeddb'
import {getModel,withModel} from '../../shared/models.ts'
import {conversation,newAnswer} from '../../src/chat/chat.ts'
import {empty,openWorkspace,WorkspaceConflict} from '../../src/history/workspace.ts'
import {fork} from '../../src/history/versions.ts'
import {compress,historyDelta,mergeHistory} from '../../src/account/syncHistory.ts'

test('Catálogo Rust limita o cache sem excluir entradas e não lê corpos privados',()=>{
  const rows=Array.from({length:4097},(_,i)=>({id:String(i),version:'v1',updated:i}))
  const engine=logic()
  const reader=new engine.CatalogReader(rows,rows.map(r=>r.id),new Map(),copyEntry,projectTurns)
  for(let n=reader.request();n!==-1;n=reader.request()){
    reader.receive(n,{...rows[n],turns:[],get settings(){throw Error('leitura de credenciais')}})
  }
  const {entries,next,versions}=reader.finish()
  assert.equal(next.size,4096)
  assert.equal(entries.length,4097)
  assert.equal(versions.size,4097)
  const huge=new engine.CatalogReader([rows[0]],['0'],new Map(),copyEntry,projectTurns)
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

test('Projeção em lote conta arquivos e UTF-16 de ambos os lados sem compartilhar objetos',()=>{
  const row={id:'a',version:'1',updated:1}
  const reader=new (logic().CatalogReader)([row],['a'],new Map(),copyEntry,projectTurns)
  const first={
    prompt:{text:'🧩',files:[{name:'gráfico'},{name:'b'}]},
    answer:{text:'fim',files:[{name:'🧩',get data(){throw Error('corpo do arquivo')}}]},
    favoritePrompt:true,favoriteAnswer:false
  }
  const second={prompt:{text:'c'},answer:{text:'d'}}
  reader.receive(reader.request(),{...row,turns:[first,second]})
  const {entries,next}=reader.finish()
  const cached=next.get('a')
  assert.equal(cached.size,256+2*160+3*40+'🧩gráficobfim🧩cd'.length)
  assert.deepEqual(entries[0].turns[0],{
    prompt:{text:'🧩',files:[{name:'gráfico'},{name:'b'}]},
    answer:{text:'fim',files:[{name:'🧩'}]},
    favoritePrompt:true,favoriteAnswer:false
  })
  first.prompt.files[0].name='alterado na origem'
  entries[0].turns[0].answer.files[0].name='alterado na lista'
  assert.equal(cached.entry.turns[0].prompt.files[0].name,'gráfico')
  assert.equal(cached.entry.turns[0].answer.files[0].name,'🧩')
})

test('Falhas de projeção e cópia preservam a exceção e liberam o leitor sem publicar resultados parciais',()=>{
  const {CatalogReader}=logic()
  const row={id:'a',version:'1',updated:1}
  const chat={...row,turns:[]}
  const error=new Error('falha no callback')
  const fail=()=>{throw error}
  const original=(reason:unknown)=>reason===error
  const projection=new CatalogReader([row],['a'],new Map(),copyEntry,fail)
  assert.throws(()=>projection.receive(projection.request(),chat),original)
  assert.throws(()=>projection.request(),original)
  assert.doesNotThrow(()=>projection.free())
  const ok=new CatalogReader([row],['a'],new Map(),copyEntry,projectTurns)
  ok.receive(ok.request(),chat)
  const {entries,next}=ok.finish()
  const copy=new CatalogReader([row],['a'],next,fail,projectTurns)
  assert.throws(()=>copy.request(),original)
  assert.throws(()=>copy.receive(0,chat),original)
  assert.throws(()=>copy.finish(),original)
  const retry=new CatalogReader([row],['a'],next,copyEntry,projectTurns)
  assert.equal(retry.request(),-1)
  assert.deepEqual(retry.finish().entries,entries)
})

test('Revisões e rótulos seguem cada chave mesmo quando o índice está fora de ordem',()=>{
  const rows=[{id:'b',version:'2',updated:1,label:'B'},{id:'a',version:'1',updated:2,label:'A'}]
  const keys=['a','b']
  const reader=new (logic().CatalogReader)(rows,keys,new Map(),copyEntry,projectTurns)
  const first=reader.request(),second=reader.request()
  for(const i of [second,first])reader.receive(i,{id:keys[i],turns:[]})
  const {entries,versions,next}=reader.finish()
  assert.equal(entries[0].draftTitle,'A')
  assert.equal(entries[1].draftTitle,'B')
  assert.deepEqual(versions,new Map([['a','1'],['b','2']]))
  const again=new (logic().CatalogReader)(rows,keys,next,copyEntry,projectTurns)
  assert.equal(again.request(),-1)
  assert.deepEqual(again.finish().entries,entries)
})

async function setup(){
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  Object.defineProperty(globalThis,'IDBKeyRange',{value:IDBKeyRange,configurable:true})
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

test('A primeira lista lê páginas limitadas sem repetir conversas nem reter anexos',async t=>{
  const {a,chat}=await setup()
  const ids=[chat.id]
  for(let i=0;i<10;i++){
    const item=conversation(chat.settings)
    item.turns=chat.turns
    ids.push(item.id)
    await a.save(empty(item))
  }
  const pages=t.mock.method(IDBObjectStore.prototype,'getAll')
  const singles=t.mock.method(IDBObjectStore.prototype,'get')
  const list=await a.list()
  assert.deepEqual(list.map(c=>c.id).sort(),ids.sort())
  assert.doesNotMatch(JSON.stringify(list),/privado/)
  const chatPages=()=>pages.mock.calls.filter(call=>call.this instanceof IDBObjectStore && call.this.name==='chats')
  const reads=chatPages()
  assert.deepEqual(reads.map(call=>call.result!.result.length),[8,3])
  assert.deepEqual(reads.map(call=>call.arguments[1]),[8,3])
  assert.equal(singles.mock.calls.length,0)
  assert.deepEqual(await a.list(),list)
  assert.equal(chatPages().length,2)
  assert.equal(singles.mock.calls.length,0)
})

test('Campos grandes e conversas antigas não entram em lotes de leitura',async t=>{
  const {a,b,chat}=await setup()
  const large='x'.repeat(1024*1024)
  const item=chat.turns[0]
  assert.equal(smallChat({...chat,settings:{...chat.settings,system:large}}),false)
  assert.equal(smallChat({...chat,turns:[{...item,answer:{...item.answer,activities:[large]}}]}),false)
  const ids=[]
  for(const id of ['a','b','c','d','e','f','g','h']){
    const value=structuredClone(chat)
    value.id=id
    if(id==='c')value.turns[0].prompt.files![0].data=large
    await a.save(empty(value))
    ids.push(id)
  }
  const db=await openTestDatabase()
  const tx=db.transaction('recent','readwrite')
  tx.objectStore('recent').put({id:'f',label:'Antiga',updated:123})
  await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
  db.close()
  const singles=t.mock.method(IDBObjectStore.prototype,'get')
  const list=await b.list()
  assert.deepEqual(list.map(c=>c.id).sort(),[chat.id,...ids].sort())
  const reads=singles.mock.calls.map(call=>call.arguments[0])
  assert.ok(reads.includes('c'))
  assert.ok(reads.includes('f'))
  assert.equal(JSON.stringify(list).includes(large),false)
  assert.equal((await b.read('c'))!.chat.turns[0].prompt.files![0].data.length,large.length)
})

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

function openTestDatabase(){
  return new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('lume-local.test')
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
  })
}

test('Uma conversa malformada rejeita a lista e a próxima leitura recupera todas as conversas',async()=>{
  const {a,chat}=await setup()
  const other=conversation(chat.settings)
  await a.save({...empty(other),text:'rascunho'})
  const db=await openTestDatabase()
  try {
    for(const broken of [true,false]){
      const tx=db.transaction('chats','readwrite')
      tx.objectStore('chats').put(broken?{...chat,turns:[{prompt:{text:'oi'},answer:null}]}:chat)
      await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
      if(broken)await assert.rejects(a.list(),TypeError)
    }
    const list=await a.list()
    assert.deepEqual(list.map(item=>item.id).sort(),[chat.id,other.id].sort())
    assert.equal(list.find(item=>item.id===chat.id)!.turns[0].answer.text,'Resposta inicial')
    assert.equal((await a.read(other.id))!.text,'rascunho')
  }finally{db.close()}
})

test('Objetos persistidos em texto ou nome de arquivo não atravessam a projeção da lista',async()=>{
  const {a,chat}=await setup()
  const db=await openTestDatabase()
  try{
    const extra={data:'corpo privado'}
    for(const prompt of [{text:extra},{text:'teste',files:[{name:extra}]}]){
      const tx=db.transaction('chats','readwrite')
      tx.objectStore('chats').put({...chat,turns:[{prompt,answer:chat.turns[0].answer}]})
      await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
      await assert.rejects(a.list(),TypeError)
    }
  }finally{db.close()}
})

test('Acertos completos reaplicam metadados atuais sem reter rótulos no cache',async t=>{
  const {a,chat}=await setup()
  const draft=conversation(chat.settings)
  const named=conversation(chat.settings)
  named.name='Título manual'
  named.turns=chat.turns
  await a.save({...empty(draft),text:'Rascunho local'})
  await a.save(empty(named))
  await a.list()
  const {recent}=await a.cloudSnapshot()
  const db=await openTestDatabase()
  const read=t.mock.method(IDBObjectStore.prototype,'get')
  for(const label of ['Rótulo atualizado','']){
    const tx=db.transaction('recent','readwrite')
    for(const row of recent)tx.objectStore('recent').put({...row,label,updated:42})
    await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
    const list=await a.list()
    assert.equal(list.find(c=>c.id===draft.id)!.draftTitle,label)
    assert.equal(list.find(c=>c.id===chat.id)!.autoTitle,label||chat.autoTitle)
    const manual=list.find(c=>c.id===named.id)!
    assert.equal(manual.name,named.name)
    assert.equal(manual.autoTitle,undefined)
    assert.ok(list.every(c=>c.updated===42))
    manual.name='Alterado na tela'
  }
  assert.equal(read.mock.calls.length,0)
  db.close()
})

test('Uma consulta ao catálogo nunca omite chats sem linha recente ou sem revisão',async()=>{
  const {a,chat}=await setup()
  await a.list()
  const db=await openTestDatabase()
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

test('Revisões inválidas e marcadores de recuperação persistidos não autorizam reutilizar o corpo',async()=>{
  const {a,chat}=await setup()
  const db=await openTestDatabase()
  try{
    for(const version of [7,true,'legacy','removed']){
      for(const name of ['Antes','Depois']){
        const tx=db.transaction(['recent','chats'],'readwrite')
        tx.objectStore('chats').put({...chat,name})
        tx.objectStore('recent').put({id:chat.id,label:name,updated:chat.updated,version})
        await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
        assert.equal((await a.list())[0].name,name,String(version))
      }
    }
  }finally{db.close()}
})

test('O acerto completo verifica a identidade do corpo e rejeita revisões de recuperação',async()=>{
  const {a,chat}=await setup()
  const [original]=await a.list()
  const db=await openTestDatabase()
  try{
    for(const [id,version] of [['outra','v1'],[chat.id,'legacy'],[chat.id,'removed']]){
      const write=db.transaction('recent','readwrite')
      write.objectStore('recent').put({id:chat.id,version,updated:chat.updated,label:'Atual'})
      await new Promise<void>((resolve,reject)=>{write.oncomplete=()=>resolve();write.onabort=()=>reject(write.error)})
      const entry={...original,id,name:'Incorreto'}
      const previous=new Map([[chat.id,{version,entry,size:256}]])
      const tx=db.transaction(['chats','recent'])
      const finish=readCatalog(tx,previous)
      await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
      const result=finish()
      assert.equal(result.entries[0].id,chat.id)
      assert.equal(result.entries[0].name,original.name)
      assert.notEqual(result.next,previous)
    }
  }finally{db.close()}
})

test('Chaves e índice com o mesmo tamanho podem divergir mesmo com cache cheio',async()=>{
  const {a,chat}=await setup()
  await a.list()
  const db=await openTestDatabase()
  const tx=db.transaction(['recent','chats'],'readwrite')
  const chats=tx.objectStore('chats')
  chats.delete(chat.id)
  chats.put({...chat,id:'sem-índice',name:'Outra conversa'})
  await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
  db.close()
  const list=await a.list()
  assert.deepEqual(list.map(c=>[c.id,c.name]),[['sem-índice','Outra conversa']])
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
