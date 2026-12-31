import test from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory,IDBObjectStore} from 'fake-indexeddb'
import {getModel,withModel} from '../../shared/models.ts'
import {agentSettings,archiveInstructions,clearHistory,duplicateAgent,readHistory,unusedDocs,type Agent} from '../../src/vcs/vcsHistory.ts'

Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})

test('A configuração de consulta de documentos exige ativação booleana explícita',()=>{
  const agent:Agent={id:'a',name:'A',settings:withModel(getModel()),description:'',locked:false,
    docs:[{id:'doc',name:'Notas'}],automatic:true,retrieve:true}
  assert.equal(agentSettings(agent).vcs?.retrieve,true)
  assert.equal(agentSettings({...agent,docs:[]}).vcs?.retrieve,false)
  for(const value of [1,'false',{},[]]){
    const broken=JSON.parse(JSON.stringify({...agent,retrieve:value}))
    assert.equal(agentSettings(broken).vcs?.retrieve,false)
    assert.equal(agentSettings(duplicateAgent(broken,'Cópia')).vcs?.retrieve,false)
  }
})

test('Uma referência corrompida bloqueia a limpeza inteira antes do primeiro arquivo',()=>{
  const doc={id:'arquivo',name:'Notas'}
  const agent:Agent={id:'a',name:'A',settings:withModel(getModel()),docs:[doc],description:'',locked:false}
  for(const bad of [null,{},[null],[{id:''}],[{id:3}],[doc,null]]){
    const broken:Agent={...agent,docs:JSON.parse(JSON.stringify(bad))}
    assert.throws(()=>unusedDocs([doc],[broken]),TypeError)
    assert.throws(()=>unusedDocs(broken.docs,[]),TypeError)
    assert.throws(()=>duplicateAgent(broken,'Cópia'),TypeError)
  }
  assert.deepEqual(unusedDocs([doc],[agent]),[])
})

test('Duplicar VCS cria outro ID e preserva referências sem copiar permissões',()=>{
  const source:Agent={
    id:'original',name:'Redator',description:'Teste',locked:true,starters:['Rever {{rascunho}}'],
    docs:[{id:'doc',name:'Notas',size:42}],retrieve:true,automatic:true,automate:true,deep:true,
    skills:['minha-skill'],plugins:['formatar'],
    settings:{...withModel(getModel()),system:'  Teste\n',web:true,code:true,reuseCode:true,image:true,
      vcs:{id:'original',name:'Redator',locked:true,automatic:true}}
  }
  const copy=duplicateAgent(source,'Cópia de Redator')
  assert.notEqual(copy.id,source.id)
  assert.equal(copy.name,'Cópia de Redator')
  assert.equal(copy.settings.system,source.settings.system)
  assert.deepEqual(copy.starters,source.starters)
  assert.equal(copy.settings.vcs,undefined)
  assert.equal(copy.skills,undefined)
  assert.equal(copy.plugins,undefined)
  assert.ok(!copy.automatic && !copy.automate && !copy.deep && !copy.settings.reuseCode)
  assert.ok(!copy.settings.web && !copy.settings.code && !copy.settings.image)
  assert.deepEqual(copy.docs,source.docs)
  assert.deepEqual(unusedDocs(source.docs,[copy]),[])
  assert.deepEqual(unusedDocs(copy.docs,[source]),[])
  assert.deepEqual(unusedDocs(copy.docs,[]),source.docs)
  copy.docs[0].name='alterado'
  assert.equal(source.docs[0].name,'Notas')
  assert.equal(source.settings.vcs?.id,source.id)
})

test('Histórico preserva texto literal, isola contas e VCS e remove apenas o ID excluído',async()=>{
  const start=Date.now()
  await archiveInstructions('.1','a','','instruções')
  await archiveInstructions('.1','a','instruções','instruções')
  await archiveInstructions('.2','a','  x\ny  ','outro')
  await archiveInstructions('.1','b','b','b2')
  const rows=await readHistory('.1','a')
  assert.deepEqual(rows.map(r=>r.system),[''])
  assert.ok(rows[0].archived>=start && rows[0].archived<=Date.now())
  await clearHistory('.1','a')
  assert.deepEqual(await readHistory('.1','a'),[])
  assert.equal((await readHistory('.2','a'))[0].system,'  x\ny  ')
  assert.equal((await readHistory('.1','b'))[0].system,'b')
})

test('Histórico conserva as dez versões anteriores, sem repetir a restaurada',async()=>{
  for(let n=0;n<13;n++)await archiveInstructions('','x',String(n),String(n+1))
  assert.deepEqual((await readHistory('','x')).map(r=>r.system),['12','11','10','9','8','7','6','5','4','3'])
  await archiveInstructions('','x','13','11')
  assert.deepEqual((await readHistory('','x')).map(r=>r.system),['13','12','10','9','8','7','6','5','4','3'])
})

test('Falha de cota retorna aviso, sem destruir versões anteriores',async t=>{
  assert.equal(await archiveInstructions('','y','primeira','segunda'),true)
  t.mock.method(IDBObjectStore.prototype,'put',()=>{throw new DOMException('Cheio','QuotaExceededError')})
  assert.equal(await archiveInstructions('','y','segunda','terceira'),false)
  assert.deepEqual((await readHistory('','y')).map(r=>r.system),['primeira'])
})
