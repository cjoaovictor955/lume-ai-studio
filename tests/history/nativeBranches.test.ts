import assert from 'node:assert/strict'
import test from 'node:test'
import {getModel,withModel} from '../../shared/models.ts'
import {conversation,type HistoryEntry} from '../../src/chat/chat.ts'
import {versionIndex,type Link} from '../../src/history/messageVersions.ts'
import {branchTree,lineage,organizedHistory,versionGroups} from '../../src/history/versions.ts'

function chain(count:number){
  const root={...conversation(withModel(getModel())),id:'0'}
  const list:HistoryEntry[]=[root]
  for(let i=1;i<count;i++)list.push({
    ...root,id:String(i),branch:{parent:String(i-1),root:'0',at:0,kind:'Ramo',manual:true}
  })
  return {root,list}
}

test('Wasm bloqueado sinaliza falha sem substituir o histórico por uma árvore vazia',t=>{
  const {root,list}=chain(4)
  const before=structuredClone(list)
  const blocked=t.mock.method(WebAssembly,'Module',function(){throw new WebAssembly.CompileError('bloqueado')})
  assert.throws(()=>branchTree(root,list),WebAssembly.CompileError)
  assert.equal(blocked.mock.callCount(),1)
  assert.deepEqual(list,before)
})

test('Árvores profundas preservam cada ramo e as oito colunas visíveis, inclusive acima da antiga capacidade',t=>{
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

test('Importações antigas preservam a ordem de IDs vazios e duplicados em ciclos isolados',()=>{
  const {root}=chain(1)
  const row=(id:string,parent:string)=>({...root,id,branch:{root:root.id,parent,at:0,kind:'Ramo'}})
  const list=[root,row('b','c'),row('','c'),row('c','')]
  assert.deepEqual(branchTree(root,list,true).map(r=>[r.chat.id,r.level,r.rails]),[
    ['c',0,[]],['',1,[true]],['0',2,[true,false]],['b',1,[false]]
  ])
  const first=row('b','b'),last=row('b','b')
  assert.equal(branchTree(root,[root,first,last],true)[1].chat,first)
  assert.equal(lineage(root,[root,first,last])[1].chat,last)
})

test('Reutilizar uma lista não congela os ramos nem muda os grupos de uma consulta anterior',()=>{
  const {root,list}=chain(3)
  const first=list[1],second=list[2]
  const before=versionGroups(list)
  assert.equal(before.head('1'),first)
  assert.equal(branchTree(root,list,true)[2].level,2)
  second.branch!.parent=root.id
  assert.equal(branchTree(root,list,true).find(r=>r.chat===second)?.level,1)
  list[1]={...first,id:'novo',organizedAt:5,name:'Atual'}
  second.branch={...second.branch!,manual:false,thread:'novo',change:'answer',parent:'novo'}
  const interrupted=versionGroups(list)
  assert.equal(before.head('novo'),undefined)
  assert.equal(before.base('1'),first)
  assert.equal(interrupted.head('1'),undefined)
  assert.equal(interrupted.head('2'),list[1])
  assert.equal(organizedHistory(list)[2].name,'Atual')
  second.updated=list[1].updated+1
  second.turns=[{prompt:{text:'Q'},answer:{text:'A'}}]
  assert.equal(versionGroups(list).head('novo'),second)
  assert.equal(interrupted.head('2'),list[1])
  list[1].organizedAt=0
  assert.equal(organizedHistory(list)[2],second)
})

test('IDs UTF-16 distintos e referências repetidas mantêm a identidade após o transporte em lote',()=>{
  const {root}=chain(1)
  const a={...root,id:'\ud800'},b={...root,id:'\ud801'}
  const groups=versionGroups([a,b,a])
  assert.deepEqual(groups.visible,[a,b,a])
  assert.equal(groups.head(a.id),a)
  assert.equal(groups.base(b.id),b)
  assert.equal(groups.head('\ufffd'),undefined)
  const link:Link={parent:a.id,index:0,at:0,created:1,side:'answer'}
  const rows=[{id:a.id},{id:b.id,link}]
  const first=versionIndex(rows)
  link.parent='ausente'
  assert.equal(first(a.id,0)?.answer?.next?.id,b.id)
  assert.equal(versionIndex(rows)(a.id,0),undefined)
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

test('Coordenadas inválidas não acessam outro turno nem contaminam as demais versões',()=>{
  const link=(index:number):Link=>({parent:'a',index,at:index,side:'answer',created:1})
  for(const invalid of [-1,0.25,NaN,Infinity,2**53]){
    const at=versionIndex([{id:'a'},{id:'b',link:link(invalid)},{id:'c',link:link(0)}])
    assert.equal(at('a',invalid),undefined)
    assert.equal(at('b',0),undefined)
    assert.equal(at('a',0)?.answer?.next?.id,'c')
  }
})
