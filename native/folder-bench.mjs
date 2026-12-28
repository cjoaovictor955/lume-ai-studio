import {strict as assert} from 'node:assert'
import {cpus} from 'node:os'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {folderIndex} from '../src/history/folderIndex.ts'

const before=process.argv[2] && await import(pathToFileURL(resolve(process.argv[2],'src/history/versions.ts')).href)
console.log(process.version,cpus()[0].model,'3 warmups, 17 samples, p50/p95 ms, includes index construction')
for(const [n,m] of [[10,100],[120,1200],[400,3000]]){
  const folders=Array.from({length:n},(_,i)=>({id:String(i+1),parent:i?String(Math.ceil(i/4)):undefined,name:'Pasta '+i}))
  const history=Array.from({length:m},(_,id)=>({id,folder:String(id%n+1)}))
  const inTree=id=>before.folderPath(folders,id).some(p=>p.id==='2')
  function project(){return history.filter(c=>inTree(c.folder))}
  function library(){
    const ids=new Set(folders.filter(f=>inTree(f.id)).map(f=>f.id))
    return history.filter(c=>ids.has(c.folder))
  }
  function indexed(){return folderIndex(folders).inside(history,'2')}
  const cases=before?[project,library,indexed]:[indexed]
  const reference=before?project():indexed()
  const times=new Map(cases.map(f=>[f,[]]))
  for(let i=-3;i<17;i++){
    for(const f of cases){
      const start=performance.now()
      const rows=f()
      const elapsed=performance.now()-start
      assert.deepEqual(rows,reference)
      if(i>=0)times.get(f).push(elapsed)
    }
    cases.reverse()
  }
  for(const [f,samples] of times){
    samples.sort((a,b)=>a-b)
    console.log(n,m,f.name,samples[8].toFixed(3),samples[16].toFixed(3))
  }
}
