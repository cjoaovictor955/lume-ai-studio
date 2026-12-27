import test from 'node:test'
import assert from 'node:assert/strict'
import { checkDue,latestRelease,minute,newerRelease,siteUpdate,version } from '../../src/platform/updates.ts'

const [major,minor]=version.split('.').map(Number)
const nextMinor=major+'.'+(minor+1)+'.0'
const nextMajor=(major+1)+'.0.0'
function release(tag='v'+nextMinor,name='Lume.apk') {
  return {draft:false,prerelease:false,tag_name:tag,assets:[{name,size:123,digest:'sha256:'+'a'.repeat(64),
    browser_download_url:'https://github.com/cjoaovictor955/lume-ai-studio/releases/download/'+tag+'/'+name}]}
}
test('Atualização só aceita versões estáveis posteriores para a plataforma correta',()=>{
  assert.equal(newerRelease(release('v'+version),false),undefined)
  assert.equal(newerRelease(release('v1.0.99'),false),undefined)
  assert.equal(newerRelease(release('v1.9.99'),false),undefined)
  assert.equal(newerRelease(release(),false)?.version,nextMinor)
  assert.equal(newerRelease(release('v'+nextMajor,'Lume.exe'),true)?.hash,'a'.repeat(64))
  assert.throws(()=>newerRelease(release(),true))
  assert.throws(()=>newerRelease({...release(),draft:true},false))
  assert.throws(()=>newerRelease({...release(),prerelease:true},false))
  assert.throws(()=>newerRelease(release('v2.0.0/../foo'),false))
})
test('Rejeita URL externa, tamanho acima do limite e digest inválido',()=>{
  for(const change of [{browser_download_url:'https://example.org/Lume.apk'},{size:999999999},{size:'1'},{size:1.1},{digest:'sha256:bad'}]){
    const value=release()
    Object.assign(value.assets[0],change)
    assert.throws(()=>newerRelease(value,false))
  }
})
test('Escolhe a plataforma entre pacotes mistos e recusa arquivos ambíguos',()=>{
  const value=release()
  value.assets.push(release(undefined,'Lume.exe').assets[0])
  assert.ok(newerRelease(value,true)?.url.endsWith('/Lume.exe'))
  assert.ok(newerRelease(value,false)?.url.endsWith('/Lume.apk'))
  value.assets.push({...value.assets[0],size:700})
  assert.throws(()=>newerRelease(value,false),/inválido/)
  assert.ok(newerRelease(value,true))
})
test('Verificação periódica, retorno ao app, relógio alterado e primeiro uso',()=>{
  const start=10*minute
  assert.equal(checkDue(0,start,false),true)
  assert.equal(checkDue(start,start-1,false),true)
  assert.equal(checkDue(start,start+minute-1,true),false)
  assert.equal(checkDue(start,start+minute,true),true)
  assert.equal(checkDue(start,start+4*minute,false),false)
  assert.equal(checkDue(start,start+5*minute,false),true)
})
test('Falhas temporárias têm novas tentativas progressivas sem consultas a cada foco',()=>{
  for(const [i,minutes] of [1,2,4,5,5].entries()){
    const due=10+minutes*minute
    assert.equal(checkDue(10,due-1,true,i+1),false)
    assert.equal(checkDue(10,due,false,i+1),true)
  }
})
test('Site só recarrega a origem atual e ignora URLs remotas do manifesto',async t=>{
  let next=nextMajor
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    assert.equal(url,'./version.json')
    assert.equal(init.credentials,'omit')
    assert.equal(init.cache,'no-store')
    return Response.json({version:next,url:'https://example.org/'})
  })
  Object.defineProperty(globalThis,'location',{configurable:true,value:{href:'https://localhost/site/?v=1.0.0#chat'}})
  try {
    assert.equal((await siteUpdate())?.url,'https://localhost/site/?v='+nextMajor+'#chat')
    next=version
    assert.equal(await siteUpdate(),undefined)
    next='2.0.1?bad'
    await assert.rejects(siteUpdate(),/inválida/)
  } finally {Reflect.deleteProperty(globalThis,'location')}
})
test('A consulta pública ao GitHub não usa tokens ou cookies e trata indisponibilidade',async t=>{
  const mock=t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    assert.equal(url,'https://api.github.com/repos/cjoaovictor955/lume-ai-studio/releases/latest')
    assert.equal(init.credentials,'omit')
    assert.equal(init.redirect,'error')
    assert.equal(init.headers,undefined)
    return new Response('',{status:503})
  })
  await assert.rejects(latestRelease(false),/GitHub/)
  assert.equal(mock.mock.callCount(),1)
})
