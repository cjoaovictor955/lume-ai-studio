import assert from 'node:assert/strict'
import {test} from 'node:test'
import {logic} from '../../src/platform/logic.ts'
import {copyEntry,projectTurns} from '../../src/history/catalog.ts'

function readerFor(small:boolean[]){
  const rows=small.map((smallChat,i)=>({id:String(i),updated:i,version:'v'+i,smallChat}))
  return new (logic().CatalogReader)(rows,rows.map(row=>row.id),new Map(),copyEntry,projectTurns)
}

test('Páginas do catálogo reservam faixas disjuntas e aceitam respostas fora de ordem',()=>{
  const reader=readerFor([true,true,false,true,true,true])
  assert.deepEqual(reader.request_page(true),Uint32Array.of(0,2))
  assert.deepEqual(reader.request_page(true),Uint32Array.of(2,1))
  assert.deepEqual(reader.request_page(true),Uint32Array.of(3,3))
  assert.equal(reader.request_page(true),undefined)
  const chats=Array.from({length:6},(_,i)=>({id:String(i),turns:[]}))
  reader.receive_page(3,3,chats.slice(3))
  reader.receive(2,chats[2])
  reader.receive_page(0,2,chats.slice(0,2))
  const result=reader.finish()
  assert.deepEqual(result.entries.map((row:{id:string})=>row.id),chats.map(row=>row.id))
  assert.equal(result.next.size,6)
})

test('Uma página incompleta preserva o erro até encerrar o leitor e não publica o cache',()=>{
  const reader=readerFor([true,true,true])
  assert.deepEqual(reader.request_page(true),Uint32Array.of(0,3))
  let failure:unknown
  assert.throws(()=>reader.receive_page(0,3,[{id:'0',turns:[]}]),error=>{
    failure=error
    return error instanceof Error && error.message==='Histórico incompleto.'
  })
  assert.throws(()=>reader.request_page(true),error=>error===failure)
  assert.throws(()=>reader.finish(),error=>error===failure)
})

test('O catálogo exige a faixa reservada, inclusive quando o lote recebido tem o tamanho declarado',()=>{
  const reader=readerFor([true,true,false])
  reader.request_page(true)
  reader.request_page(true)
  const batch=[{id:'1',turns:[]},{id:'2',turns:[]}]
  assert.throws(()=>reader.receive_page(1,2,batch),/Histórico incompleto/)
  assert.throws(()=>reader.finish(),/Histórico incompleto/)
})

test('Uma página com corpos em chaves trocadas não entra no catálogo',()=>{
  const reader=readerFor([true,true])
  reader.request_page(true)
  assert.throws(()=>reader.receive_page(0,2,[{id:'1',turns:[]},{id:'0',turns:[]}]),/Histórico incompleto/)
  assert.throws(()=>reader.finish(),/Histórico incompleto/)
})

test('O leitor recusa a segunda entrega de uma leitura individual',()=>{
  const reader=readerFor([false])
  const at=reader.request()
  reader.receive(at,{id:'0',turns:[]})
  assert.throws(()=>reader.receive(at,{id:'0',turns:[]}),/Histórico incompleto/)
  assert.throws(()=>reader.finish(),/Histórico incompleto/)
})

test('O catálogo não publica resultados com leituras pendentes ou chaves ainda não solicitadas',()=>{
  for(const started of [true,false]){
    const reader=readerFor([true,true])
    if(started)reader.request_page(true)
    assert.throws(()=>reader.finish(),/Histórico incompleto/)
  }
})

test('Uma entrada de outra conversa não vira acerto parcial mesmo com a mesma revisão',()=>{
  const first=readerFor([false])
  first.receive(first.request(),{id:'0',turns:[]})
  const {next}=first.finish()
  const other=new Map([['a',next.get('0')]])
  const reader=new (logic().CatalogReader)([{id:'a',version:'v0'}],['a'],other,copyEntry,projectTurns)
  assert.equal(reader.request(),0)
  reader.receive(0,{id:'a',turns:[]})
  assert.equal(reader.finish().entries[0].id,'a')
})
