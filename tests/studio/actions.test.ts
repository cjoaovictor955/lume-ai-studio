import test from 'node:test'
import assert from 'node:assert/strict'
import {actionPrompt,commands,currentProposals,projectRequest} from '../../src/studio/actions.ts'
import type {Report} from '../../src/studio/team.ts'

const block=(value:unknown)=>['```lume-action',typeof value==='string'?value:JSON.stringify(value),'```'].join('\n')
const run={op:'run',profile:'node-test'} as const
function report(...texts:string[]):Report{
  return {created:1,task:'testar',rows:texts.map(text=>({
    name:'Testes',model:'modelo',round:1,text,calls:1,events:[],status:'done',input:0,output:0,cached:0,measured:0
  }))}
}
function read(text:string){
  const result=report(text)
  return currentProposals(result)(result,0)
}

test('propostas exigem o objeto original, resposta concluída e texto inalterado',()=>{
  const result=report(block(run),block(run),block(run))
  result.rows[1].status='error'
  result.rows[2].status='running'
  const preview=currentProposals(result)
  assert.deepEqual(preview(result,0)?.actions,[run])
  assert.equal(preview(result,1),undefined)
  assert.equal(preview(result,2),undefined)
  assert.equal(preview(structuredClone(result),0),undefined)
  assert.equal(preview(JSON.parse(JSON.stringify(result)),0),undefined)
  result.rows[0].text+=' '
  assert.equal(preview(result,0),undefined)
})

test('interpreta somente blocos completos e explícitos e preserva aspas e quebras',()=>{
  const create={op:'create',path:'src/ação.js',after:'const valor = "ç"\r\n'}
  const replace={op:'replace',path:create.path,before:create.after,after:'const valor = "\\\\"\r\n'}
  const input=['````md',block(run),'````',JSON.stringify(run),block(run).replace('lume-action','json'),block(create),block(replace)]
  assert.deepEqual(read(input.join('\r\n'))?.actions,[create,replace])
  assert.deepEqual(read(block(run).slice(0,-3))?.actions,[])
  for(const profile of Object.keys(commands)){
    assert.ok(actionPrompt.includes(profile))
    const action={...run,profile}
    assert.deepEqual(read(block(action))?.actions,[action])
  }
})

test('rejeita campos extras, repetidos, caminhos externos, caracteres ocultos e limites excedidos',()=>{
  const edit={op:'create',path:'app.ts',after:'ok'}
  for(const invalid of [null,[],[run],'bad','{"op":"run","profile":"npm-test","profile":"node-test"}',
    '{"op":"run","profile":"npm-test","pr\\u006ffile":"node-test"}',
    {...run,args:[]},{...run,profile:'toString'},{...run,profile:'shell'}, {...run,root:'C:/'},
    {...edit,op:'replace',before:''},{...edit,before:'old'},{...edit,op:'replace',before:'ok'},
    ...['../x.ts','C:/x.ts','src//x.ts','a.txt:stream','/x.ts','foo\\bar','.git/x.ts','NUL.js','src/a\u202eb.ts'].map(path=>({...edit,path})),
    ...['a\rb','a\0b','a\u200bb','a\u202eb','x'.repeat(1801),'\n'.repeat(28)].map(after=>({...edit,after})),
    ' '.repeat(32768)+JSON.stringify(run)]){
    const parsed=read(block(invalid))
    assert.deepEqual(parsed?.actions,[])
    assert.equal(parsed?.omitted,true)
  }
})

test('uma cerca recuada dentro de um exemplo não libera propostas internas',()=>{
  const example=['~~~~md','    ~~~~',block(run),'~~~~'].join('\n')
  assert.deepEqual(read(example)?.actions,[])
  const edit={op:'create',path:'src/a.rs',after:'ação 🦀'}
  assert.deepEqual(read(['🦀 texto',example,block(edit)].join('\r\n'))?.actions,[edit])
  assert.deepEqual(read(block({...edit,after:'\ud800'}))?.actions,[])
})

test('limita propostas por resposta e por execução e evita processar respostas enormes',()=>{
  const many=Array(5).fill(block(run)).join('\n')
  const result=report(many,many,many,many)
  const preview=currentProposals(result)
  assert.deepEqual(result.rows.map((_,i)=>preview(result,i)?.actions.length),[4,4,4,0])
  assert.equal(preview(result,0)?.omitted,true)
  assert.equal(preview(result,3)?.omitted,true)
  assert.deepEqual(read('x'.repeat(262144)+'\n'+block(run))?.actions,[])
})

test('conta unidades UTF-16 e linhas dos dois trechos e recusa substitutos isolados do texto original',()=>{
  const edit={op:'replace',path:'🦀'.repeat(110),before:'🦀'.repeat(899),after:'🦀'}
  const lines={...edit,before:'\n'.repeat(26),after:'x'}
  for(const action of [edit,lines])assert.deepEqual(read(block(action))?.actions,[action])
  for(const action of [{...edit,path:edit.path+'x'},{...edit,after:'🦀x'},{...lines,after:'x\n'}]){
    assert.equal(read(block(action))?.omitted,true)
  }
  const raw=block('{"op":"create","path":"src/a.ts","after":"\ud800"}')
  const parsed=read(['🦀',raw,block(run)].join('\r\n'))
  assert.deepEqual(parsed?.actions,[run])
  assert.equal(parsed?.omitted,true)
})

function mock(){
  const listeners=new Set<(event:MessageEvent)=>void>()
  const sent:string[]=[]
  const webview={
    postMessage:(text:string)=>sent.push(text),
    addEventListener:(_:string,callback:(event:MessageEvent)=>void)=>listeners.add(callback),
    removeEventListener:(_:string,callback:(event:MessageEvent)=>void)=>listeners.delete(callback)
  }
  function receive(data:string){
    for(const fn of listeners)fn(new MessageEvent('message',{data}))
  }
  const prefix=()=>sent.at(-1)!.split(':',2).join(':')+':'
  return {listeners,sent,host:{location:{origin:'https://lume.invalid'},chrome:{webview}},receive,prefix}
}

test('a ponte exige a origem local e só atende à solicitação correspondente',async()=>{
  const {host,sent,receive,listeners,prefix}=mock()
  assert.equal((await projectRequest('ping',{...host,location:{origin:'https://lume.invalid.example'}})).ok,false)
  assert.equal((await projectRequest('ping',{location:host.location})).ok,false)
  assert.equal(sent.length,0)
  const pick=projectRequest('pick',host)
  const previous=prefix()
  assert.match(sent[0],/^pc:[a-f0-9-]{36}:pick$/)
  receive(previous+'{"ok":true,"folder":"demo"}')
  assert.equal((await pick).folder,'demo')
  const request=projectRequest(run,host)
  assert.notEqual(prefix(),previous)
  assert.equal(sent[1],prefix()+JSON.stringify(run))
  receive(previous+'{"ok":true}')
  receive('team:progress:1:1')
  assert.equal(listeners.size,1)
  receive(prefix()+'{"ok":false,"message":"failure","output":"bad","exitCode":1,"truncated":true}')
  const result=await request
  assert.equal(result.ok,false)
  assert.equal(result.output,'bad')
  assert.equal(result.exitCode,1)
  assert.equal(result.truncated,true)
  assert.equal(listeners.size,0)
})

test('cancelamento, resposta malformada, ponte desconectada e timeout não repetem ações',async()=>{
  const {host,sent,receive,listeners,prefix}=mock()
  for(const raw of ['[]','bad','{"ok":true,"message":"ok","output":{}}','{"ok":true,"message":"ok","exitCode":"0"}']){
    const pending=projectRequest(run,host)
    receive(prefix()+raw)
    assert.equal((await pending).error,'invalid')
  }
  const cancelled=projectRequest('pick',host)
  receive(prefix()+'{"ok":false,"error":"cancelled"}')
  assert.equal((await cancelled).error,'cancelled')
  const before=sent.length
  assert.equal((await projectRequest(run,host,5)).error,'timeout')
  receive(prefix()+'{"ok":true,"message":"late"}')
  assert.equal(sent.length,before+1)
  host.chrome.webview.postMessage=()=>{throw Error('disconnected')}
  assert.equal((await projectRequest('clear',host)).error,'unavailable')
  assert.equal(listeners.size,0)
})

test('a ponte valida a proposta antes do envio e preserva campos opcionais da resposta',async()=>{
  const {host,sent,receive,listeners,prefix}=mock()
  for(const path of ['src/Com²  .ts','secrets/a.js','x/'.repeat(32)+'a','a\udfff']){
    assert.deepEqual(await projectRequest({op:'create',path,after:'ok'},host),{ok:false,error:'invalid'})
  }
  assert.equal(sent.length,0)
  const pick=projectRequest('pick',host)
  receive(prefix()+'{"ok":true,"folder":"a\ud800"}')
  assert.deepEqual(await pick,{ok:false,error:'invalid'})
  const pending=projectRequest(run,host)
  receive(prefix()+'{"ok":true,"message":"ok","exitCode":9007199254740991}')
  assert.deepEqual(await pending,{ok:true,message:'ok',exitCode:Number.MAX_SAFE_INTEGER,
    output:undefined,backup:undefined,truncated:undefined})
  const unsafe=projectRequest(run,host)
  receive(prefix()+'{"ok":true,"message":"ok","exitCode":9007199254740992}')
  assert.deepEqual(await unsafe,{ok:false,error:'invalid'})
  assert.equal(listeners.size,0)
})
