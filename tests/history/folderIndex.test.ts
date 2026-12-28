import {test} from 'node:test'
import assert from 'node:assert/strict'
import {folderIndex} from '../../src/history/folderIndex.ts'
import {folderPath,type Folder} from '../../src/history/versions.ts'

test('Pastas aninhadas conservam a ordem dos chats e o primeiro ID em duplicatas',()=>{
  const folders:Folder[]=[
    {id:'estudos',name:'Estudos'}, {id:'outro',name:'Outro'},
    {id:'p',name:'Projetos',parent:'estudos'}, {id:'p',name:'Duplicada',parent:'outro'},
    {id:'f',name:'Física',parent:'p'}, {id:'solta',name:'Órfã',parent:'ausente'}
  ]
  const index=folderIndex(folders)
  const rows=[{folder:'f',id:1},{folder:'outro',id:2},{folder:'p',id:3},{folder:'estudos',id:4},
    {folder:'ausente',id:5},{folder:'solta',id:6},{folder:undefined,id:7}]
  assert.deepEqual(index.inside(rows,'estudos'),[rows[0],rows[2],rows[3]])
  assert.equal(index.inside(rows,'p')[0],rows[0])
  assert.deepEqual(index.inside(rows,'outro'),[rows[1]])
  assert.deepEqual(index.inside(rows,'ausente'),[])
  assert.deepEqual(index.inside(rows,'solta'),[rows[5]])
  assert.equal(index.label('f'),'Estudos / Projetos / Física')
  const moved=folderIndex(folders.map(f=>f.id==='f'?{...f,parent:'outro'}:f))
  assert.equal(moved.label('f'),'Outro / Física')
  assert.equal(index.label('f'),'Estudos / Projetos / Física')
})

test('O índice concorda com a caminhada original em ciclos, órfãos e identificadores Unicode',()=>{
  const names=['','ab','\ud800','\ud801','a','b','c','🐈','__proto__','única','z']
  let seed=7
  const pick=()=>names[(seed=seed*16807%2147483647)%names.length]
  for(let n=0;n<120;n++){
    const folders=Array.from({length:n%21},()=>({name:pick(),id:pick(),parent:pick()}))
    const rows=names.map(folder=>({folder}))
    const index=folderIndex(folders)
    for(const id of names){
      assert.deepEqual(index.path(id),folderPath(folders,id))
      const expected=rows.filter(c=>folderPath(folders,c.folder).some(f=>f.id===id))
      assert.deepEqual(index.inside(rows,id),expected)
    }
  }
})

test('Uma árvore com 30 mil níveis não depende de recursão',()=>{
  const folders=Array.from({length:30000},(_,i)=>({id:String(i+1),parent:String(i),name:String(i)}))
  const index=folderIndex(folders)
  assert.equal(index.path('30000').length,folders.length)
  assert.deepEqual(index.inside([{folder:'1'},{folder:'30000'}],'25000'),[{folder:'30000'}])
})
