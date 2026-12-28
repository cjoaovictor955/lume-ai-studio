import {test} from 'node:test'
import assert from 'node:assert/strict'
import {prepareSidebar,recentState,updateRecent} from '../../src/history/sidebar.ts'
import {versionIndex} from '../../src/history/messageVersions.ts'
import {logic} from '../../src/platform/logic.ts'
import {sidebarRows,type Recent} from '../../src/history/workspace.ts'
import {versionGroups} from '../../src/history/versions.ts'

function row(id:string,updated:number,extra:Partial<Recent>={}):Recent {
  return {id,updated,label:id,draft:false,pending:false,branch:false,...extra}
}

test('A troca preserva ordem, títulos e favoritos sem remontar outros grupos',()=>{
  const originals=Array.from({length:96},(_,i)=>row('base'+i,i,{starred:i%3===0,organizedAt:i%2?10:0}))
  const edits=originals.map(({id},i)=>row('edit'+i,300+i,{thread:id,branch:true,automatic:true,
    starred:i%4===0,link:{parent:id,at:0,index:0,side:'prompt',created:i}}))
  const rows=[...edits,...originals.reverse()]
  const open=prepareSidebar(rows)
  const initial=open('edit0')
  assert.equal(initial.groups.navigation('base0'),initial.groups.navigation('edit0'))
  for(const {id} of rows){
    const selected=open(id).recent
    assert.deepEqual(selected,sidebarRows(versionGroups(rows,id)))
    if(id==='base0')assert.equal(selected.find(r=>r.id==='edit1'),initial.recent.find(r=>r.id==='edit1'))
  }
  assert.deepEqual(initial.recent,sidebarRows(versionGroups(rows)))
})

test('Ao digitar, só o título provisório muda e o favorito mantém sua posição',()=>{
  const draft=row('primeiro',3,{draft:true,label:'L'})
  const favorite=row('fixado',1,{starred:true})
  const original=recentState([draft,row('outro',2),favorite])
  const view=prepareSidebar(original.structure)
  let state=original
  for(const label of ['Lu','Lum','Lume','Lu','L']){
    const next={...draft,label}
    state=updateRecent(state,next.id,next)
    assert.equal(state.structure,original.structure)
    assert.equal(state.rows[0].label,label)
    assert.equal(updateRecent(state,next.id,{...next}),state)
    const display=view(next.id,state.rows[0])
    assert.deepEqual(display.recent,[favorite,next,original.rows[1]])
    assert.deepEqual(display.recent,prepareSidebar(state.rows)(next.id).recent)
  }
  for(const mutation of [{starred:true},{pending:true},{organizedAt:1},{opening:'Texto'},{draft:false},{updated:4}]){
    const next=updateRecent(state,draft.id,{...draft,...mutation})
    assert.notEqual(next.structure,state.structure)
    assert.equal(next.structure,next.rows)
  }
  assert.deepEqual(updateRecent(state,draft.id).rows,[original.rows[1],favorite])
  assert.equal(view(draft.id).recent[1],draft)
})

test('Atualizar o rascunho elimina cópias do mesmo ID em listas antigas',()=>{
  const a=row('a',4,{draft:true,label:'A'})
  const other=row('b',2)
  const state=recentState([a,other,{...a,updated:1,label:'Antigo'}])
  for(const label of ['A','AB']){
    const next={...a,label}
    const updated=updateRecent(state,a.id,next)
    assert.deepEqual(updated.rows,[next,other])
    assert.deepEqual(prepareSidebar(updated.structure)(a.id,updated.rows[0]).recent,[next,other])
  }
})

test('Uma etiqueta temporária não substitui o título organizado de uma versão da conversa',()=>{
  const a=row('a',4,{draft:true})
  const b=row('b',2,{thread:'a',branch:true,automatic:true,label:'Minha nota',organizedAt:3})
  const state=updateRecent(recentState([a,b]),a.id,{...a,label:'Nova prévia'})
  for(const active of ['a','b','outro']){
    const actual=prepareSidebar(state.structure)(active,state.rows[0])
    assert.deepEqual(actual.recent,prepareSidebar(state.rows)(active).recent)
    assert.equal(actual.recent[0].label,'Minha nota')
  }
})

test('As setas locais correspondem ao índice inteiro mesmo com pais ausentes e ciclos',()=>{
  const edit=(id:string,parent:string,thread:string,at=0)=>row(id,1,{
    branch:true,automatic:true,thread,link:{parent,at,index:at,side:'answer',created:1}
  })
  const rows=[row('original',0),edit('a','original','original'),edit('b','a','antigo',1),
    edit('c','original','original'),edit('d','ausente','d'),edit('e','ausente','e'),
    edit('f','g','f'),edit('g','f','g'),edit('repetida','a','a'),edit('repetida','c','c'),
    edit('manual','original',''),row('outra',7)]
  const groups=prepareSidebar(rows)('a').groups
  const full=versionIndex(rows.map(r=>r.thread?r:{id:r.id}))
  assert.equal(groups.navigation('manual'),undefined)
  assert.equal(groups.navigation('outra'),undefined)
  for(const {id} of rows){
    const view=groups.navigation(id)
    for(const k of [0,1,2]){
      const expected=full(id,k)
      assert.deepEqual(view?.(id,k),expected)
      for(const step of [expected?.prompt,expected?.answer]){
        for(const to of [step?.next,step?.previous]){
          if(to)assert.deepEqual(view?.(to.id,to.index,id),full(to.id,to.index,id))
        }
      }
    }
  }
  const ids=versionGroups(rows).native.navigation_rows('d')
  assert.deepEqual([...ids].map(i=>rows[i].id),['d','e'])
})

test('Retomar pelo índice respeita o primeiro registro duplicado, rascunhos e ponteiros ausentes',()=>{
  const a=row('a',1)
  const edit=row('b',2,{thread:'a',branch:true,automatic:true})
  const draft={...edit,draft:true}
  const start=(rows:Recent[],id?:string)=>logic().start_id(rows,id,versionGroups(rows).native)
  assert.equal(start([a,edit],edit.id),'a')
  assert.equal(start([a,draft],draft.id),'b')
  assert.equal(start([a,edit,draft],edit.id),'a')
  assert.equal(start([a,draft,edit],draft.id),'b')
  assert.equal(start([a,edit],'ausente'),'ausente')
  assert.equal(start([a,edit]),'a')
  assert.equal(start([]),undefined)
})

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

test('Salvar a primeira conversa isolada preserva as setas e recalcula favoritos e metadados',()=>{
  const first=row('atual',10,{opening:'Pergunta',named:false})
  const root=row('original',4,{starred:true})
  const revision=row('edicao',3,{thread:root.id,automatic:true,branch:true,
    link:{parent:root.id,at:0,index:0,side:'answer',created:3}})
  let state=recentState([first,root,revision,row('fixado',2,{starred:true}),row('fim',1)])
  const before=prepareSidebar(state.structure)
  const navigation=before(root.id).groups.navigation(root.id)
  assert.ok(navigation)
  for(const update of [
    {draft:true,draftVisible:true},{pending:true,updated:14},{starred:true,organizedAt:20,label:'Nome'},
    {starred:false,organizedAt:21},{branch:true,parent:'outro'},{}
  ]){
    const next={...first,...update}
    state=updateRecent(state,first.id,next)
    const open=prepareSidebar(state.structure)
    assert.equal(open(root.id),open(first.id))
    for(const active of [root.id,revision.id,first.id,'ausente']){
      const view=open(active,state.rows[0]),expected=versionGroups(state.rows,active)
      assert.deepEqual(view.recent,sidebarRows(expected))
      assert.equal(view.groups.metadata(first.id),expected.metadata(first.id))
      assert.equal(view.groups.navigation(root.id),navigation)
    }
  }
  assert.equal(before(root.id).recent.find(r=>r.id===first.id),first)
  const changed={...revision,id:first.id,updated:15}
  const moved=updateRecent(state,first.id,changed)
  const view=prepareSidebar(moved.structure)(first.id)
  assert.deepEqual(view.recent,sidebarRows(versionGroups(moved.rows,first.id)))
  assert.equal(view.groups.multiple(root.id),true)
  assert.deepEqual(view.groups.navigation(first.id)?.(first.id,0),versionIndex(moved.rows)(first.id,0))
})

test('Desafixar a primeira conversa respeita a revisão ativa e mantém a lista antiga',()=>{
  const pinned=row('fixada',5,{starred:true,organizedAt:6})
  const base=row('a',4)
  const revision=row('b',3,{starred:true,thread:'a',branch:true,automatic:true,
    link:{parent:'a',at:0,index:0,side:'answer',created:3}})
  const state=recentState([pinned,base,revision,row('outra',1,{starred:true})])
  const open=prepareSidebar(state.structure)
  const next=updateRecent(state,pinned.id,{...pinned,starred:false,organizedAt:undefined})
  const after=prepareSidebar(next.structure)
  assert.deepEqual(after('b').recent.map(r=>r.id),['b','outra','fixada'])
  assert.deepEqual(after('a').recent.map(r=>r.id),['outra','fixada','a'])
  assert.equal(after('b').groups.metadata('fixada'),undefined)
  assert.equal(open('a').groups.metadata('fixada'),pinned)
  assert.equal(open('b').recent[0],pinned)
})
