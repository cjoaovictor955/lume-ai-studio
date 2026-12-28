import {test,afterEach,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {gzipSync} from 'node:zlib'
import {IDBFactory} from 'fake-indexeddb'
import {connect,copyLocalHistory,remoteChanged,sync} from '../../src/account/sync.ts'
import {decompress} from '../../src/account/syncHistory.ts'
import {conversation,newAnswer} from '../../src/chat/chat.ts'
import {empty,openWorkspace} from '../../src/history/workspace.ts'
import {activateDesk,readDesk,writeDesk,type Desk} from '../../src/studio/desks.ts'
import {member} from '../../src/studio/team.ts'
import {getModel,withModel} from '../../shared/models.ts'

const suffix='.42',work='[".42","work","p"]',code='[".42","code","p"]'
const names=new Map([['lume-v1.enc','history'],['lume-profile-1.enc','profile'],['lume-desks-1.enc','desks']])
const globals=['indexedDB','localStorage'].map(key=>({key,prior:Object.getOwnPropertyDescriptor(globalThis,key)}))
afterEach(()=>{
  for(const {key,prior} of globals){
    if(prior)Object.defineProperty(globalThis,key,prior)
    else Reflect.deleteProperty(globalThis,key)
  }
})

function drive(t:TestContext){
  const files=new Map<string,{content:Blob,version:number}>()
  const state={files,reads:0,conflict:false,unavailable:false,onPatch:async()=>{}}
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    const {pathname,searchParams}=new URL(url)
    const id=pathname.split('/').at(-1)!
    assert.equal(init.credentials,'omit')
    if(id==='about')return Response.json({user:{permissionId:'42'}})
    if(id==='files'&&init.method==='POST'){
      const body=init.body
      assert.ok(body instanceof Blob)
      const bytes=Buffer.from(await body.arrayBuffer())
      const meta=JSON.parse(bytes.toString().split('\r\n\r\n')[1].split('\r\n')[0])
      assert.deepEqual(meta.parents,['appDataFolder'])
      const key=names.get(meta.name)
      assert.ok(key&&!files.has(key))
      const boundary=body.type.split('boundary=')[1]
      const content=body.slice(bytes.indexOf('application/octet-stream\r\n\r\n')+28,bytes.indexOf('\r\n--'+boundary+'--'))
      files.set(key,{content,version:1})
      return Response.json({id:key})
    }
    if(id==='files'){
      assert.equal(searchParams.get('spaces'),'appDataFolder')
      const key=names.get(searchParams.get('q')!.split("'")[1])
      assert.ok(key)
      const f=files.get(key)
      return Response.json({files:f?[{id:key,size:f.content.size,version:String(f.version)}]:[]})
    }
    const file=files.get(id)
    assert.ok(file)
    if(id==='desks'&&state.unavailable)return new Response('',{status:503})
    const etag='v'+file.version
    if(init.method==='PATCH'){
      assert.equal(new Headers(init.headers).get('If-Match'),etag)
      if(id==='desks'&&state.conflict)return new Response('',{status:412})
      if(id==='desks')await state.onPatch()
      assert.ok(init.body instanceof Blob)
      file.content=init.body
      file.version++
      return Response.json({id})
    }
    assert.equal(searchParams.get('alt'),'media')
    state.reads++
    return new Response(file.content,{headers:{ETag:etag}})
  })
  return state
}

async function device(pass=''){
  const map=new Map<string,string>()
  const store={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>map.set(k,v)}
  const data=new IDBFactory()
  function use(){
    Object.defineProperties(globalThis,{
      indexedDB:{value:data,configurable:true},localStorage:{value:store,configurable:true}
    })
  }
  use()
  const db=await openWorkspace(()=>assert.fail('blocked'),suffix)
  const account=await connect({pass,token:'fixture',expires:Date.now()+600000,id:''})
  return {account,db,store,use,run(){use();return sync(db,account,store)}}
}

function desk(task:string):Desk{
  const agent=member('Revisor',withModel(getModel('gpt-6.3-astra')))
  agent.skills=['revisao']
  agent.mission='Confira os testes'
  return {task,notes:true,tasks:[{id:'item',text:'Revisar',done:true}],excerpts:['src/test.ts'],
    team:{members:[agent],strategy:1,rounds:1,parallel:1,cap:1},
    history:[{task,created:123,rows:[{name:'Revisor',model:'Astra',text:'ok',round:1,calls:1,
      status:'done',events:['Consulta'],input:15,output:5,cached:4,measured:1}]}]}
}

test('Drive leva projetos, equipes, tarefas e relatórios nos dois sentidos e detecta edições só de Code',async t=>{
  const remote=drive(t),pc=await device(),phone=await device()
  pc.use()
  const folder='lume.folders.1'+suffix
  pc.store.setItem(folder,JSON.stringify([{id:'p',name:'Projeto',project:{notes:'Teste',vcs:''}}]))
  const first=desk('Planejar'),second=desk('Revisar')
  const extra=structuredClone(first)
  Object.assign(extra.team.members[0].settings,{apiKey:'campo-privado',permissions:['apenas-local']})
  await writeDesk(work,extra)
  await writeDesk(code,second)
  await writeDesk('[".43","work","p"]',desk('Outra conta'))
  await writeDesk('["","work","p"]',desk('Sem login'))
  assert.equal((await pc.run()).warning,'')
  const data=remote.files.get('desks')!
  const plain=JSON.stringify(await decompress(await data.content.slice(12).arrayBuffer()))
  assert.doesNotMatch(plain,/Outra conta|Sem login|campo-privado|apenas-local/)
  const result=await phone.run()
  assert.equal(result.warning,'')
  assert.equal(result.deskImports,2)
  assert.equal(phone.store.getItem(folder),pc.store.getItem(folder))
  assert.deepEqual((await readDesk(work))?.data,JSON.parse(JSON.stringify(first)))
  const loaded=(await readDesk(code))!
  assert.deepEqual(loaded.data,JSON.parse(JSON.stringify(second)))
  assert.equal((await pc.run()).deskImports,0)
  const reads=remote.reads
  assert.equal(await remoteChanged(pc.account),false)
  assert.equal(remote.reads,reads)
  phone.use()
  await writeDesk(code,{...loaded.data,task:'Atualizado'},loaded.revision)
  assert.equal((await phone.run()).warning,'')
  assert.equal(await remoteChanged(pc.account),true)
  assert.equal((await pc.run()).deskImports,1)
  assert.equal((await readDesk(code))?.data.task,'Atualizado')
  assert.equal((await readDesk(work))?.data.task,'Planejar')
  assert.equal(data.version,2)
})

test('Conflitos remotos ou falhas de rede preservam edições, histórico e a versão do outro aparelho',async t=>{
  const remote=drive(t),a=await device(),b=await device()
  a.use()
  const rev=await writeDesk(work,desk('Original'))
  await a.run()
  await b.run()
  await writeDesk(work,desk('B'),(await readDesk(work))!.revision)
  a.use()
  await writeDesk(work,desk('A'),rev)
  await a.run()
  const file=remote.files.get('desks')!,before=file.content
  remote.conflict=true
  assert.match((await b.run()).warning,/Work e Code.*outra alteração/)
  assert.equal(file.content,before)
  assert.equal((await readDesk(work))?.data.task,'B')
  assert.equal(await remoteChanged(b.account),true)
  remote.conflict=false
  const merged=await b.run()
  assert.equal(merged.copies,1)
  assert.equal(merged.warning,'')
  const both=JSON.stringify(await decompress(await file.content.slice(12).arrayBuffer()))
  assert.match(both,/"task":"A"/)
  assert.match(both,/"task":"B"/)
  const chat=conversation(withModel(getModel()))
  chat.turns.push({prompt:{role:'user',text:'Teste'},answer:{...newAnswer(chat.settings.model),text:'Concluído'}})
  await b.db.save(empty(chat))
  remote.unavailable=true
  assert.match((await b.run()).warning,/Work e Code/)
  assert.match((await a.run()).warning,/Work e Code/)
  assert.deepEqual((await a.db.read(chat.id))?.chat,chat)
  remote.unavailable=false
  assert.equal((await a.run()).warning,'')
  const version=file.version
  file.content=new Blob(['LUME-GZIP-1\n',new Uint8Array(gzipSync(JSON.stringify({version:2,entries:[]})))])
  const another={...chat,id:crypto.randomUUID()}
  await b.db.save(empty(another))
  assert.match((await b.run()).warning,/Work e Code/)
  assert.match((await a.run()).warning,/Work e Code/)
  assert.deepEqual((await a.db.read(another.id))?.chat,another)
  assert.equal(file.version,version)
  const local=await readDesk(work)
  remote.files.delete('desks')
  assert.match((await a.run()).warning,/removido/)
  assert.equal(remote.files.has('desks'),false)
  assert.deepEqual(await readDesk(work),local)
})

test('Uma mesa ocupada não impede a outra de chegar e a consulta seguinte retoma a importação',async t=>{
  drive(t)
  const pc=await device(),phone=await device()
  pc.use()
  await writeDesk(work,desk('Work remoto'))
  await writeDesk(code,desk('Code remoto'))
  assert.equal((await pc.run()).warning,'')
  const release=activateDesk(work,()=>true)
  try{
    const result=await phone.run()
    assert.equal((await readDesk(code))?.data.task,'Code remoto')
    assert.equal(await readDesk(work),undefined)
    assert.equal(result.deskImports,1)
    assert.match(result.warning,/Work/)
    assert.equal(await remoteChanged(phone.account),true)
  }finally{release()}
  assert.equal((await phone.run()).deskImports,1)
  assert.equal((await readDesk(work))?.data.task,'Work remoto')
  assert.equal(await remoteChanged(phone.account),false)
})

test('Uma gravação durante o envio invalida o commit e a próxima sincronização preserva ambas as versões',async t=>{
  const remote=drive(t),pc=await device()
  const v1=await writeDesk(code,desk('Inicial'))
  await pc.run()
  const v2=await writeDesk(code,desk('Enviada'),v1)
  remote.onPatch=async()=>{await writeDesk(code,desk('Mais recente'),v2)}
  assert.match((await pc.run()).warning,/Work e Code/)
  assert.equal((await readDesk(code))?.data.task,'Mais recente')
  assert.equal(await remoteChanged(pc.account),true)
  remote.onPatch=async()=>{}
  assert.equal((await pc.run()).warning,'')
  const file=remote.files.get('desks')!
  const plain=JSON.stringify(await decompress(await file.content.slice(12).arrayBuffer()))
  assert.match(plain,/"task":"Enviada"/)
  assert.match(plain,/"task":"Mais recente"/)
})

test('Importação explícita copia o perfil sem login e usa a senha extra também em Work e Code',async t=>{
  const remote=drive(t),a=await device('senha extra para teste')
  const local=await openWorkspace(()=>assert.fail('blocked'))
  await writeDesk('["","work","p"]',desk('Local'))
  await copyLocalHistory(a.account,local,a.db)
  assert.equal((await readDesk(work))?.data.task,'Local')
  assert.equal((await a.run()).warning,'')
  assert.notEqual(await remote.files.get('desks')!.content.slice(0,12).text(),'LUME-GZIP-1\n')
  const b=await device(a.account.pass)
  assert.equal((await b.run()).warning,'')
  assert.equal((await readDesk(work))?.data.task,'Local')
})
