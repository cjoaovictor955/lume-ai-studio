import {test} from 'node:test'
import assert from 'node:assert/strict'
import {passages} from '../../src/vcs/extensions.ts'
import {bestPassages,passageRanker} from '../../src/vcs/relevance.ts'
import {scanPage} from '../../src/vcs/pdfText.ts'
import {foldLatin} from '../../src/platform/native.ts'

const signal=new AbortController().signal

test('Projeção de texto para consultas latinas mantém separadores e termos originais',()=>{
  const latin='Ação — nota “útil” • 🖌️ Co\u0301digo 👀'
  assert.equal(foldLatin(latin,true),'acao   nota  util      codigo  ')
  for(const separator of ['—','€','“','→','\u0301','✨','🚀','\ufe0f','ß','東','µ','½','₢','~','º','×','\u00a0']){
    const window=('Ação'+separator+'projeto de '+separator+' código. teste! ').repeat(30)
    for(const query of ['ação projeto código','acao','acao-','teste','acaoprojeto','código teste','ação código'])
      for(const exact of [true,false])assert.equal(passageRanker(query,exact).rank(window),
        passageRanker(query,exact,false).rank(window),query+separator)
  }
})

test('Uma consulta repetida reutiliza só o mesmo arquivo e devolve uma lista independente',async t=>{
  const a=new File(['texto destacado'],'exemplo.txt',{lastModified:42})
  const b=new File(['texto cancelado'],'exemplo.txt',{lastModified:42})
  assert.equal(a.size,b.size)
  const access=t.mock.method(a,'stream')
  const hits=await passages(a,'texto',signal)
  hits[0]='mudado'
  assert.deepEqual(await passages(a,'texto',signal),['texto destacado'])
  assert.equal(access.mock.callCount(),1)
  assert.deepEqual(await passages(b,'texto',signal),['texto cancelado'])
  await assert.rejects(passages(a,'texto',AbortSignal.abort()),{name:'AbortError'})
  assert.deepEqual(await passages(a,'text',signal,true),[])
  assert.deepEqual(await passages(a,'text',signal,false),['texto destacado'])
  assert.equal(access.mock.callCount(),3)
})

test('Quatro resultados perfeitos não escondem erros UTF-8 nem bytes NUL no resto do arquivo',async()=>{
  for(const invalid of [0xff,0xc3,0]){
    const file=new Blob(['a'])
    file.stream=()=>new ReadableStream({
      start(controller){
        controller.enqueue(new TextEncoder().encode('café e açúcar — '.repeat(2000)))
        controller.enqueue(Uint8Array.of(invalid))
        controller.close()
      },
    })
    await assert.rejects(passages(file,'café',signal))
    await assert.rejects(passages(file,'café',signal))
  }
})

test('Consultas sem termos ainda validam o arquivo até o último byte',async()=>{
  for(const query of ['', '--'])for(const invalid of [0xff,0xc3,0]){
    const file=new Blob()
    file.stream=()=>new ReadableStream({start(controller){
      controller.enqueue(new TextEncoder().encode('Ação 🐈 '.repeat(2000)))
      controller.enqueue(Uint8Array.of(invalid))
      controller.close()
    }})
    await assert.rejects(passages(file,query,signal),invalid?TypeError:/UTF-8/)
  }
})

test('Janelas em branco não ocultam um trecho válido em texto ou PDF',async()=>{
  const tail='fim 🧭'
  const spaces=' \t\n'.repeat(4000)
  const hits=await passages(new Blob([spaces,tail]),'',signal)
  assert.ok(hits.some(part=>part.endsWith(tail)))
  assert.ok(hits.every(part=>part.trim()))
  assert.deepEqual(await passages(new Blob([spaces]),'',signal),[])

  const top=bestPassages('',false)
  const stream=new ReadableStream({start(c){
    c.enqueue({items:[{str:'início'+spaces+tail}]})
    c.close()
  }})
  assert.ok(await scanPage(stream,1,top,signal))
  assert.ok(top.results().some(part=>part.endsWith(tail)))
  assert.ok(top.results().every(part=>part.slice('Página 1\n'.length).trim()))
})

test('O leitor cancela uma leitura pendente e preserva a causa de interrupção',async()=>{
  const controller=new AbortController()
  const file=new Blob(['a'])
  let cancelled=0
  file.stream=()=>new ReadableStream({cancel(){cancelled++}})
  const waiting=passages(file,'busca',controller.signal)
  const cause=new Error('troca de conversa')
  controller.abort(cause)
  await assert.rejects(waiting,error=>error===cause)
  assert.equal(cancelled,1)
})

test('Uma falha ao criar o worker ativa a leitura local para arquivos grandes',async t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'Worker')
  t.after(()=>{
    if(original)Object.defineProperty(globalThis,'Worker',original)
    else Reflect.deleteProperty(globalThis,'Worker')
  })
  let attempts=0
  Object.defineProperty(globalThis,'Worker',{configurable:true,value:class{
    constructor(){attempts++;throw Error('bloqueado')}
  }})
  const text=new Blob(['x'.repeat(1100000),' termo final'])
  const result=await passages(text,'termo final',signal)
  assert.ok(result[0].endsWith(' termo final'))
  assert.equal(attempts,1)
})

test('Só a indisponibilidade do worker permite refazer a consulta local',async t=>{
  const original=Object.getOwnPropertyDescriptor(globalThis,'Worker')
  t.after(()=>{
    if(original)Object.defineProperty(globalThis,'Worker',original)
    else Reflect.deleteProperty(globalThis,'Worker')
  })
  let stops=0
  const responses=[{unavailable:true},{error:'Documento inválido'}]
  Object.defineProperty(globalThis,'Worker',{configurable:true,value:class{
    onmessage!:(e:{data:unknown})=>void
    postMessage(){queueMicrotask(()=>this.onmessage({data:responses.shift()}))}
    terminate(){stops++}
  }})
  const text=new Blob(['x'.repeat(1100000),' termo final'])
  const result=await passages(text,'termo final',signal)
  assert.ok(result[0].endsWith(' termo final'))
  await assert.rejects(passages(text,'outro',signal),/Documento inválido/)
  assert.equal(stops,2)
})

test('Leitura de PDF em lotes preserva espaços, ordenação, trechos relevantes e a última página',async()=>{
  const items=['   ',...Array.from({length:500},(_,i)=>'Linha '+i+' · ajuste anual de contrato. '),
    '   ','montante de dezembro','  ']
  for(const batch of [1,3,23,500,900]){
    const top=bestPassages('montante contrato dezembro',false)
    const stream=new ReadableStream({start(controller){
      for(let i=0;i<items.length;i+=batch)controller.enqueue({items:items.slice(i,i+batch).map(str=>({str}))})
      controller.close()
    }})
    assert(await scanPage(stream,312,top,signal))
    const expected=bestPassages('montante contrato dezembro',false)
    const raw=items.join(' ').trim()
    for(let i=0;i<raw.length;i+=2100)expected.offer(raw.slice(i,i+2350),312)
    assert.deepEqual(top.results(),expected.results())
    assert.match(top.results()[0],/^Página 312\n.*montante de dezembro/)
  }
})

test('Uma página sem texto permite análise visual e quatro trechos perfeitos cancelam o restante',async()=>{
  const top=bestPassages('texto',false)
  assert.equal(await scanPage(new ReadableStream({start(c){c.enqueue({items:[{str:'  '}]});c.close()}}),1,top,signal),false)
  let cancelled=false
  const page=new ReadableStream({start(c){c.enqueue({items:[{str:'texto '.repeat(2500)}]})},cancel(){cancelled=true}})
  assert(await scanPage(page,2,top,signal))
  assert.equal(cancelled,true)
  assert.equal(top.results().length,4)
})

test('O último trecho de PDF não repete a sobreposição já incluída na página',async()=>{
  for(const size of [2101,2350,2351,4450]){
    const raw='x'.repeat(size-2)+'🐈'
    const top=bestPassages('',false)
    const stream=new ReadableStream({start(c){
      c.enqueue({items:[{str:raw}]})
      c.close()
    }})
    assert.ok(await scanPage(stream,7,top,signal))
    const first=size===2351?raw.slice(0,2349):raw.slice(0,2350)
    const expected=size<=2350?[first]:[first,raw.slice(2100)]
    assert.deepEqual(top.results().map(part=>part.slice('Página 7\n'.length)),expected)
  }
})

test('Cancelar uma página de PDF interrompe o lote pendente e libera o leitor',async()=>{
  let cancelled=0
  const stream=new ReadableStream<{items:{str:string}[]}>({cancel(){cancelled++}})
  const controller=new AbortController()
  const reason=new Error('Fechar PDF')
  const pending=scanPage(stream,2,bestPassages('texto',false),controller.signal)
  controller.abort(reason)
  assert.equal(cancelled,1)
  await assert.rejects(pending,e=>e===reason)
  assert.equal(stream.locked,false)
})
