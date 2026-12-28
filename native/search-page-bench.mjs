// Compare the cost after a search worker has returned a large set of IDs.
// Run against a trusted 1.28 checkout. No network or persisted history.
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {cpus} from 'node:os'

const modules=await Promise.all([...process.argv.slice(2),'.'].map(root=>
  import(pathToFileURL(resolve(root,'src/history/versions.ts')).href)))
const entries=Array.from({length:2000},(_,i)=>({
  id:'chat-'+i,name:'Tema '+i,updated:2000-i,turns:Array.from({length:10},(_,j)=>({
    prompt:{text:'Tema '+i+' pergunta '+j},answer:{text:'Tema '+i+' resposta '+j},
    favoriteAnswer:i%31===0 && j===0
  }))
}))
const docs=modules.map(m=>m.prepareSearch(entries))
for(const d of docs.slice(1))assert.deepEqual(d.texts,docs[0].texts)
const ids=Uint32Array.from(docs[0].texts,(_,i)=>i)
console.log(process.version,cpus()[0].model,ids.length,'hits, 3 warmups, 21 samples, p50/p95 ms')
for(const [name,scope,star] of [['all',entries,false],['favorites',entries,true],
  ['small folder',entries.slice(-4),false],['no folder hits',[],false]]){
  const allowed=new Set(scope.map(row=>row.id))
  const runs=modules.map((m,i)=>{
    const filter=m.searchScope?.(entries,scope)
    return m.searchPage ? ()=>m.searchPage(docs[i],ids,filter,'tema',star,41,'all',false)
      : ()=>m.rankedHits(docs[i],ids,allowed,'tema',star,41)
  })
  const expected=runs[0]()
  const samples=runs.map(()=>[])
  for(let r=0;r<24;r++)for(let j=0;j<runs.length;j++){
    const i=(j+r)%runs.length
    const start=performance.now()
    const hits=runs[i]()
    const elapsed=performance.now()-start
    assert.deepEqual(hits,expected)
    if(r>=3)samples[i].push(elapsed)
  }
  console.log(name,...samples.map(arr=>{
    arr.sort((a,b)=>a-b)
    return arr[10].toFixed(3)+'/'+arr[19].toFixed(3)
  }))
}
