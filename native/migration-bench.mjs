// Compare a checkout with an isolated 1.36.0 source tree, including its own
// generated Wasm. No live provider, credentials or user data required.
import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {resolve} from 'node:path'
import {pathToFileURL,fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
if(!process.argv[2]||resolve(process.argv[2])===resolve(root))throw Error('Supply a separate reference directory')
async function api(dir){
  const load=path=>import(pathToFileURL(resolve(dir,'src',path+'.ts')).href)
  const [chat,markdown,workspace,versions,vcs,voice,pricing]=await Promise.all([
    'chat/chat','chat/streamMarkdown','history/workspace','history/versions','vcs/vcsDifference',
    'voice/voiceHistory','usage/pricing'
  ].map(load))
  return {chat,markdown,workspace,versions,vcs,voice,pricing}
}
const builds=await Promise.all([api(process.argv[2]),api(root)])
const samples=21,warmup=6
console.log(process.version,process.platform,process.arch,cpus()[0].model)
console.log('p50/p95 ms per case, reference / candidate. Alternating order, '+warmup+' warmups + '+samples+' samples.')
function compare(label,batch,run){
  const times=[[],[]]
  for(let j=0;j<warmup+samples;j++){
    const out=[]
    for(const i of [j%2,1-j%2]){
      const start=performance.now()
      for(let k=0;k<batch;k++)out[i]=run(builds[i])
      const duration=(performance.now()-start)/batch
      if(j>=warmup)times[i].push(duration)
    }
    assert.deepStrictEqual(out[0],out[1],label)
  }
  const stats=times.map(a=>{
    a.sort((x,y)=>x-y)
    return [a[10],a[19]].map(x=>x.toFixed(4)).join('/')
  })
  console.log(label,...stats)
}
const model='gpt-5.4-mini'
const sentence='Entrega com acentos, números 123 e um emoji 🌎.'
const turns=Array.from({length:1000},(_,i)=>({
  prompt:{role:'user',text:'Resumo '+i},
  answer:{role:'assistant',model,text:sentence.repeat(5)+i,sources:[],queries:[],scripts:[],summary:'Plano'}
}))
const chat={turns,settings:{system:'Sumarize.'}}
const docs='## Texto\n\n'+(sentence+'\n\n').repeat(2450)
const windows=Array.from({length:72},(_,i)=>docs.slice(0,12000+i*1200))
const rows=turns.map((_,i)=>({id:'row-'+i,updated:2000-i,label:'Reunião '+i,named:false,
  opening:'Proposta '+i,draft:false,branch:false,pending:false}))
function metered(count,interval,readEvery){
  return ({chat})=>{
    const meter=chat.textMeter()
    try {
      let total=0
      for(let i=0;i<count;i++){
        meter.add(i%4?'texto':'🚀',i*interval)
        if(readEvery && i%readEvery===0)total+=meter.tokens()
      }
      const {speed,delivery}=meter.finish()
      return {tokens:meter.tokens(),speed,delivery,total}
    }finally{meter.dispose?.()}
  }
}
compare('meter/2000',10,metered(2000,33,0))
compare('meter/live/2000',10,metered(2000,33,1))
compare('meter/hour/3600',5,metered(3600,1000,0))
compare('markdown/72',1,({markdown})=>{
  let prev
  for(const text of windows)prev=markdown.sampleReply(text,prev)
  return prev.display
})
compare('export/1000',3,({chat:api})=>api.exportParts(chat))
compare('sidebar/1000',4,({workspace,versions})=>{
  const view=versions.versionSnapshot(rows)
  try{return workspace.sidebarRows(view)}
  finally{view.native.free()}
})
compare('VCS/diff/120k',2,({vcs})=>vcs.differenceContext(docs+'A',docs+'B'))
compare('VCS/early/120k',3,({vcs})=>vcs.differenceContext('A'+docs,'B'+docs))
compare('voice/1000',6,({voice})=>voice.voiceSeed(chat,80000,true,''))
compare('voice/full/1000',2,({voice})=>voice.voiceSeed(chat,180000,false,''))
compare('rates/1000',2,({pricing})=>{
  let total=0
  for(let i=0;i<1000;i++)total+=pricing.rateFor(model,i*1000,{},1735790400000).input
  return total
})
