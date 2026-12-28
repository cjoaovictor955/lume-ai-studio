import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { site, webLogin, webEnabled, loadGoogle } from '../../src/account/googleWeb.ts'
import { driveSession } from '../../src/account/driveSession.ts'
import { IDBFactory } from 'fake-indexeddb'
import {persist,rotateLogin,unlock} from '../../src/account/vault.ts'
import { login, renew } from '../../src/account/oauth.ts'

const privateScope='https://www.googleapis.com/auth/drive.appdata'
const fileScope='https://www.googleapis.com/auth/drive.file'
const grant={token_type:'Bearer',access_token:'test-fixture',expires_in:'3600',scope:privateScope+' '+fileScope}
type Config={
  client_id:string,scope:string,include_granted_scopes:boolean,prompt:string
  callback:(data:unknown)=>void,error_callback:(error:{type:string})=>void
}
function browser(t:TestContext,respond:(c:Config)=>void) {
  const url=new URL(site)
  const win=Object.assign(new EventTarget(),{google:{accounts:{oauth2:{initTokenClient:(c:Config)=>({requestAccessToken:()=>respond(c)})}}}})
  Object.defineProperty(globalThis,'window',{value:win,configurable:true})
  Object.defineProperty(globalThis,'location',{value:url,configurable:true})
  t.after(()=>{Reflect.deleteProperty(globalThis,'location');Reflect.deleteProperty(globalThis,'window')})
  return url
}
function webSession(t:TestContext) {
  const popup=t.mock.fn((c:Config)=>c.callback(grant))
  t.after(()=>session.dispose())
  browser(t,popup)
  const page=Object.assign(new EventTarget(),{hidden:true})
  class Key extends Event {key='Enter';repeat=false}
  Object.defineProperties(globalThis,{
    indexedDB:{value:new IDBFactory(),configurable:true},document:{value:page,configurable:true},
    KeyboardEvent:{value:Key,configurable:true}
  })
  Object.defineProperty(navigator,'onLine',{value:true,configurable:true})
  const account={id:'42',email:'fixture@example.org',token:'expired',web:true,expires:0,pass:''}
  const ready=t.mock.fn(),required=t.mock.fn()
  const session=driveSession(account,ready,required)
  page.hidden=false
  t.after(()=>{
    for(const key of ['document','indexedDB','KeyboardEvent'])Reflect.deleteProperty(globalThis,key)
    Reflect.deleteProperty(navigator,'onLine')
  })
  return {account,session,popup,ready,required}
}
test('Reabrir o site, clicar em chats e pressionar Enter não iniciam OAuth com a sessão expirada',async t=>{
  const {account,session,popup,ready,required}=webSession(t)
  const network=t.mock.method(globalThis,'fetch',async()=>{throw Error('Rede inesperada')})
  await persist('history-sync',JSON.stringify(account))
  await session.restore()
  for(const event of [new Event('click'),new KeyboardEvent('keydown'),new Event('click')]){
    window.dispatchEvent(Object.defineProperty(event,'isTrusted',{value:true}))
  }
  assert.equal(popup.mock.callCount(),0)
  assert.equal(required.mock.callCount(),1)
  assert.equal(ready.mock.callCount(),0)
  assert.equal(network.mock.callCount(),0)
  assert.equal(account.token,'expired')
})
test('Aba reutiliza uma sessão válida da mesma conta uma única vez após conferir a identidade',async t=>{
  const {account,session,popup,ready,required}=webSession(t)
  const network=t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    assert.match(url,/\/about\?fields=user/)
    assert.equal(new Headers(init.headers).get('Authorization'),'Bearer newer')
    return Response.json({user:{permissionId:'42',emailAddress:account.email}})
  })
  const newer={...account,token:'newer',expires:Date.now()+60000}
  await persist('history-sync',JSON.stringify(newer))
  await Promise.all([session.restore(),session.restore()])
  await session.restore()
  assert.deepEqual(account,newer)
  assert.equal(ready.mock.callCount(),1)
  assert.equal(required.mock.callCount(),0)
  assert.equal(network.mock.callCount(),1)
  assert.equal(popup.mock.callCount(),0)
})
test('Uma conta diferente, uma credencial rejeitada ou uma sessão removida não reiniciam a sincronização',async t=>{
  const {account,session,popup,ready,required}=webSession(t)
  const newer={...account,token:'newer',expires:Date.now()+60000}
  const network=t.mock.method(globalThis,'fetch',async()=>{
    await persist('history-sync')
    return Response.json({user:{permissionId:'42'}})
  })
  for(const cached of [{...newer,id:'43'},{...newer,token:account.token},newer]){
    await persist('history-sync',JSON.stringify(cached))
    await session.restore()
  }
  assert.equal(network.mock.callCount(),1)
  assert.equal(ready.mock.callCount(),0)
  assert.ok(required.mock.callCount()>0)
  assert.equal(popup.mock.callCount(),0)
  assert.equal(account.token,'expired')
})
test('Google web limita a origem, a pasta e as permissões. A sessão expirada exige um gesto.',async t=>{
  let requests=0
  const url=browser(t,c=>{
    requests++
    assert.match(c.client_id,/\.apps\.googleusercontent\.com$/)
    assert.equal(c.scope,grant.scope)
    assert.equal(c.include_granted_scopes,false)
    assert.equal(c.prompt,'select_account')
    c.callback(grant)
  })
  const session=await login()
  assert.equal(session.web,true)
  assert.equal(session.token,grant.access_token)
  assert.ok(session.expires>Date.now())
  session.expires=0
  await assert.rejects(renew(session),/expirou/)
  url.pathname='/outro-site/'
  assert.equal(webEnabled(),false)
  await assert.rejects(webLogin(),/Não foi possível carregar/)
  url.pathname='/lume-ai-studio/'
  url.hostname='untrusted.invalid'
  await assert.rejects(loadGoogle(),/publicada/)
  assert.equal(requests,1)
})

test('Google web não aceita permissão parcial, resposta inválida, cancelamento ou popup bloqueado',async t=>{
  let respond=(c:Config)=>c.callback({...grant,scope:privateScope})
  browser(t,c=>respond(c))
  const calls=t.mock.method(globalThis,'fetch',async()=>{throw Error('Não deveria acessar o Drive')})
  for(const patch of [{scope:privateScope},{scope:fileScope},{expires_in:'0'},{token_type:'other'},{error:'access_denied'}]) {
    respond=c=>c.callback({...grant,...patch})
    await assert.rejects(login(),/permissões/)
  }
  respond=c=>c.error_callback({type:'popup_closed'})
  await assert.rejects(login(),/cancelado/)
  respond=c=>c.error_callback({type:'popup_failed_to_open'})
  await assert.rejects(login(),/pop-ups/)
  assert.equal(calls.mock.callCount(),0)
})

test('Renovação atrasada não restaura login removido nem substitui outra conta',async t=>{
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  t.after(()=>{Reflect.deleteProperty(globalThis,'indexedDB')})
  await persist('history-sync','a')
  assert.equal(await rotateLogin('a','b'),true)
  assert.equal(await unlock('history-sync'),'b')
  assert.equal(await rotateLogin('a','c'),false)
  assert.equal(await unlock('history-sync'),'b')
  await persist('history-sync')
  assert.equal(await rotateLogin('b','c'),false)
  assert.equal(await unlock('history-sync'),undefined)
})
test('Falha na autorização explícita não tenta outro login',async t=>{
  let attempts=0
  browser(t,c=>{attempts++;c.callback({error:'interaction_required'})})
  await assert.rejects(login(),/permissões/)
  assert.equal(attempts,1)
})
