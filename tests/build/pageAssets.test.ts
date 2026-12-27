import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { pagesTarget,planAssets } from '../../scripts/pageAssets.ts'

test('A compilação experimental nunca usa a pasta pública do canal estável',()=>{
  const root=join(tmpdir(),'lume-site')
  assert.equal(pagesTarget(root,'1.22.1'),join(root,'docs'))
  assert.equal(pagesTarget(root,'1.23.0-rc.1'),join(root,'.cache','preview-pages'))
  assert.throws(()=>pagesTarget(root,'../docs'),/version/i)
})

function fixture(t:TestContext) {
  const docs=mkdtempSync(join(tmpdir(),'lume pages-'))
  t.after(()=>rmSync(docs,{recursive:true,force:true}))
  mkdirSync(join(docs,'assets'))
  const path=(name:string)=>join(docs,name)
  const publish=(...names:string[])=>{
    const finish=planAssets(docs,names)
    for(const name of names)writeFileSync(path(name),name)
    finish()
  }
  return {docs,path,publish}
}

test('Pages mantém a geração anterior, recursos compartilhados e arquivos avulsos ao recompilar',t=>{
  const {path,publish}=fixture(t)
  const a='index-aaaaaaaa.js', b='assets/index-bbbbbbbb.js', c='assets/index-cccccccc.js'
  const shared='assets/search-abcdefgh.wasm'
  writeFileSync(path('custom-abcdefgh.js'),'manual')
  publish(a,shared)
  publish(b,shared)
  const inventory=readFileSync(path('assets.json'),'utf8')
  publish(shared,b)
  assert.equal(readFileSync(path('assets.json'),'utf8'),inventory)
  assert.ok(existsSync(path(a)))
  publish(c)
  assert.ok(!existsSync(path(a)))
  for (const name of [b,c,shared,'custom-abcdefgh.js'])assert.ok(existsSync(path(name)))
  publish('assets/index-dddddddd.js')
  assert.ok(!existsSync(path(shared)))
})

test('Pages interrompe a limpeza se a saída estiver incompleta ou se o inventário contiver caminhos externos',t=>{
  const {docs,path,publish}=fixture(t)
  publish('index-aaaaaaaa.js')
  publish('index-bbbbbbbb.js')
  const inventory=readFileSync(path('assets.json'),'utf8')
  assert.throws(()=>planAssets(docs,[]),/entry/)
  const finish=planAssets(docs,['assets/index-cccccccc.js'])
  assert.throws(finish,/ENOENT|Missing Pages resource/)
  assert.equal(readFileSync(path('assets.json'),'utf8'),inventory)
  assert.ok(existsSync(path('index-aaaaaaaa.js')))
  for(const name of ['../index-aaaaaaaa.js','assets/../../file.js','index.html','C:/x-aaaaaaaa.js']){
    writeFileSync(path('assets.json'),JSON.stringify({current:[],previous:[name]}))
    assert.throws(()=>planAssets(docs,['index-cccccccc.js']),/Invalid Pages asset list/)
  }
})
