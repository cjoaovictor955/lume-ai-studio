import test from 'node:test'
import assert from 'node:assert/strict'
import {logic} from '../../src/platform/logic.ts'

test('Índice local filtra caminhos e conteúdos antes de atribuir IDs e pesquisa por linha',()=>{
  const {ProjectIndex}=logic()
  const project=new ProjectIndex()
  try{
    assert.equal(project.accepts('app/src/main.ts',2**32+5),false)
    assert.equal(project.accepts('app/src/main.ts',1024**2),true)
    for(const path of ['app/.env.ts','app/.git/index.ts','app/build/bundle.js','app/node_modules/foo.ts',
      'app/secrets.yml','../config.js','C:/user/src/lib.rs','app/dist/index.js']){
      assert.equal(project.accepts(path,8),false)
      assert.equal(project.insert(path,'alert(1)'),undefined)
    }
    assert.equal(project.insert('app/a.rs','let api_key = "example"'),undefined)
    assert.equal(project.insert('app/a.rs','fn main() {}'),'Rust')
    assert.equal(project.insert('app/B.tsx','// 🚀\n\n// AÇÃO\n// ação'),'TSX')
    assert.equal(project.insert('app/a.rs','duplicate'),undefined)
    assert.deepEqual([...project.search('  ')],[0,0,1,0])
    assert.deepEqual([...project.search(' ação ')],[1,3])
    assert.deepEqual([...project.search('/b.tsx')],[1,0])
    assert.deepEqual([...project.search('example')],[])
  }finally{project.free()}
})
