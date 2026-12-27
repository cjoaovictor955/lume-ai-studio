import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import * as tree from '../src/history/versions.ts'
import * as messages from '../src/history/messageVersions.ts'

// Only import a trusted, locally extracted release, e.g. .cache/release-1180.
const variants=[{...tree,...messages}]
const baseline=process.argv.slice(2).find(arg=>arg!=='--memory')
if(baseline){
  const file=name=>pathToFileURL(resolve(baseline,'src/history',name+'.ts')).href
  variants.unshift({...await import(file('versions')),...await import(file('messageVersions'))})
}
console.log(process.version,process.platform,cpus()[0].model)

function revisions(count,descending){
  const rows=Array.from({length:count},(_,i)=>{
    const index=descending?count-i:20
    return {id:String(i),link:i?{parent:String(i-1),at:index,index,created:i,side:'answer'}:null}
  })
  return api=>{
    const at=api.versionIndex(rows)
    return Array.from({length:40},(_,i)=>at(String(count-1),i))
  }
}

// Use --memory only with builds using the Wasm logic module. Run first,
// before any other benchmark has grown either instance's linear memory.
if(process.argv.includes('--memory')){
  const run=revisions(10000,false)
  const outputs=[]
  for(const [i,dir] of (baseline?[baseline,null]:[null]).entries()){
    const {logic}=dir?await import(pathToFileURL(resolve(dir,'src/platform/logic.ts')).href):await import('../src/platform/logic.ts')
    const {memory}=logic().initSync()
    const bytes=memory.buffer.byteLength
    outputs.push(run(variants[i]))
    console.log(dir?'baseline':'current','10000 same slot + 40 lookups, Wasm linear memory growth (bytes)',memory.buffer.byteLength-bytes)
  }
  if(baseline)assert.deepEqual(outputs[0],outputs[1])
}
console.log('Warm p50/p95 ms, 21 samples, 5 warmups, includes bridge copies',
  variants.length===2?'(baseline / current)':'(current)')

function measure(name,run){
  const samples=variants.map(()=>[])
  for(let n=0;n<26;n++){
    const result=[]
    const order=[...variants.keys()]
    for(const i of n%2?order.reverse():order){
      const start=performance.now()
      result[i]=run(variants[i])
      const elapsed=performance.now()-start
      if(n>=5)samples[i].push(elapsed)
    }
    if(variants.length===2)assert.deepEqual(result[0],result[1])
  }
  console.log(name,...samples.map(times=>{
    times.sort((a,b)=>a-b)
    return times[10].toFixed(3)+'/'+times[19].toFixed(3)
  }))
}

function history(count,interval){
  const turns=[{prompt:{text:'Q'},answer:{text:'A'}}]
  return Array.from({length:count},(_,i)=>{
    const manual=i%interval===0
    const branch=i?{root:'0',parent:String(i-1),at:0,manual,kind:manual?'Ramo':'Nova resposta',
      change:manual?'context':'answer',thread:manual?undefined:String(i-i%interval)}:undefined
    return {id:String(i),updated:i,branch,turns,name:'Item '+i,organizedAt:i%7===0?i:undefined}
  })
}

// Compare mixed graphs, missing links, cycles and ties outside the timer.
if(variants.length===2){
  let seed=9987
  const next=n=>(seed=(Math.imul(seed,1664525)+1013904223)>>>0)%n
  for(let sample=0;sample<100;sample++){
    const size=10+next(40)
    const list=history(size,2+next(5))
    const rows=list.map(({id,branch},i)=>{
      if(!branch)return {id}
      const parent=String(next(sample%2?i:size+2))
      branch.parent=parent
      const at=next(6)
      return {id,link:branch.manual?null:{parent,at,index:next(4)?at:0,created:next(12),side:next(5)<2?'prompt':'answer'}}
    })
    // Keep the original first in cyclic samples. An active self-cycle was
    // invisible in 1.18.0 and has a separate explicit regression test.
    const active=list[sample%2?next(size):0]
    const results=variants.map(api=>{
      const at=api.versionIndex(rows)
      const groups=api.versionGroups(list,active.id)
      return [
        api.branchTree(active,list),api.branchTree(active,list,true),api.lineage(active,list),
        api.organizedHistory(list),groups.visible,
        rows.map(({id})=>[groups.head(id),groups.base(id),groups.metadata(id),groups.multiple(id),
          ...Array.from({length:6},(_,i)=>at(id,i,active.id))])
      ]
    })
    assert.deepEqual(results[0],results[1])
  }
  console.log('Parity OK: 100 seeded graphs')
}

const manual=history(12000,1)
const mixed=history(12000,4)
measure('12000 manual branches',api=>api.branchTree(manual[0],manual))
measure('12000 mixed collapsed',api=>api.branchTree(mixed[0],mixed))
measure('12000 mixed expanded',api=>api.branchTree(mixed[0],mixed,true))
measure('12000 organization',api=>api.organizedHistory(mixed))
measure('12000 visible groups',api=>api.versionGroups(mixed).visible)
for(const [count,descending] of [[8,false],[10000,false],[800,true]]){
  measure(count+' edits '+(descending?'descending':'same slot')+' + 40 lookups',revisions(count,descending))
}
