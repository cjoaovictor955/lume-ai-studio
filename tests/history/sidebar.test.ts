import {test} from 'node:test'
import assert from 'node:assert/strict'
import {prepareSidebar} from '../../src/history/sidebar.ts'
import {sidebarRows,type Recent} from '../../src/history/workspace.ts'
import {versionGroups} from '../../src/history/versions.ts'

function row(id:string,updated:number,extra:Partial<Recent>={}):Recent {
  return {id,updated,label:id,draft:false,pending:false,branch:false,...extra}
}

test('A lateral compartilha a lista comum e troca apenas a versão selecionada',()=>{
  const base=row('base',1,{draft:true,label:'Nome atual',organizedAt:99,starred:true})
  const edit=row('edit',4,{thread:'base',branch:true,automatic:true,
    link:{parent:'base',at:0,index:0,side:'answer',created:4}})
  const branch=row('manual',5,{branch:true,parent:'base'})
  const entries=[branch,edit,base,row('outro',0)]
  const open=prepareSidebar(entries)
  const ordinary=open('outro')
  assert.equal(ordinary,open('manual'))
  assert.equal(ordinary,open('edit'))
  assert.equal(ordinary,open('ausente'))
  assert.deepEqual(ordinary.recent.map(r=>r.id),['edit','manual','outro'])
  assert.deepEqual(ordinary.recent[0],{...edit,branch:false,label:'Nome atual',starred:true})
  assert.equal(open('base').recent[0],base)
  assert.equal(ordinary.recent[1],branch)
  assert.equal(ordinary.recent[0].draft,false)
  const newer=prepareSidebar([{...base,label:'Renomeado',organizedAt:100},branch,edit])
  assert.equal(newer('edit').recent[0].label,'Renomeado')
  assert.equal(open('edit').recent[0].label,'Nome atual')
})

test('Seleção por índice equivale à reconstrução com ramos órfãos e IDs repetidos',()=>{
  const a=row('a',8), b=row('b',3,{thread:'a',branch:true,automatic:true})
  const orphan=row('x',7,{thread:'ausente',branch:true,automatic:true})
  const copy=row('a',1,{label:'Importada'})
  for(const rows of [[a,b,orphan,a],[a,b,orphan,copy],[b,orphan],[a,a],[]]){
    const open=prepareSidebar(rows)
    for(const id of ['a','b','x','ausente','']){
      const expected=versionGroups(rows,id)
      assert.deepEqual(open(id).recent,sidebarRows(expected))
      assert.deepEqual(open(id).recent.map(r=>r.label),expected.visible.map(r=>r.label))
    }
  }
})
