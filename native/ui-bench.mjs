// Compare the operations performed on each React snapshot, including the
// initial projection. The reference must be a trusted Lume source tree.
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {cpus} from 'node:os'
import {existsSync} from 'node:fs'
import {newAnswer} from '../src/chat/chat.ts'

async function load(root){
  const get=path=>import(pathToFileURL(resolve(root,'src',path)).href)
  const {versionGroups}=await get('history/versions.ts')
  const {prepareSearch,searchDocuments}=await get('history/versions.ts')
  const {sidebarRows}=await get('history/workspace.ts')
  const {outlineRows}=await get('chat/outlineRows.ts')
  const prepare=existsSync(resolve(root,'src/history/sidebar.ts'))
    ? (await get('history/sidebar.ts')).prepareSidebar
    : rows=>active=>{
        const groups=versionGroups(rows,active)
        return {groups,recent:sidebarRows(groups)}
      }
  const texts=prepareSearch?list=>prepareSearch(list).texts:list=>searchDocuments(list).map(d=>d.text)
  return {prepare,outlineRows,texts}
}

const roots=[...process.argv.slice(2),'.']
const versions=await Promise.all(roots.map(load))
console.log(process.version,process.platform,cpus()[0].model,roots,'3 warmups + 21 samples, p50/p95 ms')
function measure(name,run){
  const samples=versions.map(()=>[])
  for(let pass=0;pass<24;pass++){
    const results=[]
    for(let j=0;j<versions.length;j++){
      const i=(pass+j)%versions.length
      const start=performance.now()
      results[i]=run(versions[i],i,pass)
      if(pass>=3)samples[i].push(performance.now()-start)
    }
    for(let i=1;i<versions.length;i++)assert.deepEqual(results[i],results[0])
  }
  console.log(name,...samples.map(values=>{
    values.sort((a,b)=>a-b)
    return values[10].toFixed(3)+'/'+values[19].toFixed(3)
  }))
}

const rows=Array.from({length:5000},(_,i)=>({
  id:'chat-'+i,updated:5000-i,label:'Reunião '+i,starred:i%47===0,
  branch:i%11===1,draft:i%37===5,pending:false,
  ...(i%11===1?{thread:'chat-'+(i-1),parent:'chat-'+(i-1),automatic:true,
    link:{parent:'chat-'+(i-1),at:0,index:0,side:'answer',created:i}}:{})
}))
measure('5k chats • create sidebar',api=>api.prepare(rows.slice())('chat-2').recent)
const views=versions.map(api=>api.prepare(rows))
measure('5k chats • switch to 10 chats',(_,i,pass)=>{
  const picks=[]
  for(let j=0;j<10;j++){
    const active='chat-'+(11*(10*pass+j)+2)
    const {recent}=views[i](active)
    picks.push(recent.length,recent[0].id,recent[pass+j].label)
  }
  return picks
})
measure('5k chats • select another revision',(_,i,pass)=>views[i]('chat-'+(11*pass+1)).recent)

const turns=Array.from({length:10000},(_,i)=>({
  prompt:{role:'user',text:(i%137===0?'Reunião geral ':'Projeto técnico ')+i},
  answer:{...newAnswer('local'),text:'Resposta '+i},favoritePrompt:i%19===0
}))
measure('10k turns • open first page',api=>api.outlineRows(turns,'Anexo')('','Tudo',60))
const library=[{id:'chat',name:'Planejamento',turns}]
measure('10k turns • prepare worker texts',api=>api.texts(library))
measure('10k turns • first query',api=>api.outlineRows(turns,'Anexo')('reuniao','Tudo',60))
const find=versions.map(api=>api.outlineRows(turns,'Anexo'))
measure('10k turns • type and refine',(_,i,pass)=>{
  return ['re','reu','reuni','reuniao','reuniao geral','reuniao geral '+pass].map(q=>find[i](q,'Tudo',60))
})
measure('10k turns • change filters',(_,i)=>['Favoritos','Web','Raciocínio','Código','Tudo'].map(f=>find[i]('',f,60)))
