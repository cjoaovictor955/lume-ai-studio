// node native/memory-bench.mjs [trusted previous checkout, e.g. .cache/release-1270]
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {cpus} from 'node:os'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'

// Node loads both the embedded kernels and the generated logic.wasm via
// synchronous constructors. Observe those instances without loading extras.
async function sample(root,count){
  const memories=new Map()
  WebAssembly.Instance=class extends WebAssembly.Instance {
    constructor(...args){
      super(...args)
      // Node's TypeScript loader (Amaro) has its own Wasm instance.
      // It is part of process RSS, but not Lume's linear memory.
      if(this.exports.transformSync)return
      const {memory,term_filter,score,__wbindgen_malloc}=this.exports
      assert.ok(memory instanceof WebAssembly.Memory)
      memories.set(memory,term_filter?'rank':score?'context':__wbindgen_malloc?'logic':'other')
    }
  }
  const load=file=>import(pathToFileURL(resolve(root,file)).href)
  const {getModel,withModel}=await load('shared/models.ts')
  const {newAnswer}=await load('src/chat/chat.ts')
  const {previewContext}=await load('src/chat/context.ts')
  const settings={...withModel(getModel('gpt-5.6-sol')),compact:true}
  const turns=Array.from({length:count},(_,i)=>({
    pinned:i%10001===3,
    prompt:{role:'user',text:'Pergunta '+i+(i%7===0?' documento exemplo ':i%5===4?' exemplo ':'')},
    answer:{...newAnswer(settings.model),text:'Resposta '+i+' com detalhes e esclarecimentos.'}
  }))
  const prompt={role:'user',text:'documento exemplo'}
  global.gc()
  const before=process.memoryUsage()
  const preview=previewContext(turns,settings,prompt,31000)
  global.gc()
  const after=process.memoryUsage()
  // Keep both the input and the weakly keyed caches live across GC.
  assert.ok(preview.omitted>0 && preview.omitted<turns.length && !preview.tooLarge)
  const linear={}
  for(const [memory,name] of memories)linear[name]=(linear[name]??0)+memory.buffer.byteLength
  assert.ok(linear.rank && linear.context,'Expected native ranking and selection')
  return {preview,linear,heap:after.heapUsed,heapDelta:after.heapUsed-before.heapUsed,
    rss:after.rss,rssDelta:after.rss-before.rss}
}

const mib=n=>(n/1024/1024).toFixed(3)
function range(samples,key){
  const values=samples.map(s=>s[key]).sort((a,b)=>a-b)
  return mib(values[1])+' ['+mib(values[0])+', '+mib(values[2])+']'
}

if(process.argv[2]==='--sample'){
  console.log(JSON.stringify(await sample(process.argv[3],Number(process.argv[4]))))
}else{
  const roots={current:resolve(import.meta.dirname,'..')}
  if(process.argv[2])roots.previous=resolve(process.argv[2])
  console.log(process.version,process.platform,cpus()[0].model)
  console.log('First compact preview, 31000 tokens, 3 fresh processes per case, post-GC MiB')
  console.log('Median [min, max], delta from loaded turns. RSS overlaps heap and Lume Wasm. Do not add.')
  for(const count of [5000,200000]){
    const reports=new Map(Object.keys(roots).map(label=>[label,[]]))
    let reference
    for(let i=0;i<3;i++){
      const labels=[...reports.keys()]
      for(const label of i%2?labels:labels.reverse()){
        const result=JSON.parse(execFileSync(process.execPath,
          ['--expose-gc',process.argv[1],'--sample',roots[label],String(count)],
          {encoding:'utf8',timeout:60000}))
        reference??=result.preview
        assert.deepEqual(result.preview,reference)
        reports.get(label).push(result)
      }
    }
    console.log(count,'turns,',reference.omitted,'omitted,',reference.tokens,'tokens')
    for(const [label,samples] of reports){
      const {linear}=samples[0]
      for(const s of samples)assert.deepEqual(s.linear,linear)
      console.log(label,{
        heap:range(samples,'heap'),heapDelta:range(samples,'heapDelta'),
        rss:range(samples,'rss'),rssDelta:range(samples,'rssDelta'),
        wasm:mib(Object.values(linear).reduce((a,b)=>a+b,0)),
        modules:Object.fromEntries(Object.entries(linear).map(([name,n])=>[name,mib(n)]))
      })
    }
  }
}
