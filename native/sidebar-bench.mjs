import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'

// Compare immutable React inputs and sidebar output. Exclude storage and rendering.
const roots=[...process.argv.slice(2),'.']
const versions=await Promise.all(roots.map(root=>import(pathToFileURL(resolve(root,'src/history/sidebar.ts')).href)))
console.log(process.version,process.platform,cpus()[0].model,roots,'5 warmups + 41 samples, p50/p95 ms')
function measure(name,run){
  const samples=versions.map(()=>[])
  for(let pass=0;pass<46;pass++){
    const results=[]
    for(let j=0;j<versions.length;j++){
      const i=(pass+j)%versions.length
      const start=performance.now()
      results[i]=run(versions[i],i,pass)
      if(pass>=5)samples[i].push(performance.now()-start)
    }
    for(let i=1;i<versions.length;i++)assert.deepEqual(results[i],results[0])
  }
  console.log(name,...samples.map(values=>{
    values.sort((a,b)=>a-b)
    return values[20].toFixed(3)+'/'+values[38].toFixed(3)
  }))
}
for (const size of [5000,20000]){
  const rows=Array.from({length:size},(_,i)=>({
    id:'chat-'+i,updated:size-i,label:'Reunião '+i,opening:'Pergunta '+i,named:false,starred:i%47===3,
    branch:i%11===2,draft:i%37===5,pending:false,
    ...(i%11===2?{thread:'chat-'+(i-1),parent:'chat-'+(i-1),automatic:true,
      link:{parent:'chat-'+(i-1),at:0,index:0,side:'answer',created:i}}:{})
  }))
  measure(size+' build',api=>api.prepareSidebar(rows.slice())('chat-0').recent)
  const states=versions.map(api=>api.recentState(rows.slice()))
  const views=versions.map((api,i)=>api.prepareSidebar(states[i].structure))
  measure(size+' select',(_,i,pass)=>views[i]('chat-'+(11*pass+2)).recent)
  measure(size+' select + navigation',(_,i,pass)=>{
    const id='chat-'+(11*pass+2)
    const view=views[i](id)
    return [view.recent,view.groups.navigation(id)?.(id,0)]
  })
  for(const action of ['draft','updated','favorite']){
    measure(size+' '+action,(api,i,pass)=>{
      const prev=states[i],row=prev.rows[0]
      const next=action==='draft'?{...row,draft:!row.draft,draftVisible:!row.draft}:
        action==='updated'?{...row,updated:size+pass+1}:{...row,starred:!row.starred,organizedAt:1+pass}
      const state=states[i]=api.updateRecent(prev,row.id,next)
      if(state.structure!==prev.structure)views[i]=api.prepareSidebar(state.structure)
      const view=views[i](row.id,state.rows[0])
      return [view.recent,view.groups.metadata(row.id),view.groups.multiple(row.id)]
    })
  }
}
