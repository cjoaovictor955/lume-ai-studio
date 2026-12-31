import {test,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {IDBDatabase as MemoryDatabase,IDBFactory,IDBObjectStore as MemoryStore} from 'fake-indexeddb'
import {getModel,withModel} from '../../shared/models.ts'
import {conversation,newAnswer} from '../../src/chat/chat.ts'
import {editAnswer} from '../../src/history/versions.ts'
import {empty,openWorkspace,pointTo,WorkspaceConflict} from '../../src/history/workspace.ts'
import {logic} from '../../src/platform/logic.ts'

const defaults=withModel(getModel())
const account='.example'
const key='lume.draft.reload.2'+account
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

for(const kind of ['excluir','limpar','limpar e sair']){
  test('Um rascunho da primeira gravação não reaparece depois de outra aba '+kind,async t=>{
    const first=setup(t)
    const db=await open()
    const pending={...first,text:'Não restaurar'}
    const writing=db.save(pending,first)
    db.keepDraft(pending)
    await writing
    const other=await open()
    const saved=await other.read(first.chat.id)
    assert.ok(saved)
    if(kind==='excluir')await other.remove(first.chat.id)
    else {
      await other.save({...saved,text:''},saved)
      if(kind==='limpar e sair')await other.discardEmpty(first.chat.id)
    }
    const reload=await (await open()).start(defaults)
    assert.equal(reload.restoredDraft,undefined)
    assert.equal(reload.state.text,'')
    assert.deepEqual(reload.recent,[])
    assert.equal(sessionStorage.getItem(key),null)
    await assert.rejects(db.save(pending),WorkspaceConflict)
  })
}

test('Limpar e redigitar usa a revisão intermediária mesmo com o editor vazio',async t=>{
  const state=setup(t)
  state.text='Texto anterior'
  const db=await open()
  await db.save(state)
  const blank={...state,text:''}
  const clearing=db.save(blank,state)
  const next={...state,text:'Outro texto'}
  interruptNextWrite(t)
  const interrupted=assert.rejects(db.save(next,blank),/interrompida/)
  db.keepDraft(next)
  await Promise.all([clearing,interrupted])
  const restart=await (await open()).start(defaults)
  assert.equal(restart.state.text,'')
  assert.equal(restart.restoredDraft,next.text)
  assert.equal(restart.state.chat.id,state.chat.id)
  await restart.db.save({...restart.state,text:next.text},restart.state)
  assert.equal((await db.read(state.chat.id))?.text,next.text)
})

test('Uma aba com um editor vazio antigo não pode substituir outro editor vazio nem remover sua revisão',async t=>{
  const state=setup(t)
  const db=await open()
  await db.save(state)
  const other=await open()
  const same=await other.read(state.chat.id)
  assert.ok(same)
  const edited={...state,chat:{...state.chat,updated:state.chat.updated+100}}
  await db.save(edited,state)
  await other.discardEmpty(same.chat.id)
  assert.equal((await db.read(state.chat.id))?.chat.updated,edited.chat.updated)
  await assert.rejects(other.save({...same,text:'obsoleta'},same),WorkspaceConflict)
})

test('Recuperar uma remoção interrompida não anexa arquivos ou citações removidos ao texto novo',async t=>{
  const state=setup(t)
  state.text='Antes'
  state.citation='Citação removida'
  state.files=[{name:'mesmo.txt',mime:'text/plain',data:'remover'},{name:'mesmo.txt',mime:'text/plain',data:'manter'}]
  const db=await open()
  await db.save(state)
  const next={...state,text:'Depois',files:[state.files[1]],citation:undefined}
  interruptNextWrite(t)
  const interrupted=assert.rejects(db.save(next,state),/interrompida/)
  db.keepDraft(next)
  const raw=sessionStorage.getItem(key)!
  for(const secret of ['mesmo.txt','remover','manter','Citação removida'])assert.ok(!raw.includes(secret))
  await interrupted
  const restart=await (await open()).start(defaults)
  const recovered={...restart.state,...restart.restoredParts,text:restart.restoredDraft??restart.state.text}
  assert.equal(recovered.text,next.text)
  assert.deepEqual(recovered.files,next.files)
  assert.equal(recovered.citation,undefined)
  await restart.db.save(recovered,restart.state)
  const read=await (await open()).read(state.chat.id)
  assert.equal(read?.citation,undefined)
  assert.deepEqual(read?.files,next.files)
})

test('Substituir por um arquivo homônimo ou outra citação não restaura o conteúdo anterior',async t=>{
  const state=setup(t)
  state.text='Rascunho'
  state.citation='Anterior'
  state.files=[{name:'igual.txt',mime:'text/plain',data:'anterior'}]
  const db=await open()
  await db.save(state)
  const next={...state,files:[{...state.files[0],data:'mudança'}],citation:'Alterada'}
  interruptNextWrite(t)
  const stopped=assert.rejects(db.save(next,state),/interrompida/)
  db.keepDraft(next)
  await stopped
  const loaded=await (await open()).start(defaults)
  assert.equal(loaded.restoredDraft,state.text)
  assert.deepEqual(loaded.restoredParts,{files:[],citation:undefined,review:true})
})

test('Uma escrita abortada na frente da fila não autoriza o uso de um arquivo substituído',async t=>{
  const first=setup(t)
  first.files=[{name:'nota.txt',mime:'text/plain',data:'antes'}]
  const db=await open()
  await db.save(first)
  const second={...first,files:[{...first.files[0],data:'depois'}]}
  const third={...second,text:'Texto pendente'}
  interruptNextWrite(t)
  const stopped=assert.rejects(db.save(second,first),/interrompida/)
  interruptNextWrite(t)
  const failed=assert.rejects(db.save(third,second),/interrompida/)
  await stopped
  db.keepDraft(third)
  await failed
  const restart=await (await open()).start(defaults)
  assert.equal(restart.restoredDraft,third.text)
  assert.deepEqual(restart.restoredParts,{files:[],citation:undefined,review:true})
})

for(const replace of [false,true])test('Após falhar uma gravação, digitar na fila salva o chat e '+(replace?'substitui':'remove')+' o anexo',async t=>{
  const first=setup(t)
  first.files=[{name:'nota.txt',mime:'text/plain',data:'antigo'}]
  const db=await open()
  await db.save(first)
  const changed={...first,chat:{...first.chat,name:'Título novo'},
    files:replace?[{...first.files[0],data:'novo'}]:[]}
  const typing={...changed,text:'Rascunho'}
  interruptNextWrite(t)
  const stopped=assert.rejects(db.save(changed,first),/interrompida/)
  const saved=db.save(typing,changed)
  await Promise.all([stopped,saved])
  const reopened=await (await open()).read(first.chat.id)
  assert.equal(reopened?.text,typing.text)
  assert.deepEqual(reopened?.files,typing.files)
  assert.equal(reopened?.chat.name,typing.chat.name)
})

for(const abort of [false,true])test('A gravação '+(abort?'interrompida':'confirmada')+' de outro ramo preserva a tentativa original',async t=>{
  const first=setup(t)
  first.chat.turns.push({prompt:{role:'user',text:'Oi'},answer:newAnswer(defaults.model)})
  first.files=[{name:'nota.txt',mime:'text/plain',data:'removido'}]
  const branch=empty(editAnswer(first.chat,0,'Alternativa',false))
  const db=await open()
  await db.save(first)
  await db.save(branch)
  const changed={...first,files:[],chat:{...first.chat,name:'Novo título'}}
  interruptNextWrite(t)
  await assert.rejects(db.save(changed,first),/interrompida/)
  if(abort)interruptNextWrite(t)
  const alternative={...branch,text:'Outra versão'}
  const other=db.save(alternative,branch)
  if(abort)await assert.rejects(other,/interrompida/)
  else await other
  const typing={...changed,text:'Continuando'}
  await db.save(typing,changed)
  const read=await (await open()).read(first.chat.id)
  assert.equal(read?.text,typing.text)
  assert.deepEqual(read?.files,typing.files)
  assert.equal(read?.chat.name,typing.chat.name)
  db.keepDraft(alternative)
  const backup=sessionStorage.getItem(key)
  if(abort){
    assert.ok(backup)
    assert.equal(JSON.parse(backup).id,branch.chat.id)
  }else assert.equal(backup,null)
})

test('Após a falha, recuperar usa as posições confirmadas sem reler a lista de anexos',()=>{
  const state=empty(conversation(defaults))
  const {id}=state.chat
  const writes=new (logic().DraftWrites)(new Map([[id,'salvo']]))
  const file={name:'nota.txt',mime:'text/plain',data:'conteúdo'}
  const other={...file}
  let reads=0
  const files=new Proxy([file,other,file],{
    get(list,key,receiver){reads++;return Reflect.get(list,key,receiver)}
  })
  const original={...state,files,citation:'Trecho'}
  const changed={...original,files:[other,file,{...file}],text:'Novo'}
  try{
    const write=writes.begin(id,'falha',changed,original)
    writes.interrupt(write)
    writes.finish(write)
    assert.equal(writes.reload_record(original).parts,undefined)
    reads=0
    const plan=(files:typeof changed.files)=>writes.reload_record({...changed,files}).parts[0]
    assert.deepEqual(plan(changed.files),{count:3,keep:[0,1],quote:true,review:true})
    const retry=writes.begin(id,'nova',changed,undefined)
    writes.interrupt(retry)
    writes.finish(retry)
    assert.deepEqual(plan([file,file]),{count:3,keep:[0,2],quote:true,review:false})
    assert.equal(reads,0)
  }finally{writes.free()}
})

for(const middle of [false,true])test('Nova falha após salvar sem delta conserva só os anexos confirmados'+(middle?' na fila':''),async t=>{
  const initial=setup(t)
  initial.text='Antes'
  initial.citation='Referência preservada'
  initial.files=['um','dois'].map(data=>({name:'nota.txt',mime:'text/plain',data}))
  const db=await open()
  await db.save(initial)
  const failed={...initial,files:[],citation:undefined}
  interruptNextWrite(t)
  await assert.rejects(db.save(failed,initial),/interrompida/)
  // The editor retries a full save after a failure. A second interruption
  // must compare against the real committed version, even without a delta.
  const next={...initial,files:initial.files.slice(1),text:'Tentativa'}
  const writing=middle?db.save(next):undefined
  const final={...next,text:'Depois'}
  interruptNextWrite(t)
  const aborted=assert.rejects(db.save(final),/interrompida/)
  db.keepDraft(final)
  await Promise.all([writing,aborted])
  const restart=await (await open()).start(defaults)
  assert.equal(restart.restoredDraft,final.text)
  const recovered={...restart.state,...restart.restoredParts,text:restart.restoredDraft}
  await restart.db.save(recovered,restart.state)
  const read=await (await open()).read(initial.chat.id)
  assert.deepEqual(read?.files,final.files)
  assert.equal(read?.citation,final.citation)
  assert.equal(read?.text,final.text)
})

test('Uma falha já informada permite recuperar o texto ao sair, sem substituir outra revisão',async t=>{
  const state=setup(t)
  state.text='Confirmado'
  const db=await open()
  await db.save(state)
  const next={...state,text:'Última tentativa'}
  interruptNextWrite(t)
  await assert.rejects(db.save(next,state),/interrompida/)
  db.keepDraft(next)
  assert.equal((await (await open()).start(defaults)).restoredDraft,next.text)
  db.keepDraft(next)
  const other=await open()
  await other.read(state.chat.id)
  await other.save({...state,text:'Corrigido'})
  const opened=await (await open()).start(defaults)
  assert.equal(opened.restoredDraft,undefined)
  assert.equal(opened.state.text,'Corrigido')
})

test('A fila de digitação normal não regrava o histórico e os arquivos a cada tecla',async t=>{
  const initial=setup(t)
  initial.chat.turns.push({prompt:{role:'user',text:'Oi'},answer:newAnswer(defaults.model)})
  initial.files=[{name:'nota.txt',mime:'text/plain',data:'mantido'}]
  const db=await open()
  await db.save(initial)
  const put=MemoryStore.prototype.put
  let largeWrites=0
  t.mock.method(MemoryStore.prototype,'put',function(this:IDBObjectStore,...args:Parameters<typeof put>){
    if(this.name==='chats'||(Array.isArray(args[1]) && args[1][1]==='files'))largeWrites++
    return put.apply(this,args)
  })
  let previous=initial
  const saves=Array.from('Teste de digitação',letter=>{
    const current={...previous,text:previous.text+letter}
    const writing=db.save(current,previous)
    previous=current
    return writing
  })
  await Promise.all(saves)
  const saved=await (await open()).read(initial.chat.id)
  assert.equal(saved?.text,'Teste de digitação')
  assert.deepEqual(saved?.files,initial.files)
  assert.deepEqual(saved?.chat.turns,initial.chat.turns)
  assert.equal(largeWrites,0)
})

test('Migração da cópia de aba antiga exige uma revisão existente e sem anexos',async t=>{
  const first=setup(t)
  const db=await open()
  const legacy='lume.draft.reload.1'+account
  const record={id:first.chat.id,text:'Recuperado',versions:[null] as (string|null)[],turns:0,fresh:true}
  sessionStorage.setItem(legacy,JSON.stringify(record))
  assert.equal((await db.start(defaults)).restoredDraft,undefined)
  assert.equal(sessionStorage.getItem(legacy),null)
  first.text='Salvo'
  await db.save(first)
  const [row]=(await db.cloudSnapshot()).recent
  assert.ok(row.version)
  record.versions.push(row.version)
  sessionStorage.setItem(legacy,JSON.stringify(record))
  assert.equal((await db.start(defaults)).restoredDraft,record.text)
  assert.equal(sessionStorage.getItem(legacy),null)
  await db.save({...first,files:[{name:'nota.txt',mime:'text/plain',data:'conteúdo'}]},first)
  const [updated]=(await db.cloudSnapshot()).recent
  assert.ok(updated.version)
  record.versions.push(updated.version)
  sessionStorage.setItem(legacy,JSON.stringify(record))
  assert.equal((await db.start(defaults)).restoredDraft,undefined)
})

test('Índices inválidos de recuperação não incluem outros arquivos',()=>{
  const files=[{name:'privado.txt',mime:'text/plain',data:'privado'}]
  const state={...empty(conversation(defaults)),files}
  for(const keep of [[1],[-1],[0.1],[0,0],['0'],true,null,{}]){
    const record={versions:['older','latest'],parts:[{count:1,keep}]}
    assert.deepEqual(logic().resume_parts(record,state,'older'),{files:[],citation:undefined,review:true})
    assert.equal(logic().resume_parts(record,state,'latest'),undefined)
  }
})
