import { test, type TestContext } from 'node:test'
import {gzipSync} from 'node:zlib'
import assert from 'node:assert/strict'
import { IDBFactory } from 'fake-indexeddb'
import { conversation, newAnswer } from '../../src/chat/chat.ts'
import { forgetStudio, getModel, registerStudio, studioModel, withModel } from '../../shared/models.ts'
import {changeLanguage,locale} from '../../src/ui/i18n.ts'
import { empty, openWorkspace } from '../../src/history/workspace.ts'
import {automaticVersion, branchTree, editAnswer, fork, lineage, versionGroups} from '../../src/history/versions.ts'
import {versionIndex} from '../../src/history/messageVersions.ts'
import { login, renew } from '../../src/account/oauth.ts'
import { connect, copyLocalHistory, mergeHistory, remoteChanged, sync, watchDrive } from '../../src/account/sync.ts'

const credentials=()=>({expires:Date.now()+600000,token:'fixture-only-token',pass:'senha de teste isolada',id:''})
async function device() {
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  return openWorkspace(()=>assert.fail('blocked'),'.42')
}
function sample() {
  const chat=conversation(withModel(getModel()))
  chat.turns.push({prompt:{role:'user',text:'Pergunta confidencial'},
    answer:{...newAnswer(chat.settings.model),text:'Resposta do projeto'},favoriteAnswer:true})
  return {...empty(chat),text:'Não sincronizar rascunho',partial:'Somente local'}
}
function simulate(t:TestContext) {
  const exports=new Map<string,{text:string,hash:string,chat:string,mime:string}>()
  const profile={version:0,content:new Blob()}
  const state={user:'42',fileId:'doc',content:new Blob(),puts:0,conflict:false,folder:false,shared:false,exports,edits:0,mediaReads:0,expired:false,
    changeDuringRead:false,revisionOffset:0}
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    assert.equal(init.redirect,'error')
    assert.equal(init.credentials,'omit')
    const headers=new Headers(init.headers)
    if(state.expired && headers.get('Authorization')==='Bearer stale')return new Response('',{status:401})
    assert.equal(headers.get('Authorization'),'Bearer fixture-only-token')
    const root='https://www.googleapis.com/drive/v3'
    if(url.endsWith('?alt=media')) state.mediaReads++
    if(url===root+'/about?fields=user(permissionId,emailAddress)') return Response.json({user:{permissionId:state.user}})
    if(url.startsWith(root+'/files?') && new URL(url).searchParams.get('spaces')==='drive') {
      const q=new URL(url).searchParams.get('q')!
      if(q.includes('google-apps.folder')) return Response.json({files:state.folder?[{id:'lume',shared:state.shared}]:[]})
      assert.ok(q.includes("'lume' in parents"))
      return Response.json({files:[...exports].filter(([,file])=>q.includes("'"+file.mime+"'")).map(([id,{text,chat,hash}])=>({id,
        sha256Checksum:text==='edited'?'different':hash,appProperties:{chat,hash}}))})
    }
    if(url===root+'/files?fields=id,shared') {
      assert.equal(init.method,'POST')
      assert.equal(JSON.parse(String(init.body)).name,'Lume')
      state.folder=true
      return Response.json({id:'lume',shared:false})
    }
    if(init.body instanceof Blob && init.body.type.startsWith('multipart/') &&
      (await init.body.text()).includes('"appProperties":{"chat":')) {
      const [,meta,body]=(await init.body.text()).split('\r\n\r\n')
      const data=JSON.parse(meta.split('\r\n')[0])
      const id=init.method==='PATCH'?new URL(url).pathname.split('/').at(-1)!:'file'+exports.size
      if(init.method==='POST') assert.deepEqual(data.parents,['lume'])
      const mime=meta.endsWith('Content-Type: application/json')?'application/json':'text/markdown'
      assert.ok(data.name.endsWith(mime==='application/json'?'.json':'.md'))
      const text=body.split('\r\n--')[0]
      const digest=Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))).toString('hex')
      assert.equal(data.appProperties.hash,digest)
      exports.set(id,{text,mime,...data.appProperties})
      state.edits++
      return Response.json({id})
    }
    if(url.startsWith(root+'/files?') && new URL(url).searchParams.get('q')?.includes('lume-desks-1.enc'))
      return Response.json({files:[]})
    if(url.startsWith(root+'/files?') && new URL(url).searchParams.get('q')?.includes('lume-profile-1.enc'))
      return Response.json({files:profile.version?[{id:'profile',version:String(profile.version),size:profile.content.size}]:[]})
    if(url===root+'/files/profile?alt=media') return new Response(profile.content,{headers:{ETag:'v'+profile.version}})
    if(init.body instanceof Blob && init.body.type.startsWith('multipart/') && (await init.body.text()).includes('lume-profile-1.enc')) {
      const data=Buffer.from(await init.body.arrayBuffer())
      const boundary=init.body.type.split('boundary=')[1]
      profile.content=init.body.slice(data.indexOf('application/octet-stream\r\n\r\n')+28,data.indexOf('\r\n--'+boundary+'--'))
      profile.version++
      return Response.json({})
    }
    if(url.endsWith('/files/profile?uploadType=media')) {
      assert.equal(headers.get('If-Match'),'v'+profile.version)
      profile.content=init.body as Blob
      profile.version++
      return Response.json({})
    }
    if(url.startsWith(root+'/files?')) {
      assert.equal(new URL(url).searchParams.get('spaces'),'appDataFolder')
      return Response.json({files:state.puts?[{id:state.fileId,version:String(state.puts+state.revisionOffset),size:state.content.size}]:[]})
    }
    if(url===root+'/files/'+state.fileId+'?alt=media'){
      if(state.changeDuringRead){
        state.revisionOffset++
        return new Response(state.content)
      }
      return new Response(state.content,{headers:{ETag:'v'+state.puts}})
    }
    assert.ok(init.body instanceof Blob)
    assert.ok(!(await init.body.text()).includes('confidencial'))
    if(init.method==='POST') {
      assert.equal(url,'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart')
      const data=Buffer.from(await init.body.arrayBuffer())
      const boundary=init.body.type.split('boundary=')[1]
      assert.ok(data.includes('"parents":["appDataFolder"]'))
      state.content=init.body.slice(data.indexOf('application/octet-stream\r\n\r\n')+28,data.indexOf('\r\n--'+boundary+'--'))
    } else {
      assert.equal(init.method,'PATCH')
      assert.equal(url,'https://www.googleapis.com/upload/drive/v3/files/'+state.fileId+'?uploadType=media')
      assert.equal(headers.get('If-Match'),'v'+state.puts)
      if(state.conflict) return new Response('',{status:412})
      state.content=init.body
    }
    state.puts++
    return Response.json({})
  })
  return state
}

test('Sem ETag, uma alteração de versão entre a leitura e a conferência impede a gravação',async t=>{
  const remote=simulate(t)
  const db=await device()
  const account=await connect({...credentials(),pass:''})
  const local=sample()
  await db.save(local)
  const before=await db.cloudSnapshot()
  const writes=remote.puts
  remote.changeDuringRead=true
  await assert.rejects(sync(db,account),/outra alteração/)
  assert.equal(remote.revisionOffset,1)
  assert.equal(remote.puts,writes)
  assert.deepEqual(await db.cloudSnapshot(),before)
  assert.equal((await db.read(local.chat.id))!.text,local.text)
})

test('Um arquivo legado é importado e uma leitura truncada ou duplicada preserva a base, o ramo e o rascunho',async t=>{
  const remote=simulate(t)
  const db=await device()
  const local=sample()
  await db.save(local)
  const parent=sample().chat
  const branch=fork(parent,0,'Ramo',1,true)
  const encoded=(rows:unknown[])=>new Blob(['LUME-GZIP-1\n',new Uint8Array(gzipSync(JSON.stringify(rows)))])
  remote.content=encoded([parent,branch])
  remote.puts=1
  const account=await connect({...credentials(),pass:''})
  await sync(db,account)
  const snapshot=await db.cloudSnapshot()
  const writes=remote.puts
  assert.equal(snapshot.chats.length,3)
  assert.equal((await db.read(branch.id))!.chat.branch!.parent,parent.id)
  for(const invalid of [remote.content.slice(0,14),encoded([parent,parent]),encoded([null])]){
    remote.content=invalid
    await assert.rejects(sync(db,account),/inválido|compatível/)
    assert.equal(remote.puts,writes)
    assert.deepEqual(await db.cloudSnapshot(),snapshot)
    assert.equal((await db.read(local.chat.id))!.text,local.text)
  }
})

test('PC e celular compartilham respostas concluídas e favoritos, sem rascunhos, e propagam exclusão',async t=>{
  const remote=simulate(t)
  const a=await device(),b=await device()
  const account=await connect(credentials())
  const draft=sample()
  const id=draft.chat.id
  await a.save(draft)
  await a.save({...empty(conversation(draft.chat.settings)),text:'sem envio'})
  await sync(a,account)
  await sync(b,await connect(credentials()))
  assert.equal((await b.list()).length,1)
  const loaded=(await b.read(id))!
  assert.deepEqual(loaded.chat,draft.chat)
  assert.equal(loaded.text,'')
  assert.equal(loaded.partial,undefined)
  assert.equal(remote.puts,2)
  await a.remove(id)
  await sync(a,account)
  await sync(b,account)
  assert.deepEqual(await b.list(),[])
  assert.equal(remote.puts,3)
})

test('Drive mantém prompts individuais, ramos manuais e versões automáticas depois de trocar de dispositivo',async t=>{
  simulate(t)
  const pc=await device(),phone=await device()
  const base=sample().chat
  base.settings.system='Original'
  const edit=editAnswer(base,0,'Revisado',false)
  edit.settings.system='Edição'
  const manual=fork(edit,0,'Branch',1,true)
  manual.settings.system='Manual'
  const vcs=fork(manual,0,'Ramo')
  vcs.settings.system='Apenas VCS'
  const local=conversation(withModel(getModel()))
  local.settings.system='Antes da primeira pergunta'
  for(const chat of [base,edit,manual,vcs,local])await pc.save(empty(chat))
  await sync(pc,await connect(credentials()))
  await sync(phone,await connect(credentials()))
  const list=await phone.list()
  assert.equal(list.length,4)
  assert.equal(lineage(base,list).length,4)
  const tree=branchTree(edit,list)
  assert.deepEqual(tree.map(r=>r.chat.id),[edit.id,manual.id,vcs.id])
  assert.equal(branchTree(edit,list,true).length,4)
  assert.deepEqual(new Set(versionGroups(await phone.recent(),edit.id).visible.map(r=>r.id)),new Set([edit.id,manual.id,vcs.id]))
  for(const c of [base,edit,manual,vcs]){
    assert.equal((await phone.read(c.id))!.chat.settings.system,c.settings.system)
    assert.equal(automaticVersion(list.find(row=>row.id===c.id)!),c===edit || c===vcs)
  }
  const recent=await phone.recent()
  assert.deepEqual(new Set(recent.filter(c=>!c.automatic).map(c=>c.id)),new Set([base.id,manual.id]))
  assert.equal(versionIndex(recent)(base.id,0)?.answer?.next?.id,edit.id)
  assert.equal(versionIndex(recent)(manual.id,0),undefined)
})

test('O histórico chega antes do perfil e continua disponível com preferências danificadas',async t=>{
  simulate(t)
  const pc=await device(),mobile=await device()
  const desktop=await connect({...credentials(),pass:''}),phone=await connect({...credentials(),pass:''})
  const original=sample()
  await pc.save(original)
  const sent=await sync(pc,desktop)
  const log:string[]=[]
  const storage={getItem:(key:string)=>{
    if(key==='lume.theme.42'){log.push('profile');return 'broken'}
    return null
  },setItem:()=>assert.fail('perfil inválido não deve ser gravado')}
  const received=await sync(mobile,phone,storage,async (changes,count,code)=>{
    assert.equal(count,1)
    assert.equal(code,sent.code)
    assert.ok(changes.has(original.chat.id))
    assert.deepEqual((await mobile.read(original.chat.id))?.chat,original.chat)
    log.push('chat')
  })
  assert.deepEqual(log,['chat','profile'])
  assert.match(received.warning,/Perfil ou documentos pendentes/)
  assert.equal((await sync(mobile,phone)).copies,0)
})

test('Reconexão a outro arquivo privado preserva chats locais e novos chats do Drive',async t=>{
  const remote=simulate(t)
  const a=await device(),b=await device()
  const account=await connect({...credentials(),pass:''})
  const local=sample().chat
  await a.save(empty(local))
  await sync(a,account)
  remote.puts=0
  remote.fileId='recreated'
  await assert.rejects(sync(a,account),/removido/)
  await connect(account)
  const phone=sample().chat
  await b.save(empty(phone))
  await sync(b,account)
  await sync(a,account)
  assert.deepEqual((await a.read(local.id))?.chat,local)
  assert.deepEqual((await a.read(phone.id))?.chat,phone)
  await sync(b,account)
  assert.deepEqual((await b.read(local.id))?.chat,local)
  await b.remove(local.id)
  await sync(b,account)
  await sync(a,account)
  assert.equal(await a.read(local.id),undefined)
})

test('Verificação leve consulta apenas metadados e detecta mudanças de perfil e de histórico',async t=>{
  const remote=simulate(t)
  const account=await connect({...credentials(),pass:''})
  const a=await device(),b=await device()
  const phone=await connect({...credentials(),pass:''})
  const storage=()=>{
    const map=new Map<string,string>()
    return {getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>map.set(k,v)}
  }
  const first=storage(),second=storage()
  assert.equal(await remoteChanged(account),true)
  await sync(a,account,first)
  const calls=remote.mediaReads
  assert.equal(await remoteChanged(account),false)
  assert.equal(remote.mediaReads,calls)
  second.setItem('lume.theme.42','light')
  await sync(b,phone,second)
  assert.equal(await remoteChanged(account),true)
  await sync(a,account,first)
  assert.equal(first.getItem('lume.theme.42'),'light')
  assert.equal(await remoteChanged(account),false)
  await b.save(sample())
  await sync(b,phone,second)
  assert.equal(await remoteChanged(phone),true)
  assert.equal(await remoteChanged(account),true)
  await sync(a,account,first)
  assert.equal(await remoteChanged(account),false)
  account.expires=0
  assert.equal(await remoteChanged(account),true)
})

function lifecycle(t:TestContext){
  const host=new EventTarget()
  const page=Object.assign(new EventTarget(),{hidden:false})
  Object.defineProperties(globalThis,{
    window:{value:host,configurable:true},document:{value:page,configurable:true}
  })
  t.after(()=>{Reflect.deleteProperty(globalThis,'window');Reflect.deleteProperty(globalThis,'document')})
  t.mock.timers.enable({apis:['Date','setInterval','setTimeout']})
  return {host,page}
}

test('Duas instalações recebem conversas em ambos os sentidos por atualização automática',async t=>{
  const remote=simulate(t)
  const pc=await device(),phone=await device()
  const desktop=await connect({...credentials(),pass:''})
  const mobile=await connect({...credentials(),pass:''})
  const cleanup:(()=>void)[]=[]
  t.after(()=>{for(const dispose of cleanup) dispose()})
  const {page}=lifecycle(t)
  const tasks:Promise<void>[]=[]
  function watch(db:typeof pc,account:typeof desktop){
    const map=new Map<string,string>()
    const store={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>map.set(k,v)}
    const driver=watchDrive(probe=>tasks.push((async()=>{
      if(!probe || await remoteChanged(account))await sync(db,account,store)
    })()))
    cleanup.push(driver.dispose)
    return driver
  }
  const first=watch(pc,desktop),second=watch(phone,mobile)
  async function advance(ms:number){
    t.mock.timers.tick(ms)
    await Promise.all(tasks.splice(0))
  }
  await advance(150)
  const original=sample()
  await pc.save(original)
  first.schedule()
  await advance(650)
  assert.equal(await phone.read(original.chat.id),undefined)
  await advance(14200)
  const received=(await phone.read(original.chat.id))!
  assert.deepEqual(received.chat,original.chat)
  assert.equal(received.text,'')
  await phone.save({...received,chat:{...received.chat,name:'Alterado no celular'}},received)
  second.schedule()
  page.hidden=true
  page.dispatchEvent(new Event('visibilitychange'))
  await advance(50)
  page.hidden=false
  page.dispatchEvent(new Event('visibilitychange'))
  await advance(50)
  const back=await pc.read(original.chat.id)
  assert.equal(back?.chat.name,'Alterado no celular')
  assert.equal(back?.text,original.text)
  assert.equal(remote.puts,3)
})

test('Resposta concluída antecipa a fila e o retorno da conexão força novo envio',t=>{
  const {host}=lifecycle(t)
  const events:boolean[]=[]
  const drive=watchDrive(probe=>events.push(probe))
  drive.schedule()
  drive.completed()
  drive.schedule()
  t.mock.timers.tick(1)
  assert.deepEqual(events,[false])
  t.mock.timers.tick(1000)
  assert.deepEqual(events,[false])
  host.dispatchEvent(new Event('online'))
  assert.deepEqual(events,[false,false])
  drive.dispose()
})

test('Ao ocultar envia o pendente uma vez, ao voltar verifica de imediato e dispensa consultas em segundo plano',async t=>{
  const {host,page}=lifecycle(t)
  const events:boolean[]=[]
  const drive=watchDrive(probe=>events.push(probe))
  t.mock.timers.tick(150)
  drive.schedule()
  drive.schedule()
  t.mock.timers.tick(200)
  assert.deepEqual(events,[false])
  page.hidden=true
  page.dispatchEvent(new Event('visibilitychange'))
  host.dispatchEvent(new Event('pagehide'))
  assert.deepEqual(events,[false,false])
  t.mock.timers.tick(15000)
  assert.equal(events.length,2)
  page.hidden=false
  page.dispatchEvent(new Event('visibilitychange'))
  host.dispatchEvent(new Event('focus'))
  host.dispatchEvent(new Event('pageshow'))
  assert.deepEqual(events,[false,false,true])
  t.mock.timers.tick(15000)
  assert.equal(events.at(-1),true)
  drive.schedule()
  host.dispatchEvent(new Event('online'))
  t.mock.timers.tick(1000)
  assert.deepEqual(events,[false,false,true,true,false])
  drive.schedule()
  drive.dispose()
  host.dispatchEvent(new Event('online'))
  t.mock.timers.tick(30000)
  assert.equal(events.length,5)
})

test('Uma sessão nativa revogada antes do prazo renova no primeiro ciclo e confere a identidade',async t=>{
  const remote=simulate(t)
  const account=await connect({...credentials(),pass:'',client:{client_id:'fake',client_secret:'local'},refresh:'test'})
  const db=await device()
  const storage={getItem:()=>null,setItem:()=>{}}
  await sync(db,account,storage)
  const original=globalThis.fetch
  let refreshes=0
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    if(url!=='https://oauth2.googleapis.com/token')return original(url,init)
    refreshes++
    return Response.json({access_token:'fixture-only-token',expires_in:3600})
  })
  remote.expired=true
  account.token='stale'
  assert.equal(await remoteChanged(account),true)
  await sync(db,account,storage)
  assert.equal(refreshes,1)
  assert.equal(await remoteChanged(account),false)
  account.token='stale'
  remote.user='43'
  const reads=remote.mediaReads
  await assert.rejects(sync(db,account,storage),/Conta Google diferente/)
  assert.equal(refreshes,2)
  assert.equal(remote.mediaReads,reads)
})

test('Uma sessão web expirada aguarda reconexão e nunca aciona o aplicativo nativo',async t=>{
  const account={...credentials(),id:'42',expires:0,web:true}
  const network=t.mock.method(globalThis,'fetch',async()=>{throw Error('Não deve acessar a rede')})
  await assert.rejects(sync(await device(),account),/expirou/)
  assert.equal(network.mock.callCount(),0)
})

test('Perfil do Drive sincroniza pastas aninhadas, conversa, favoritos, padrões, prompts e exclusões',async t=>{
  simulate(t)
  const account=await connect(credentials())
  const a=await device(), b=await device()
  function storage() {
    const map=new Map<string,string>()
    return {getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>map.set(k,v)}
  }
  const pc=storage(),phone=storage(), original=sample()
  original.chat.folder='sub'
  await a.save(original)
  pc.setItem('lume.folders.1.42',JSON.stringify([{id:'root',name:'Principal'},{id:'sub',parent:'root',name:'Sub'}]))
  pc.setItem('lume.prompts.1.42',JSON.stringify([{id:'one',title:'Revisar',text:'Revisão'}]))
  pc.setItem('lume.defaults.1.42',JSON.stringify(original.chat.settings))
  pc.setItem('lume.theme.42','light')
  pc.setItem('lume.appearance.1.42',JSON.stringify({title:'Olá',size:20}))
  pc.setItem('lume.vcs.1.42',JSON.stringify([{id:'v',name:'Teste',starters:['Revise {{rascunho}}','Simule uma entrevista'],docs:[],settings:original.chat.settings}]))
  pc.setItem('lume.skills.1.42',JSON.stringify([{id:'s',name:'S',text:'Skill'}]))
  pc.setItem('lume.plugins.1.42',JSON.stringify([{id:'p',name:'P',text:'{}'}]))
  pc.setItem('lume.vault.42','local')
  await sync(a,account,pc)
  await sync(b,account,phone)
  for(const k of ['prompts.1','folders.1','defaults.1','theme','appearance.1','vcs.1','skills.1','plugins.1'])assert.equal(phone.getItem('lume.'+k+'.42'),pc.getItem('lume.'+k+'.42'))
  assert.equal(phone.getItem('lume.vault.42'),null)
  assert.equal((await b.read(original.chat.id))?.chat.folder,'sub')
  assert.ok((await b.read(original.chat.id))?.chat.turns[0].favoriteAnswer)
  phone.setItem('lume.prompts.1.42','[]')
  await b.organize({...((await b.list())[0]),folder:'root'})
  await sync(b,account,phone)
  await sync(a,account,pc)
  assert.equal(pc.getItem('lume.prompts.1.42'),'[]')
  assert.equal((await a.read(original.chat.id))?.chat.folder,'root')
})
test('Sem perfil sincronizado, pastas são locais e sobrevivem à atualização de uma conversa por outro dispositivo',async t=>{
  const remote=simulate(t)
  const account=await connect({...credentials(),pass:''})
  const a=await device(),b=await device()
  const original=sample()
  original.chat.folder='pasta-pc'
  const id=original.chat.id
  await a.save(original)
  await sync(a,account)
  await sync(b,account)
  assert.equal((await b.read(id))!.chat.folder,undefined)
  const [entry]=await b.list()
  await b.organize({...entry,folder:'pasta-celular'})
  const writes=remote.puts
  await sync(b,account)
  assert.equal(remote.puts,writes)
  await b.organize({...entry,folder:'pasta-celular',name:'Novo título'})
  await sync(b,account)
  assert.equal((await sync(a,account)).copies,0)
  const saved=(await a.read(id))!
  assert.equal(saved.chat.name,'Novo título')
  assert.equal(saved.chat.folder,'pasta-pc')
  assert.equal(saved.text,original.text)
  assert.equal((await b.read(id))!.chat.folder,'pasta-celular')
  await sync(a,account)
  assert.equal(remote.puts,writes+1)
})

test('Uma base antiga com pasta reconhece alterações e exclusões sem criar cópias falsas',async()=>{
  const {chat}=sample()
  chat.folder='pasta-antiga'
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(chat)))
  const base={[chat.id]:Buffer.from(digest).toString('base64')}
  const edited={...chat,name:'Alterada',folder:'outra-pasta'}
  const plan=await mergeHistory([chat],[edited],base,new Set())
  assert.equal(plan.copies,0)
  assert.equal(plan.upload,false)
  assert.equal(plan.changes.get(chat.id)?.folder,chat.folder)
  assert.equal(plan.changes.get(chat.id)?.name,'Alterada')
  assert.equal(plan.chats[0].folder,undefined)
  const deleted=await mergeHistory([],[chat],base,new Set())
  assert.equal(deleted.upload,true)
  assert.deepEqual(deleted.chats,[])
})

test('Históricos divergentes conservam as duas variantes e convergem',async t=>{
  const remote=simulate(t)
  const account=await connect(credentials())
  const a=await device(),b=await device()
  const original=sample()
  await a.save(original)
  await sync(a,account);await sync(b,account)
  const other=(await b.read(original.chat.id))!
  await a.save({...original,chat:{...original.chat,name:'PC'}},original)
  await b.save({...other,chat:{...other.chat,name:'Celular'}},other)
  await sync(a,account)
  assert.equal((await sync(b,account)).copies,1)
  const writes=remote.puts
  await sync(a,account)
  assert.equal(remote.puts,writes)
  assert.deepEqual((await a.list()).map(c=>c.name).sort(),['Celular','Outra versão · PC'])
  assert.equal((await a.read(original.chat.id))?.text,original.text)
})
test('Não grava em outra conta Google, com senha incorreta ou em conflito de versão',async t=>{
  const remote=simulate(t)
  remote.user='43'
  await assert.rejects(connect({...credentials(),id:'42'}),/diferente/)
  assert.equal(remote.puts,0)
  remote.user='42'
  const account=await connect(credentials())
  await assert.rejects(connect({...credentials(),pass:'outra senha do teste'}),/Senha/)
  const db=await device()
  await db.save(sample())
  remote.conflict=true
  await assert.rejects(sync(db,account),/outra alteração/)
  assert.equal(remote.puts,1)
  assert.equal((await db.list()).length,1)
  await assert.rejects(sync(db,{...account,id:'43'}),/diferente/)
})
test('Uma escrita local concorrente impede que a sincronização apague o chat',async()=>{
  const db=await device(),initial=sample()
  await db.save(initial)
  const before=await db.cloudSnapshot()
  await db.save({...initial,text:'nova alteração'},initial)
  await assert.rejects(db.applyCloud(before,new Map([[initial.chat.id,undefined]]),{}))
  assert.equal((await db.read(initial.chat.id))?.text,'nova alteração')
})

test('Importar por opção preserva as conversas locais e ignora os rascunhos da outra área',async t=>{
  simulate(t)
  const profile=await device()
  const local=await openWorkspace(()=>assert.fail('blocked'))
  const original=sample()
  original.chat.folder='pasta-local'
  await local.save(original)
  await local.save({...empty(conversation(original.chat.settings)),text:'oculto'})
  const account=await connect(credentials())
  assert.deepEqual(await profile.list(),[])
  await assert.rejects(copyLocalHistory(account,local,await openWorkspace(()=>assert.fail('blocked'),'.43')),/inválido/)
  await assert.rejects(copyLocalHistory(account,profile,profile),/inválido/)
  await copyLocalHistory(account,local)
  await copyLocalHistory(account,local,profile)
  assert.equal((await profile.list()).length,1)
  assert.equal((await profile.read(original.chat.id))?.text,'')
  assert.equal((await profile.read(original.chat.id))?.chat.folder,undefined)
  assert.equal((await local.read(original.chat.id))?.chat.folder,'pasta-local')
  assert.equal((await local.read(original.chat.id))?.text,original.text)
  await sync(profile,account)
  const second=await device()
  await sync(second,account)
  assert.equal((await second.list()).length,1)
})
for(const code of [401,403,429,500]) {
  test('Erro '+code+' de acesso não ecoa credenciais nem tenta novo envio',async t=>{
    const mock=t.mock.method(globalThis,'fetch',async ()=>new Response('fixture-only-token',{status:code}))
    await assert.rejects(connect(credentials()),err=>err instanceof Error && !err.message.includes('fixture-only-token'))
    assert.equal(mock.mock.callCount(),1)
  })
}

test('OAuth do Windows exige state, PKCE e redirecionamento local. Renova sem repetir o login.',async t=>{
  const config=new File([JSON.stringify({installed:{client_id:'lume-test.apps.googleusercontent.com',client_secret:'fixture'}})],'oauth.json')
  const host=new EventTarget()
  let invalid=true,challenge=''
  const bridge=Object.assign(host,{
    postMessage(message:string) {
      const [kind,id,state,proof]=message.split(':')
      assert.equal(kind,'google')
      assert.equal(id,'lume-test.apps.googleusercontent.com')
      assert.equal(state.length,43)
      challenge=proof
      host.dispatchEvent(new MessageEvent('message',{data:'pc:check:{"ok":true}'}))
      host.dispatchEvent(new MessageEvent('message',{data:'switcher:selection:cancel'}))
      host.dispatchEvent(new MessageEvent('message',{data:'http://127.0.0.1:50321/?code=fixture&state='+(invalid?'bad':state)}))
    }
  })
  Object.defineProperty(globalThis,'window',{value:{chrome:{webview:bridge}},configurable:true})
  t.after(()=>{ Reflect.deleteProperty(globalThis,'window') })
  const tokens=t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    assert.equal(url,'https://oauth2.googleapis.com/token')
    assert.equal(init.redirect,'error')
    assert.ok(init.body instanceof URLSearchParams)
    if(init.body.get('grant_type')==='authorization_code'){
      assert.equal(init.body.get('redirect_uri'),'http://127.0.0.1:50321/')
      const verifier=init.body.get('code_verifier')
      assert.ok(verifier)
      const proof=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))
      assert.equal(Buffer.from(proof).toString('base64url'),challenge)
      return Response.json({access_token:'first',refresh_token:'again',expires_in:3600})
    }
    assert.equal(init.body.get('grant_type'),'refresh_token')
    assert.equal(init.body.get('refresh_token'),'again')
    return Response.json({access_token:'renewed',expires_in:3600})
  })
  await assert.rejects(login(config),/inválido/)
  assert.equal(tokens.mock.callCount(),0)
  invalid=false
  const session=await login(config)
  await renew(session)
  assert.equal(session.token,'first')
  session.expires=0
  await renew(session)
  assert.equal(session.token,'renewed')
  assert.equal(tokens.mock.callCount(),2)
})

test('Uma renovação Android que retorna outra conta bloqueia até a leitura do arquivo',async t=>{
  const host=Object.assign(new EventTarget(),{prompt(message:string,mode:string) {
    assert.equal(message,'lume-google')
    assert.equal(mode,'refresh')
    host.dispatchEvent(new CustomEvent('lume-google',{detail:'fixture-only-token'}))
    return 'started'
  }})
  Object.defineProperty(globalThis,'window',{value:host,configurable:true})
  t.after(()=>{ Reflect.deleteProperty(globalThis,'window') })
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({user:{permissionId:'43'}}))
  await assert.rejects(sync(await device(),{...credentials(),id:'42',expires:0}),/diferente/)
  assert.equal(mock.mock.callCount(),1)
})

test('Exportação inclui o corpo legado sem índice e continua nos chats seguintes',async t=>{
  const remote=simulate(t)
  const pc=await device()
  const account=await connect({...credentials(),pass:'',jsonCopies:true})
  const first=sample(),second=sample()
  first.chat.updated=second.chat.updated+10
  await pc.save(first)
  await pc.save(second)
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const request=indexedDB.open('lume-local.42')
    request.onsuccess=()=>resolve(request.result)
    request.onerror=()=>reject(request.error)
  })
  const tx=db.transaction('recent','readwrite')
  tx.objectStore('recent').delete(first.chat.id)
  await new Promise<void>((resolve,reject)=>{tx.oncomplete=()=>resolve();tx.onabort=()=>reject(tx.error)})
  db.close()
  const result=await sync(pc,account)
  assert.equal(result.warning,'')
  assert.equal(result.count,2)
  assert.deepEqual(new Set([...remote.exports.values()].map(f=>f.chat)),new Set([first.chat.id,second.chat.id]))
  assert.equal((await pc.read(first.chat.id))?.text,first.text)
})

test('Ativar JSON em histórico antigo preserva as conversas quando o envio de uma cópia falha',async t=>{
  const remote=simulate(t)
  const pc=await device(),phone=await device()
  const account=await connect({...credentials(),pass:''})
  const first=sample(),second=sample()
  await pc.save(first)
  await pc.save(second)
  await sync(pc,account)
  assert.equal(remote.exports.size,0)
  account.jsonCopies=true
  remote.folder=true
  remote.shared=true
  assert.match((await sync(pc,account)).warning,/pendentes/)
  assert.equal(remote.exports.size,0)
  const mobile=await connect({...credentials(),pass:''})
  await sync(phone,mobile)
  assert.deepEqual((await phone.read(first.chat.id))?.chat,first.chat)
  assert.deepEqual((await phone.read(second.chat.id))?.chat,second.chat)
  remote.shared=false
  await sync(pc,account)
  assert.equal(remote.exports.size,2)
  account.jsonCopies=false
  await sync(pc,account)
  assert.equal(remote.exports.size,2)
  assert.equal(remote.puts,2)
})

test('JSON por chat é atualizado entre dispositivos sem substituir Markdown, arquivos editados ou prompts privados',async t=>{
  const remote=simulate(t)
  const pc=await device(),phone=await device()
  const account=await connect({...credentials(),exports:true,jsonCopies:true})
  const original=sample()
  original.chat.settings.system='restrita'
  original.chat.turns[0].answer.summary='privado'
  await pc.save(original)
  assert.equal((await sync(pc,account)).jsonWrites,1)
  assert.equal((await sync(pc,account)).jsonWrites,0)
  assert.equal(remote.exports.size,2)
  const [id,file]=[...remote.exports].find(([,f])=>f.mime==='application/json')!
  assert.deepEqual(JSON.parse(file.text).messages,[
    {role:'user',content:'Pergunta confidencial'},{role:'assistant',content:'Resposta do projeto'}])
  assert.doesNotMatch(file.text,/restrita|privado|rascunho|Somente local/)
  const mobile=await connect({...credentials(),jsonCopies:true})
  await sync(phone,mobile)
  assert.equal(remote.edits,2)
  const saved=(await phone.read(original.chat.id))!
  const next=structuredClone(saved)
  next.chat.turns.push(sample().chat.turns[0])
  await phone.save(next,saved)
  await sync(phone,mobile)
  assert.equal(JSON.parse(remote.exports.get(id)!.text).messages.length,4)
  assert.equal(remote.edits,3)
  remote.exports.get(id)!.text='edited'
  await sync(pc,account)
  assert.equal(remote.exports.get(id)!.text,'edited')
  assert.equal(remote.exports.size,3)
  assert.deepEqual((await pc.read(original.chat.id))!.chat,next.chat)
})

test('Exportação confere cópias remotas, idioma, rótulos e edições sem depender da data',async t=>{
  const remote=simulate(t)
  const account=await connect({...credentials(),pass:'',exports:true,jsonCopies:true})
  const db=await device()
  const row=sample()
  const id='@studio:chat-'+row.chat.id
  const language=locale()
  const languageStore={setItem(){}}
  t.after(()=>{forgetStudio(id);changeLanguage(language,languageStore)})
  registerStudio(studioModel(id,'Modelo A'))
  row.chat.turns[0].answer.model=id
  await db.save(row)
  const reads=t.mock.method(Blob.prototype,'arrayBuffer')
  const formats=()=>reads.mock.calls.flatMap(c=>c.this instanceof Blob &&
    ['application/json','text/markdown'].includes(c.this.type) ? [c.this.type] : [])
  const run=async()=>{
    reads.mock.resetCalls()
    assert.equal((await sync(db,account)).warning,'')
    return formats()
  }
  assert.deepEqual(await run(),['application/json','text/markdown'])
  assert.equal(remote.edits,2)
  const priorExport=remote.exports.get('file0')!
  assert.deepEqual(await run(),[])
  assert.equal(remote.edits,2)
  const saved=(await db.read(row.chat.id))!
  const changed=structuredClone(saved)
  changed.chat.turns[0].answer.text='Nova resposta com a mesma data'
  await db.save(changed,saved)
  assert.deepEqual(await run(),['application/json','text/markdown'])
  assert.equal(remote.edits,4)
  assert.match(remote.exports.get('file0')!.text,/mesma data/)
  remote.exports.set('file0',priorExport)
  assert.deepEqual(await run(),['application/json'])
  assert.match(remote.exports.get('file0')!.text,/mesma data/)
  changeLanguage('en',languageStore)
  assert.deepEqual(await run(),['text/markdown'])
  assert.match(remote.exports.get('file1')!.text,/## You/)
  registerStudio(studioModel(id,'Modelo B'))
  assert.deepEqual(await run(),['text/markdown'])
  assert.match(remote.exports.get('file1')!.text,/## Modelo B/)
  remote.exports.get('file0')!.text='edited'
  assert.deepEqual(await run(),['application/json'])
  assert.equal(remote.exports.get('file0')!.text,'edited')
  assert.match(remote.exports.get('file2')!.text,/mesma data/)
  remote.exports.delete('file2')
  assert.deepEqual(await run(),['application/json'])
  assert.match(remote.exports.get('file2')!.text,/mesma data/)
  assert.deepEqual(await run(),[])
})

test('Só a conta Google basta para sincronizar sem senha extra. Markdown exclui anexos, ferramentas e rascunhos.',async t=>{
  const remote=simulate(t)
  const account=await connect({...credentials(),pass:'',exports:true})
  const db=await device()
  const original=sample()
  original.chat.settings.system='instrução restrita'
  original.chat.turns[0].answer.summary='pensamento privado'
  original.chat.turns[0].answer.queries=['pesquisa privada']
  await db.save(original)
  assert.equal((await sync(db,account)).warning,'')
  assert.equal(remote.exports.size,1)
  const file=remote.exports.get('file0')!
  assert.match(file.text,/Pergunta confidencial/)
  assert.match(file.text,/Resposta do projeto/)
  assert.doesNotMatch(file.text,/restrita|privad|rascunho|local/)
  const second=await device()
  await sync(second,await connect({...credentials(),pass:'',exports:true}))
  assert.deepEqual((await second.read(original.chat.id))!.chat,original.chat)
  assert.equal(remote.edits,1)
  const changed=structuredClone(original)
  changed.chat.turns[0].answer.text='Nova resposta'
  await db.save(changed,original)
  await sync(db,account)
  assert.equal(remote.exports.size,1)
  assert.match(remote.exports.get('file0')!.text,/Nova resposta/)
  remote.exports.get('file0')!.text='edited'
  await sync(db,account)
  assert.equal(remote.exports.get('file0')!.text,'edited')
  assert.equal(remote.exports.size,2)
  remote.shared=true
  assert.match((await sync(db,account)).warning,/privada/)
  assert.equal(remote.edits,3)
})

test('Um arquivo com senha não é regravado pelo login simplificado e a exportação é opcional',async t=>{
  const remote=simulate(t)
  const account=await connect(credentials())
  const db=await device()
  await db.save(sample())
  await sync(db,account)
  await assert.rejects(connect({...credentials(),pass:''}),/senha extra/)
  assert.equal(remote.puts,2)
  assert.equal(remote.folder,false)
})

test('Título, favorito, transcrições e custos de voz chegam ao outro dispositivo',async t=>{
  simulate(t)
  const a=await device(),b=await device()
  const account=await connect(credentials())
  const row=sample()
  row.chat.turns[0].voiceSession='test'
  row.chat.expenses=[{model:'whisper-1',finishedAt:123,usage:(await import('../../shared/media.ts')).timed(10)}]
  await a.save(row)
  const id=row.chat.id
  await a.organize({...await a.card(id),name:'Projeto',starred:true})
  await sync(a,account)
  await sync(b,await connect(credentials()))
  assert.equal((await b.recent())[0].starred,true)
  assert.deepEqual((await b.read(id))!.chat,{...row.chat,name:'Projeto',starred:true})
})
