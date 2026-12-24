import {test} from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {documentFile} from '../../src/vcs/extensions.ts'
import {probeDocuments,termsFor} from '../../src/vcs/vcsSearch.ts'

test('Consulta local reúne salvos e pendentes sem persistir, enviar ou alterar arquivos',async t=>{
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  t.after(()=>Reflect.deleteProperty(globalThis,'indexedDB'))
  const network=t.mock.method(globalThis,'fetch',()=>{throw Error('rede inesperada')})
  const saved=new File(['x'.repeat(10000)+' histórico'],'dados.txt')
  await documentFile('.a','saved',saved)
  await documentFile('.b','missing',saved)
  const pending=new Map([
    ['new',new File(['Histórico do coração'],'novo.md')],
    ['img',new File(['…'],'img.webp')],
    ['broken',new File(['\0'],'bad.txt')],
  ])
  const docs=[...Array.from(pending,([id,file])=>({id,name:file.name})),
    {id:'missing',name:'outro.txt'},{id:'saved',name:saved.name}]
  const progress:number[]=[]
  const results=await probeDocuments('.a',docs,pending,'historico coração',new AbortController().signal,i=>progress.push(i))
  assert.equal(results.missing,1)
  assert.equal(results.images,1)
  assert.equal(results.failed,1)
  assert.equal(results.matches,2)
  assert.deepEqual(results.hits.map(h=>[h.name,h.score]),[['novo.md',2],['dados.txt',1]])
  assert.deepEqual(progress,[1,2,3,4,5])
  assert.equal(await documentFile('.a','new'),undefined)
  assert.equal(network.mock.callCount(),0)
})

test('A busca limita a lista, promove o melhor arquivo tardio e respeita cancelamento',async()=>{
  assert.deepEqual(termsFor('ô o   … '),[])
  assert.deepEqual(termsFor('Ação ACÃO uma'),['acao','uma'])
  const pending=new Map(Array.from({length:12},(_,i)=>[String(i),new File([i===11?'ação teste':'ação'],i+'.txt')]))
  const docs=Array.from(pending,([id,file])=>({id,name:file.name}))
  const stop=new AbortController()
  const result=await probeDocuments('',docs,pending,'ação teste',stop.signal,()=>{})
  assert.equal(result.matches,12)
  assert.equal(result.hits.length,8)
  assert.equal(result.hits[0].name,'11.txt')
  const steps:number[]=[]
  await assert.rejects(probeDocuments('',docs,pending,'teste',stop.signal,i=>{steps.push(i);stop.abort()}),{name:'AbortError'})
  assert.deepEqual(steps,[1])
})
