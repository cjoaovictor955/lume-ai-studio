import test from 'node:test'
import assert from 'node:assert/strict'
import { latestRelease,newerRelease,version } from '../src/updates.ts'

function release(tag='v1.10.0',name='Lume.apk') {
  return {draft:false,prerelease:false,tag_name:tag,assets:[{name,size:123,digest:'sha256:'+'a'.repeat(64),
    browser_download_url:'https://github.com/cjoaovictor955/lume-ai-studio/releases/download/'+tag+'/'+name}]}
}
test('Atualização só aceita versões estáveis posteriores para a plataforma correta',()=>{
  assert.equal(newerRelease(release('v'+version),false),undefined)
  assert.equal(newerRelease(release('v1.0.99'),false),undefined)
  assert.equal(newerRelease(release(),false)?.version,'1.10.0')
  assert.equal(newerRelease(release('v2.0.0','Lume.exe'),true)?.hash,'a'.repeat(64))
  assert.throws(()=>newerRelease(release(),true))
  assert.throws(()=>newerRelease({...release(),draft:true},false))
  assert.throws(()=>newerRelease({...release(),prerelease:true},false))
  assert.throws(()=>newerRelease(release('v2.0.0/../foo'),false))
})
test('Rejeita URL externa, tamanho acima do limite e digest inválido',()=>{
  for(const change of [{browser_download_url:'https://example.org/Lume.apk'},{size:999999999},{digest:'sha256:bad'}]){
    const value=release()
    Object.assign(value.assets[0],change)
    assert.throws(()=>newerRelease(value,false))
  }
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
