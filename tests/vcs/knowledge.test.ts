import test from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {getModel,withModel} from '../../shared/models.ts'
import {documentFile,passages} from '../../src/vcs/extensions.ts'
import {references} from '../../src/vcs/automation.ts'
import {probeDocuments,termsFor} from '../../src/vcs/vcsSearch.ts'

const signal=new AbortController().signal

test('Consulta seletiva evita arquivos sem termo completo e preserva a consulta explícita',async t=>{
  const docs=[{id:'a',name:'historico.md'},{id:'b',name:'notas.md'},{id:'c',name:'gastos.md'}]
  const vcs={id:'s',name:'Leitor',locked:false,retrieve:true,automatic:true}
  const store={getItem:()=>JSON.stringify([{...vcs,docs,matchesOnly:true,deep:true}])}
  Object.defineProperty(globalThis,'localStorage',{value:store,configurable:true})
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  t.after(()=>{
    Reflect.deleteProperty(globalThis,'localStorage')
    Reflect.deleteProperty(globalThis,'indexedDB')
  })
  for(const [i,text] of ['fotografia','Nova IA aplicada','planilha'].entries())
    await documentFile('',docs[i].id,new File([text],docs[i].name))
  const settings={...withModel(getModel()),vcs}
  const query=(term:string)=>references('',settings,term,signal)
  assert.deepEqual((await query('IA')).files.map(f=>f.name),['notas.md'])
  assert.equal((await query('semelhante')).files.length,0)
  assert.equal((await query('gastos')).files[0].data,'planilha')
  assert.equal((await references('',settings,'outro',signal,2000,10000,2,1)).files[0].data,'planilha')
})

test('Busca mantém termos que atravessam blocos exatos de leitura',async()=>{
  const file=new Blob()
  const encoder=new TextEncoder()
  file.stream=()=>new ReadableStream({
    start(controller){
      controller.enqueue(encoder.encode(' '.repeat(2396)+'pala'))
      controller.enqueue(encoder.encode('vra final'))
      controller.close()
    }
  })
  const hits=await passages(file,'palavra',signal)
  assert.equal(hits.length,1)
  assert.match(hits[0],/palavra final/)
})

test('Busca ignora pontuação solta e prioriza expressões juntas mesmo em arquivos tardios',async()=>{
  const pending=new Map([
    ['noise',new File(['qual é o nome da rua?'],'rua.md')],
    ['loose',new File(['taxa acumulada da entrega'],'prazo.md')],
    ['exact',new File(['Tabela de taxa de entrega'],'tabela.md')]
  ])
  const docs=Array.from(pending,([id,file])=>({id,name:file.name}))
  const {hits}=await probeDocuments('',docs,pending,'Qual é a taxa de entrega?',signal,()=>{})
  assert.deepEqual(hits.map(h=>h.name),['tabela.md','prazo.md'])
  assert.deepEqual(termsFor('-- __ ...'),[])
})

test('Busca prefere palavra inteira e não perde resultados parciais',async()=>{
  const pending=new Map([
    ['a',new File(['descasado'],'a.txt')],
    ['b',new File(['Casa!'],'b.txt')]
  ])
  const docs=Array.from(pending,([id,file])=>({id,name:file.name}))
  const {hits}=await probeDocuments('',docs,pending,'casa',signal,()=>{})
  assert.deepEqual(hits.map(h=>h.name),['b.txt','a.txt'])
})

test('Expressão próxima no fim do arquivo supera quatro trechos dispersos',async()=>{
  const distant='Dados para comparar o custo de implantação com o plano.'.padEnd(2150)
  const file=new Blob([distant.repeat(5),'Confira o plano de implantação.'])
  const hits=await passages(file,'plano de implantação',signal)
  assert.equal(hits.length,4)
  assert.match(hits[0],/Confira o plano de implantação/)
})

test('Revisão de referências prioriza termos de duas letras e não envia dados à rede',async t=>{
  const docs=[{id:'a',name:'a.md'},{id:'b',name:'b.md'}]
  const vcs={id:'local',name:'Pesquisa',locked:false,retrieve:true,automatic:false}
  const store={getItem:(key:string)=>key==='lume.vcs.1'?JSON.stringify([{...vcs,docs}]):null}
  Object.defineProperty(globalThis,'localStorage',{value:store,configurable:true})
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  t.after(()=>{
    Reflect.deleteProperty(globalThis,'localStorage')
    Reflect.deleteProperty(globalThis,'indexedDB')
  })
  const network=t.mock.method(globalThis,'fetch',()=>{throw Error('rede inesperada')})
  await documentFile('','a',new File(['A história da fotografia'],'a.md'))
  await documentFile('','b',new File(['Uso de IA'],'b.md'))
  const settings={...withModel(getModel()),vcs}
  const {files}=await references('',settings,'IA',signal)
  assert.equal(files[0].name,'b.md')
  assert.equal(files[0].data,'Uso de IA')
  assert.equal(network.mock.callCount(),0)
})

test('Leitura não corta emojis nem retorna trechos com caracteres inválidos',async()=>{
  const file=new Blob(['x'.repeat(2149)+'🎨'+'a'.repeat(248)+'📖 e mais'])
  const result=await passages(file,'',signal)
  assert.equal(result.length,2)
  assert.equal(result[0].endsWith('a'),true)
  assert.equal(result[1].startsWith('🎨'),true)
  assert.match(result[1],/📖 e mais/)
})
