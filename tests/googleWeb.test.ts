import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { site, webLogin, webEnabled, loadGoogle } from '../src/googleWeb.ts'
import { login, renew } from '../src/oauth.ts'

const privateScope='https://www.googleapis.com/auth/drive.appdata'
const fileScope='https://www.googleapis.com/auth/drive.file'
const grant={token_type:'Bearer',access_token:'test-fixture',expires_in:'3600',scope:privateScope+' '+fileScope}
type Config={
  client_id:string,scope:string,include_granted_scopes:boolean,prompt:string
  callback:(data:unknown)=>void,error_callback:(error:{type:string})=>void
}
function browser(t:TestContext,respond:(c:Config)=>void) {
  const url=new URL(site)
  const win={google:{accounts:{oauth2:{initTokenClient:(c:Config)=>({requestAccessToken:()=>respond(c)})}}}}
  Object.defineProperty(globalThis,'window',{value:win,configurable:true})
  Object.defineProperty(globalThis,'location',{value:url,configurable:true})
  t.after(()=>{Reflect.deleteProperty(globalThis,'location');Reflect.deleteProperty(globalThis,'window')})
  return url
}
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
