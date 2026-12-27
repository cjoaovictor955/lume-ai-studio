import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {getModel,withModel} from '../shared/models.ts'
import {newAnswer} from '../src/chat/chat.ts'
import * as current from '../src/account/syncHistory.ts'

// Optional argument: a trusted checkout with the previous history planner.
const baseline=process.argv[2] && await import(pathToFileURL(resolve(process.argv[2],'src/account/syncHistory.ts')).href)
const versions=baseline?[baseline,current]:[current]
console.log(process.version,process.platform,process.arch,cpus()[0].model)
console.log('Synthetic, no network or storage. 3 warmups + 21 alternating samples, p50/p95 ms',
  baseline?'(baseline / current)':'(current)')
async function measure(label,operation) {
  const times=versions.map(()=>[])
  for(let round=0;round<24;round++){
    const results=[]
    for(const i of round%2?[...versions.keys()].reverse():versions.keys()){
      const start=performance.now()
      results[i]=await operation(versions[i])
      const elapsed=performance.now()-start
      if(round>=3)times[i].push(elapsed)
    }
    if(baseline){
      assert.deepEqual(results[0],results[1])
      if(typeof results[0]!=='string'){
        const plans=results.map(r=>r.plan ?? r)
        assert.equal(JSON.stringify(plans[0].next),JSON.stringify(plans[1].next))
        assert.deepEqual([...plans[0].changes.keys()],[...plans[1].changes.keys()])
      }
    }
  }
  console.log(label,...times.map(samples=>{
    samples.sort((a,b)=>a-b)
    return samples[10].toFixed(3)+'/'+samples[19].toFixed(3)
  }))
}

const part=new Uint8Array(6*1024*1024)
for(let i=0;i<part.length;i++)part[i]=(i*31+i%17)&255
console.log('Base64 path',typeof part.toBase64==='function'?'Uint8Array.toBase64':'Rust Wasm')
const first=performance.now()
const encoded=current.base64(part)
console.log('First call 6 MiB (ms)',(performance.now()-first).toFixed(3))
assert.equal(encoded,Buffer.from(part).toString('base64'))
await measure('Base64 6 MiB',v=>v.base64(part))
const digest=part.subarray(0,32)
await measure('Base64 1000 × 32 bytes',v=>{
  let result=''
  for(let i=0;i<1000;i++)result+=v.base64(digest)
  return result
})

const settings=withModel(getModel())
function chat(i,count) {
  return {id:String(i).padStart(36,'0'),updated:i,settings,temporary:false,
    turns:Array.from({length:count},(_,j)=>({
      prompt:{role:'user',text:'Pergunta '+i+' / '+j+' 🚀'},
      answer:{...newAnswer(settings.model),text:'Ação e contexto. 中文 👋 '.repeat(30)+j}
    }))}
}
const chats=Array.from({length:1000},(_,i)=>chat(i,1))
const remote=JSON.parse(JSON.stringify(chats))
const drafts=new Set()
const {next:base}=await current.mergeHistory(chats,[],{},drafts)
await measure('Merge 1000 equal',v=>v.mergeHistory(chats,remote,base,drafts))
await measure('Merge 1000 local only',v=>v.mergeHistory(chats,[],{},drafts))
for(let i=0;i<chats.length;i+=10){
  chats[i].name='Novo nome'
  remote[i+1].starred=true
}
const file={id:'test',version:'2'}
const data=await current.compress(remote)
const db={cloudSnapshot:async()=>({chats,base,recent:[],file:file.id})}
await measure('Prepare 1000 (100 local + 100 remote edits), including gzip',
  v=>v.prepareHistory(db,{suffix:'.test',file,data}))
const large=[chat(1,5000)]
const replica=JSON.parse(JSON.stringify(large))
await measure('Merge 1 equal, 5000 turns',v=>v.mergeHistory(large,replica,{},drafts))
for(const rows of [large,Array.from({length:50},(_,i)=>chat(i,100))]){
  const data=await current.compress(rows)
  const recent=rows.map(c=>({id:c.id,version:'1'}))
  const db={cloudSnapshot:async()=>({chats:rows,base:{},recent,file:file.id})}
  await measure('Delta '+rows.length+' × '+rows[0].turns.length+' equal, including gzip',
    v=>v.historyDelta(db,{suffix:'.test',file,data}))
}
