import {IDBFactory,IDBKeyRange} from 'fake-indexeddb'
import {strict as assert} from 'node:assert'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {cpus} from 'node:os'
import {conversation,newAnswer} from '../src/chat/chat.ts'
import {getModel,withModel} from '../shared/models.ts'
import {empty,openWorkspace} from '../src/history/workspace.ts'

const reference=process.argv.slice(2).find(arg=>arg!=='--cold')
const prior=reference && await import(pathToFileURL(resolve(reference,'src/history/workspace.ts')).href)
globalThis.indexedDB=new IDBFactory()
globalThis.IDBKeyRange=IDBKeyRange
const cold=process.argv.includes('--cold')
const fail=()=>assert.fail('blocked')
console.log(process.version,process.platform,cpus()[0].model,cold?'cold':'warm','fake-indexeddb, 3 warmups + 20 samples, p50/p95 ms')
const cases=[[1200,0,4],[240,65536,4]]
if(cold)cases.push([1200,0,16])
for(const [count,size,turns] of cases){
  const suffix='.bench'+size+'-'+turns
  const current=await openWorkspace(fail,suffix)
  const stores=prior?[await prior.openWorkspace(fail,suffix),current]:[current]
  const settings=withModel(getModel())
  const payload='a'.repeat(size)
  for(let i=0;i<count;i++){
    const chat=conversation(settings)
    chat.turns=Array.from({length:turns},(_,j)=>({
      prompt:{role:'user',text:'Pergunta '+i+' '+j,...(j===0&&size?{files:[{name:'dados',mime:'text/plain',data:payload}]}:{})},
      answer:{...newAnswer(settings.model),text:'Texto com conteúdo e decisões. '.repeat(12)}
    }))
    await current.save(empty(chat))
  }
  const measurements=stores.map(()=>[])
  for(let i=0;i<23;i++){
    const results=[]
    for(const index of i%2?[...stores.keys()].reverse():stores.keys()){
      const open=prior && index===0?prior.openWorkspace:openWorkspace
      const store=cold?await open(fail,suffix):stores[index]
      const start=performance.now()
      results[index]=await store.list()
      const elapsed=performance.now()-start
      if(i>=3)measurements[index].push(elapsed)
    }
    assert.equal(results[0].length,count)
    if(prior)assert.deepEqual(results[1],results[0])
  }
  console.log(count,'chats,',turns,'turns,',size,'attachment bytes per chat',...measurements.map(a=>{
    a.sort((x,y)=>x-y)
    return a[9].toFixed(2)+'/'+a[18].toFixed(2)
  }))
}
