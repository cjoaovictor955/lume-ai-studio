import {quoteText,splitCitation} from '../../src/chat/drafts.ts'
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb'
import { empty, openHistoryReader, openWorkspace, pointTo, showsDraft, summarize, WorkspaceConflict } from '../../src/history/workspace.ts'
import {recentState,updateRecent} from '../../src/history/sidebar.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { conversation, newAnswer, opening, stableTopic, title, readDefaults } from '../../src/chat/chat.ts'
import { prepare, previewContext } from '../../src/chat/context.ts'
import { automaticVersion, fork, revisionBranch, versionGroups } from '../../src/history/versions.ts'
import { getModel, withModel } from '../../shared/models.ts'

test('O favorito do catálogo restaura os limites informados pela conta', t => {
  const model = '@gemini:demo-resume'
  const stored = JSON.stringify({ ...withModel(getModel(model)), maxTokens:16000,
    limits:{ context:99000, maxOutput:32000 } })
  const previous = Object.getOwnPropertyDescriptor(globalThis,'localStorage')
  Object.defineProperty(globalThis,'localStorage',{ configurable:true, value:{getItem:()=>stored} })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis,'localStorage',previous)
    else Reflect.deleteProperty(globalThis,'localStorage')
  })
  const defaults = readDefaults()
  assert.equal(defaults.model,model)
  assert.equal(defaults.maxTokens,16000)
  assert.equal(getModel(model).context,99000)
})

test('Um limite após recusa também restringe o conteúdo obrigatório', () => {
  const s = { ...withModel(getModel()), rolling:true }
  const c = conversation(s)
  c.turns.push({prompt:{role:'user', text:'a'.repeat(20000)},answer:newAnswer(s.model), pinned:true})
  const prompt = { role:'user' as const,text:'Continuar' }
  for (const plan of [previewContext,prepare]) {
    assert.equal(plan(c.turns,s,prompt,3500).tooLarge,true)
    assert.equal(plan(c.turns,s,prompt,10000).tooLarge,false)
  }
})

function setup() {
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
}
const open = () => openWorkspace(() => assert.fail('Banco bloqueado'))
const fresh = () => empty(conversation(withModel(getModel())))

test('O lápis distingue a mensagem do conteúdo guardado só para recuperação',async()=>{
  setup()
  let db=await open()
  const initial=fresh()
  initial.chat.turns.push({prompt:{role:'user',text:'Olá'},answer:newAnswer(initial.chat.settings.model)})
  const {id}=initial.chat
  const files:typeof initial.files=[{name:'nota.txt',mime:'text/plain',data:'anexo'}]
  let history=recentState([])
  for(const [change,visible] of [
    [{text:' \r\n\t\u00a0\u200b\u200d'},false],
    [{citation:' \t'},false],
    [{partial:'Resposta interrompida'},false],
    [{text:' ',pending:true,partial:'Trecho salvo'},false],
    [{text:'  Olá!  ',pending:true},true],
    [{citation:'Trecho citado'},true],
    [{partial:'Sem mensagem'},false],
    [{files},true]
  ] as const){
    const state={...initial,...change}
    const row=summarize(state)!
    assert.equal(row.draft,true)
    history=updateRecent(history,id,row)
    assert.equal(showsDraft(history.rows[0]),visible,JSON.stringify(change))
    await db.save(state)
    const snapshot=await db.cloudSnapshot()
    const applied=await db.applyCloud(snapshot,new Map([[id,{...initial.chat,name:'Sincronizada'}]]),snapshot.base)
    assert.equal(applied.recent[0].draftVisible,visible)
    db=await open()
    assert.equal(showsDraft((await db.recent())[0]),visible)
    const restored=(await db.read(id))!
    assert.equal(restored.chat.name,'Sincronizada')
    assert.equal(restored.text,state.text)
    assert.equal(restored.citation,state.citation)
    assert.equal(restored.partial,state.partial)
    assert.equal(restored.pending,state.pending)
    assert.deepEqual(restored.files,state.files)
  }
})

test('Índice antigo confere o lápis uma vez sem ler as conversas ou os anexos nem mudar a revisão',async t=>{
  setup()
  const db=await open()
  const configured=fresh()
  configured.chat.settings.system='Instruções privadas'
  const files:typeof configured.files=[{name:'nota.txt',mime:'text/plain',data:'arquivo local'}]
  const legacy=[
    configured,{...fresh(),text:'\n '},{...fresh(),partial:'Parcial'},
    {...fresh(),text:'Texto'}, {...fresh(),citation:'Citação'}, {...fresh(),files}
  ]
  for(const state of legacy)await db.save(state)
  const modern={...fresh(),text:'Novo'}
  await db.save(modern)
  const before=await db.cloudSnapshot()
  await new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open('lume-local',2)
    req.onsuccess=()=>{
      const tx=req.result.transaction('recent','readwrite')
      const index=tx.objectStore('recent')
      for(const {draftVisible,configuredOnly,...row} of before.recent){
        if(row.id!==modern.chat.id)index.put(row)
      }
      index.put({id:'sem-dados',topicVersion:2,label:'Antiga',version:'abc',updated:1,draft:true,pending:true})
      tx.oncomplete=()=>{req.result.close();resolve()}
      tx.onabort=()=>reject(tx.error)
    }
    req.onerror=()=>reject(req.error)
  })
  const reads=t.mock.method(IDBObjectStore.prototype,'get')
  const pages=t.mock.method(IDBObjectStore.prototype,'getAll')
  const rows=await db.recent()
  assert.deepEqual(rows.filter(showsDraft).map(row=>row.id).sort(),
    [...legacy.slice(3),modern].map(state=>state.chat.id).sort())
  const previousReads=reads.mock.calls.length
  assert.deepEqual(await (await open()).recent(),rows)
  assert.equal(reads.mock.calls.length,previousReads)
  const bodies=[...reads.mock.calls,...pages.mock.calls].filter(call=>
    call.this instanceof IDBObjectStore && call.this.name!=='recent')
  assert.deepEqual(bodies.map(call=>call.arguments[0]).sort(),[...legacy.map(state=>state.chat.id),'sem-dados'].sort())
  t.mock.restoreAll()
  const after=await db.cloudSnapshot()
  for(const original of before.recent){
    const row=after.recent.find(row=>row.id===original.id)!
    assert.equal(row.version,original.version)
    assert.equal(row.label,original.label)
    assert.equal(row.draftVisible,original.draftVisible)
  }
  assert.equal((await db.read(configured.chat.id))?.chat.settings.system,configured.chat.settings.system)
  assert.deepEqual((await db.read(legacy[5].chat.id))?.files,files)
})

test('Limpar o nome manual duplicado de uma edição antiga recupera o assunto e preserva o texto',async()=>{
  setup()
  const db=await open()
  const {chat}=fresh()
  chat.turns.push({prompt:{role:'user',text:'Crie um catálogo de livros'},answer:newAnswer(chat.settings.model)})
  const old=revisionBranch(chat,0,'Nova resposta','answer',0)
  old.turns=chat.turns
  old.name=old.autoTitle='Nome anterior'
  await db.save(empty(old))
  const card=await db.card(old.id)
  assert.equal(title(card),'Nome anterior')
  await db.organize({...card,organizedAt:5,name:undefined})
  assert.equal((await db.recent())[0].label,'Catálogo de livros')
  assert.equal(title((await db.list())[0]),'Catálogo de livros')
  const restored=(await db.read(old.id))!.chat
  assert.equal(title(restored),'Catálogo de livros')
  assert.deepEqual(restored.turns,chat.turns)
})

test('Prévia de versão só lê a mensagem sem alterar rascunho, seleção ou revisão de edição',async()=>{
  setup()
  const db=await open()
  const a=fresh(),b=fresh()
  a.text='rascunho A'
  b.text='rascunho B'
  b.chat.turns.push({prompt:{role:'user',text:'Olá! Por favor, crie um robô'},answer:newAnswer(b.chat.settings.model)})
  b.chat=stableTopic(b.chat)
  assert.equal(title(b.chat),'Robô')
  assert.equal(opening(b.chat),'Olá! Por favor, crie um robô')
  await db.save(a);await db.save(b)
  const other=await open()
  const before=await db.cloudSnapshot()
  assert.deepEqual(await other.previewTurn(b.chat.id,0),b.chat.turns[0])
  assert.equal(await other.previewTurn(b.chat.id,1),undefined)
  assert.deepEqual(await db.cloudSnapshot(),before)
  assert.equal((await db.read(a.chat.id))?.text,a.text)
  assert.equal((await db.read(b.chat.id))?.text,b.text)
  await assert.rejects(other.save(b),WorkspaceConflict)
  const edited={...b.chat,turns:[{...b.chat.turns[0],prompt:{role:'user' as const,text:'Outra pergunta'}}]}
  assert.equal(title(stableTopic(edited)),'Robô')
  assert.equal(title({...edited,name:'Manual'}),'Manual')
})

test('Uma pergunta editada sobrevive ao fechamento sem criar um ramo truncado no Drive',async()=>{
  setup()
  const db=await open()
  const a=fresh()
  a.text='Rascunho original'
  a.chat.turns.push({prompt:{role:'user',text:'Pergunta inicial'},answer:newAnswer(a.chat.settings.model)})
  await db.save(a)
  const v=revisionBranch(a.chat,0,'Pergunta editada','prompt',0)
  const pending={...a,edit:{id:v.id,text:'Texto em edição',partial:'Fragmento em andamento'}}
  await db.save(pending,a)
  const reopened=await open()
  const snapshot=await reopened.cloudSnapshot()
  assert.deepEqual(snapshot.chats.map(c=>c.id),[a.chat.id])
  assert.ok(!JSON.stringify(snapshot).includes(pending.edit.text))
  const saved=await reopened.read(a.chat.id)
  assert.equal(saved?.text,'Texto em edição\n\nRascunho original')
  assert.equal(saved?.pending,true)
  assert.equal(saved?.partial,pending.edit.partial)
  v.turns.push({prompt:{role:'user',text:pending.edit.text},answer:newAnswer(v.settings.model)})
  await db.save(empty(v))
  const original=await reopened.read(a.chat.id)
  assert.equal(original?.text,a.text)
  assert.equal(original?.pending,false)
  assert.equal(original?.partial,undefined)
  const retry=revisionBranch(a.chat,0,'Nova resposta','answer',0)
  await db.save({...a,edit:{id:retry.id,text:'',partial:'Parcial'}},a)
  assert.equal((await reopened.read(a.chat.id))?.partial,'Parcial')
  retry.turns.push(a.chat.turns[0])
  await db.save(empty(retry))
  assert.equal((await reopened.read(a.chat.id))?.partial,undefined)
  assert.equal((await reopened.read(v.id))?.chat.turns[0].prompt.text,pending.edit.text)
})

test('Cada chat preserva seu próprio sistema antes do primeiro envio e depois de reabrir',async()=>{
  setup()
  const db=await open()
  const defaults=withModel(getModel())
  const a=conversation(defaults), b=conversation(defaults)
  a.settings.system='Instruções A'
  assert.equal(b.settings.system,'')
  b.settings.system='Instruções B'
  await db.save(empty(a))
  await db.save(empty(b))
  const reopened=await open()
  assert.equal((await reopened.recent()).length,2)
  assert.doesNotMatch(JSON.stringify(await reopened.list()),/Instruções/)
  const one=(await reopened.read(a.id))!.chat
  const two=(await reopened.read(b.id))!.chat
  const prompt={role:'user' as const,text:'Oi'}
  assert.equal(prepare([],one.settings,prompt).system,'Instruções A')
  assert.equal(prepare([],two.settings,prompt).system,'Instruções B')
  await reopened.save(empty({...one,settings:{...one.settings,system:''}}))
  assert.equal((await reopened.read(a.id))!.chat.settings.system,'')
  assert.equal((await reopened.read(b.id))!.chat.settings.system,'Instruções B')
  assert.equal(defaults.system,'')
})

test('Citação fica separada do rascunho, inclusive na recuperação de um envio',async()=>{
  setup()
  const db=await open()
  const citation='A primeira linha\n\n> outra linha'
  const draft={...fresh(),citation}
  await db.save(draft)
  assert.equal((await db.read(draft.chat.id))?.citation,citation)
  const sending={...draft,text:'Explique',pending:true}
  await db.save(sending,draft)
  const restored=await (await open()).read(draft.chat.id)
  assert.equal(restored?.text,'Explique')
  assert.equal(restored?.citation,citation)
  const prefix=quoteText(citation)
  const sent=prefix+sending.text
  assert.deepEqual(splitCitation(sent,prefix.length),{citation,text:'Explique'})
  assert.deepEqual(splitCitation(sent),{citation:'',text:sent})
  assert.equal(splitCitation(sent,Number.MAX_SAFE_INTEGER).text,sent)
  await db.save({...draft,citation:undefined},sending)
  assert.equal((await db.read(draft.chat.id))?.citation,undefined)
})

test('Índice antigo separa ramos em três idiomas sem alterar os chats nem os rascunhos',async()=>{
  setup()
  const {chat}=fresh()
  chat.turns.push({prompt:{role:'user',text:'Base'},answer:newAnswer(chat.settings.model)})
  const labels=['Ramo','Branch','Rama',...Array(12).fill('Nova resposta'),'Pergunta editada','VCS']
  const legacy=labels.map(label=>{
    const c=fork(chat,0,label)
    delete c.branch!.manual
    delete c.branch!.change
    return c
  })
  await new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open('lume-local',2)
    req.onupgradeneeded=()=>{
      const chats=req.result.createObjectStore('chats',{keyPath:'id'})
      const recent=req.result.createObjectStore('recent',{keyPath:'id'})
      const drafts=req.result.createObjectStore('drafts')
      for(const c of [chat,...legacy]){
        chats.put(c)
        recent.put({id:c.id,branch:!!c.branch,label:'Renomeada',updated:1,draft:true,pending:false,version:'abc'})
        drafts.put({text:'em andamento'},c.id)
      }
    }
    req.onsuccess=()=>{req.result.close();resolve()}
    req.onerror=()=>reject(req.error)
  })
  const db=await open()
  const rows=await db.recent()
  assert.equal(rows.length,18)
  assert.equal(rows.find(row=>row.id===chat.id)?.label,'Renomeada')
  assert.equal(rows.filter(row=>row.link?.side==='answer').length,12)
  assert.equal(rows.find(row=>row.id===legacy.at(-2)?.id)?.link?.side,'prompt')
  assert.equal(rows.find(row=>row.id===legacy.at(-1)?.id)?.link,null)
  assert.deepEqual(new Set(rows.filter(r=>!r.automatic).map(r=>r.id)),new Set([chat,...legacy.slice(0,3)].map(c=>c.id)))
  assert.deepEqual(await (await open()).recent(),rows)
  assert.equal((await db.list()).filter(automaticVersion).length,14)
  assert.equal(versionGroups(rows).visible.length,18)
  assert.equal(title(await db.card(chat.id)),'Renomeada')
  assert.equal(title((await db.list()).find(c=>c.id===chat.id)!),'Renomeada')
  const restored=await db.read(legacy[7].id)
  assert.deepEqual(restored!.chat,legacy[7])
  assert.equal(restored!.text,'em andamento')
  assert.ok((await db.cloudSnapshot()).recent.every(row=>row.version==='abc'))
})

test('O índice 1.14 sem thread separa o ramo antigo e mantém sua revisão nas setas',async()=>{
  setup()
  const db=await open()
  const {chat}=fresh()
  chat.turns.push({prompt:{role:'user',text:'Original'},answer:newAnswer(chat.settings.model)})
  const old=fork(chat,0,'Nova resposta')
  delete old.branch!.change
  const version=revisionBranch(old,0,'Edição','answer',1)
  for(const c of [chat,old,version])await db.save({...empty(c),text:c===old?'só no ramo':''})
  const before=await db.cloudSnapshot()
  await new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open('lume-local',2)
    req.onsuccess=()=>{
      const tx=req.result.transaction('recent','readwrite')
      for(const {thread,...row} of before.recent){
        if(row.branch)tx.objectStore('recent').put({...row,parent:thread??row.parent})
      }
      tx.oncomplete=()=>{req.result.close();resolve()}
      tx.onabort=()=>reject(tx.error)
    }
    req.onerror=()=>reject(req.error)
  })
  const rows=await db.recent()
  assert.equal(rows.find(r=>r.id===old.id)?.thread,null)
  assert.equal(rows.find(r=>r.id===version.id)?.thread,old.id)
  const group=versionGroups(rows,version.id)
  assert.deepEqual(new Set(group.visible.map(r=>r.id)),new Set([chat.id,version.id]))
  assert.deepEqual(await db.cloudSnapshot(),before)
  assert.equal((await db.read(old.id))?.text,'só no ramo')
})

test('A migração preserva o chat anterior e constrói os títulos para a lateral', async () => {
  setup()
  const {chat} = fresh()
  chat.turns.push({prompt:{role:'user',text:'Sessão antiga'},answer:newAnswer(chat.settings.model)})
  await new Promise<void>((resolve,reject) => {
    const req = indexedDB.open('lume-local',1)
    req.onupgradeneeded = () => req.result.createObjectStore('chats',{keyPath:'id'}).put(chat)
    req.onsuccess = () => { req.result.close(); resolve() }
    req.onerror = () => reject(req.error)
  })
  const db = await open()
  assert.equal((await db.recent())[0].label,'Sessão antiga')
  assert.deepEqual((await db.read(chat.id))?.chat,chat)
})

test('O leitor da sincronização abre o banco antigo e não expõe o conteúdo do rascunho',async()=>{
  setup()
  const {chat}=fresh()
  chat.turns.push({prompt:{role:'user',text:'Conversa existente'},answer:newAnswer(chat.settings.model)})
  const blocked=()=>assert.fail('Abertura bloqueada')
  await new Promise<void>((resolve,reject)=>{
    const req=indexedDB.open('lume-local.teste',1)
    req.onupgradeneeded=()=>req.result.createObjectStore('chats',{keyPath:'id'}).put(chat)
    req.onsuccess=()=>{req.result.close(); resolve()}
    req.onerror=()=>reject(req.error)
  })
  const reader=await openHistoryReader(blocked,'.teste')
  assert.equal((await reader.cloudSnapshot()).recent[0].label,'Conversa existente')
  const editor=await openWorkspace(blocked,'.teste')
  const saved=await editor.read(chat.id)
  assert.ok(saved)
  const draft:typeof saved={...saved,text:'SOMENTE_LOCAL',citation:'REFERÊNCIA_PRIVADA',
    files:[{name:'arquivo_privado',mime:'text/plain',data:'DADOS_PRIVADOS'}]}
  await editor.save(draft,saved)
  const view=await reader.cloudSnapshot()
  assert.deepEqual(view,await editor.cloudSnapshot())
  assert.equal(view.chats.length,1)
  assert.equal(view.chats[0].id,chat.id)
  assert.doesNotMatch(JSON.stringify(view),/SOMENTE_LOCAL|REFERÊNCIA_PRIVADA|arquivo_privado|DADOS_PRIVADOS/)
  assert.equal((await (await open()).cloudSnapshot()).chats.length,0)
  reader.close()
  await assert.rejects(reader.cloudSnapshot(),{name:'InvalidStateError'})
  assert.deepEqual((await editor.read(chat.id))?.files,draft.files)
})

test('Rascunho e anexo sobrevivem à interrupção e saem juntos ao concluir a resposta', async () => {
  setup()
  const db = await open()
  const draft = fresh()
  draft.text = 'Esboço'
  draft.files.push({name:'nota.txt',mime:'text/plain',data:'abc'})
  await db.save(draft)
  const sending = {...draft,pending:true,partial:'Resposta incompleta'}
  await db.save(sending,draft)
  const reopened = await open()
  const state = (await reopened.read(draft.chat.id))!
  assert.equal(state.text,draft.text)
  assert.equal(state.partial,sending.partial)
  assert.deepEqual(state.files,draft.files)
  assert.ok(state.pending)
  assert.equal(state.chat.turns.length,0)
  const next = empty({...state.chat,turns:[{prompt:{role:'user',text:draft.text},answer:newAnswer(state.chat.settings.model)}]})
  await reopened.save(next,state)
  const saved = (await reopened.read(next.chat.id))!
  assert.equal(saved.chat.turns.length,1)
  assert.equal(saved.text,'')
  assert.deepEqual(saved.files,[])
  assert.equal(saved.partial,undefined)
  await reopened.remove(next.chat.id)
  assert.equal(await reopened.read(next.chat.id),undefined)
  assert.deepEqual(await reopened.recent(),[])
})

test('Temporárias não geram índice ou rascunho e conversas novas vazias ficam fora da lateral',async () => {
  setup()
  const db = await open()
  const state = fresh()
  await db.save(state)
  assert.deepEqual(await db.recent(),[])
  assert.deepEqual((await db.read(state.chat.id))?.chat.settings,state.chat.settings)
  await db.discardEmpty(state.chat.id)
  assert.equal(await db.read(state.chat.id),undefined)
  state.chat.temporary = true
  state.text = 'teste'
  assert.equal(summarize(state),undefined)
  assert.throws(() => db.save(state))
  assert.deepEqual(await db.list(),[])
})

test('Outra aba não sobrescreve uma edição mais nova ou recria um chat excluído',async () => {
  setup()
  const one = await open(), two = await open()
  const initial = {...fresh(),text:'a'}
  await one.save(initial)
  const old = (await two.read(initial.chat.id))!
  await one.save({...initial,text:'b'},initial)
  await two.list()
  await assert.rejects(two.save({...old,text:'c'},old))
  const latest = (await two.read(initial.chat.id))!
  assert.equal(latest.text,'b')
  await one.remove(initial.chat.id)
  await assert.rejects(two.save({...latest,text:'d'},latest))
  assert.deepEqual(await one.recent(),[])
})

test('A biblioteca desatualizada não renomeia nem exclui um rascunho alterado em outra aba',async () => {
  setup()
  const one = await open(), two = await open()
  const draft = {...fresh(),text:'Anterior'}
  await one.save(draft)
  const [old] = await two.list()
  const files: typeof draft.files = [{name:'nota.txt',mime:'text/plain',data:'nova'}]
  await one.save({...draft,text:'Atual',files},draft)
  await assert.rejects(two.organize({...old,name:'Título antigo'}),WorkspaceConflict)
  await assert.rejects(two.remove(old.id),WorkspaceConflict)
  const saved = (await one.read(old.id))!
  assert.equal(saved.text,'Atual')
  assert.deepEqual(saved.files,files)
  assert.equal(saved.chat.name,undefined)
  const [latest] = await two.list()
  await two.organize({...latest,name:'Título novo'})
  await two.remove(latest.id)
  assert.equal(await one.read(latest.id),undefined)
})

test('Digitação rápida mantém a última escrita e rascunhos independentes',async () => {
  setup()
  const db = await open()
  const draft = fresh()
  await Promise.all(Array.from({length:50},(_,i) => db.save({...draft,text:String(i)},draft)))
  await db.save({...fresh(),text:'outro'})
  assert.equal((await db.read(draft.chat.id))?.text,'49')
  assert.equal((await db.recent()).length,2)
})

test('A biblioteca preserva nomes e favoritos sem reter cargas dos anexos nem alterar o chat',async () => {
  setup()
  const db = await open()
  const state = fresh()
  const {chat} = state
  chat.settings.system = 'sistema privado'
  chat.turns.push({
    prompt:{role:'user',text:'Amostra',files:[{name:'dados.txt',mime:'text/plain',data:'conteúdo privado'}]},
    answer:{...newAnswer(chat.settings.model),text:'Resposta',summary:'resumo privado'},favoriteAnswer:true
  })
  await db.save(state)
  const [entry] = await db.list()
  assert.equal(entry.turns[0].favoriteAnswer,true)
  assert.deepEqual(entry.turns[0].prompt.files,[{name:'dados.txt'}])
  assert.ok(!JSON.stringify(entry).includes('privado'))
  await db.organize({...entry,name:'Projeto',folder:'nova'})
  assert.deepEqual((await db.read(chat.id))?.chat,{...chat,name:'Projeto',folder:'nova'})
})

test('Recarregar volta à seleção da aba, preserva o modelo e não reabre sessões temporárias',async t => {
  setup()
  for (const key of ['sessionStorage','localStorage']) {
    const old = Object.getOwnPropertyDescriptor(globalThis,key)
    const map = new Map<string,string>()
    Object.defineProperty(globalThis,key,{configurable:true,value:{
      getItem:(k:string) => map.get(k) ?? null,setItem:(k:string,v:string) => map.set(k,v)
    }})
    t.after(() => {
      if (old) Object.defineProperty(globalThis,key,old)
      else Reflect.deleteProperty(globalThis,key)
    })
  }
  const db = await open()
  const selected = {...fresh(),text:'Escolhida'}
  const other = {...fresh(),text:'Outra'}
  const defaults = withModel(getModel('openai/gpt-oss-20b'))
  await db.save(selected)
  await db.save(other)
  pointTo(selected.chat)
  localStorage.setItem('lume.active.1',other.chat.id)
  const reloaded = await (await open()).start(defaults)
  assert.equal(reloaded.state.text,'Escolhida')
  assert.equal(reloaded.state.chat.settings.model,selected.chat.settings.model)
  pointTo(conversation(defaults,true))
  const blank = await db.start(defaults)
  assert.equal(blank.state.text,'')
  assert.equal(blank.state.chat.settings.model,defaults.model)
  assert.ok(!blank.state.chat.temporary)
})
