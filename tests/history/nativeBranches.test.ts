import assert from 'node:assert/strict'
import test from 'node:test'
import {branches} from '../../native/modules.ts'
import {getModel,withModel} from '../../shared/models.ts'
import {conversation,type HistoryEntry} from '../../src/chat/chat.ts'
import {versionIndex,type Link} from '../../src/history/messageVersions.ts'
import {branchTree,lineage} from '../../src/history/versions.ts'

function chain(count:number){
  const root={...conversation(withModel(getModel())),id:'0'}
  const list:HistoryEntry[]=[root]
  for(let i=1;i<count;i++)list.push({
    ...root,id:String(i),branch:{parent:String(i-1),root:'0',at:0,kind:'Ramo',manual:true}
  })
  return {root,list}
}

test('Árvores profundas preservam cada ramo e as oito colunas visíveis, inclusive acima da capacidade',t=>{
  const instances=t.mock.method(WebAssembly,'Instance')
  for(const count of [65536,65537]){
    const {root,list}=chain(count)
    const rows=branchTree(root,list)
    assert.equal(rows.length,count)
    assert.equal(instances.mock.callCount(),1)
    for(let i=1;i<count;i++){
      assert.equal(rows[i].chat,list[i])
      assert.equal(rows[i].level,i)
      assert.equal(rows[i].rails.length,Math.min(8,i))
      assert.ok(!rows[i].rails.includes(true))
    }
  }
})

test('Ordem reversa dos irmãos, conectores, órfãos e ciclos da árvore completa',()=>{
  const {root,list}=chain(10)
  list[3].branch!.parent='1'
  list[5].branch!.parent='missing'
  list[7].branch!.parent='8'
  list[9].branch!.parent='9'
  const before=structuredClone(list)
  const expected=[
    ['5',0,[]],['6',1,[false]],['0',0,[]],['1',1,[false]],
    ['3',2,[false,true]],['4',3,[false,true,false]],['2',2,[false,false]],
    ['7',0,[]],['8',1,[false]],['9',0,[]]
  ]
  for(const rows of [lineage(root,list),branchTree(root,list,true),branchTree(root,list)])
    assert.deepEqual(rows.map(({chat,level,rails})=>[chat.id,level,rails]),expected)
  assert.deepEqual(list,before)
})

test('Um autorreferenciamento no primeiro ramo não o esconde quando há outra raiz',()=>{
  const {root}=chain(1)
  const active={...root,id:'self',branch:{root:root.id,parent:'self',manual:true,at:1,kind:'Ramo'}}
  for(const include of [false,true]){
    const rows=branchTree(active,[root,active],include)
    assert.deepEqual(rows.map(row=>[row.chat.id,row.level]),[['0',0],['self',0]])
  }
})

test('Edições em turnos decrescentes continuam ligadas ao original, sem reter a matriz de ancestrais',()=>{
  const count=12000
  const rows=Array.from({length:count},(_,i)=>({
    id:String(i),link:i?{parent:String(i-1),at:count-i,index:count-i,created:i,side:'answer' as const}:null
  }))
  const at=versionIndex(rows)
  for(let i=1;i<count;i++){
    assert.equal(at('0',count-i)?.answer?.next?.id,String(i))
    assert.equal(at(String(i),count-i)?.answer?.previous?.id,String(i-1))
  }
})

test('O índice distingue pergunta e resposta no ponto de corte e conserva índices acima de 32 bits',()=>{
  for(const index of [1,2**32+1]){
    const link=(parent:string,side:Link['side'],created:number):Link=>({parent,side,created,at:index,index})
    const at=versionIndex([{id:'a'},{id:'b',link:link('a','answer',1)},
      {id:'c',link:link('b','prompt',2)},{id:'d',link:link('c','answer',3)}])
    assert.equal(at('b',index)?.answer?.previous?.id,'a')
    assert.equal(at('d',index)?.prompt?.previous?.id,'b')
    assert.equal(at('d',index)?.answer?.previous?.id,'c')
    assert.equal(at('a',0),undefined)
  }
})

test('Ciclos de revisões conservam o retorno à continuação que iniciou cada edição',()=>{
  const link=(parent:string,index:number):Link=>({parent,index,at:index,side:'answer',created:index})
  const at=versionIndex([{id:'a',link:link('b',2)},{id:'b',link:link('a',2)},
    {id:'c',link:link('b',1)},{id:'d',link:link('a',1)}])
  assert.equal(at('b',2)?.answer?.previous?.id,'a')
  assert.equal(at('a',1)?.answer?.count,3)
  assert.equal(at('c',1)?.answer?.previous?.id,'b')
  assert.equal(at('d',1)?.answer?.previous?.id,'c')
  assert.equal(at('c',2),undefined)
})

test('Com Wasm bloqueado o índice continua dobrando os saltos e conserva o menor corte',async t=>{
  const path='../../src/history/branchGraph.ts?blocked'
  const graph:typeof import('../../src/history/branchGraph.ts')=await import(path)
  const blocked=t.mock.method(WebAssembly,'Module',function(){throw new WebAssembly.CompileError('bloqueado')})
  const first=Uint32Array.of(1,7,2,6,3,5,4,8)
  const layers=graph.ancestorLayers(first)
  assert.deepEqual(layers,[first,Uint32Array.of(2,6,3,5,4,0,4,0)])
  assert.equal(graph.branchOrder(first),undefined)
  assert.equal(blocked.mock.callCount(),1)
})

test('Os limites de memória são verificados antes de usar índices do grafo',()=>{
  const {memory,INPUT,run,extend,capacity}=new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(branches,'base64'))).exports
  assert.ok(memory instanceof WebAssembly.Memory && INPUT instanceof WebAssembly.Global)
  assert.ok(typeof run==='function' && typeof extend==='function' && typeof capacity==='function')
  const input=new Uint32Array(memory.buffer,Number(INPUT.value),2)
  input[0]=2
  assert.equal(run(1),0)
  assert.equal(extend(1),-1)
  assert.equal(extend(capacity()+1),-1)
  input[0]=1
  assert.equal(run(1),1)
})
