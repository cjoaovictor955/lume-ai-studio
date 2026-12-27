import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {getModel,withModel} from '../shared/models.ts'
import {newAnswer} from '../src/chat/chat.ts'
import * as current from '../src/chat/context.ts'

// Optional argument: path to a trusted checkout with the previous planner.
const baseline=process.argv[2] && await import(pathToFileURL(resolve(process.argv[2],'src/chat/context.ts')).href)
const planners=baseline?[baseline,current]:[current]
const config=withModel(getModel('gpt-5.6-sol'))
console.log(process.version,process.platform,cpus()[0].model)
console.log('Preview p50/p95 ms, warm, including ranking, selection, excerpts and bridge copies',
  baseline?'(baseline / current)':'(current)')

function measure(mode,turns,settings,draft,ceiling){
  const times=planners.map(()=>[])
  for(let r=0;r<26;r++){
    const prompt={role:'user',text:draft(r)}
    const results=[]
    for(const i of r%2===0?planners.keys():[...planners.keys()].reverse()){
      const start=performance.now()
      results[i]=planners[i].previewContext(turns,settings,prompt,ceiling)
      const elapsed=performance.now()-start
      if(r>=5)times[i].push(elapsed)
    }
    if(baseline){
      assert.deepEqual(results[0],results[1])
      if(r===25)assert.deepEqual(baseline.prepare(turns,settings,prompt,ceiling),
        current.prepare(turns,settings,prompt,ceiling))
    }
  }
  console.log(turns.length,mode,...times.map(samples=>{
    samples.sort((a,b)=>a-b)
    return samples[10].toFixed(3)+'/'+samples[19].toFixed(3)
  }))
}

// Keep each planner's immutable turn cache cold. Opening has already counted
// tokens but the first word still needs the normalized search keys.
function firstWord(mode,source){
  const settings={...config,compact:true}
  const times=planners.map(()=>[])
  for(let r=0;r<13;r++){
    const results=[]
    for(const i of r%2===0?planners.keys():[...planners.keys()].reverse()){
      const turns=source.map(t=>({...t,prompt:{...t.prompt},answer:{...t.answer}}))
      planners[i].previewContext(turns,settings,{role:'user',text:''},31000)
      const start=performance.now()
      results[i]=planners[i].previewContext(turns,settings,{role:'user',text:'docu'},31000)
      if(r>=2)times[i].push(performance.now()-start)
    }
    if(baseline)assert.deepEqual(results[0],results[1])
  }
  console.log(source.length,'first word p50 ms',mode,...times.map(t=>t.sort((a,b)=>a-b)[5].toFixed(3)))
}

const typing=r=>'documento infraestrutura '+'replanejamento-orcamentario-final'.slice(0,4+r)
const plain={...config,web:false,code:false,image:false}
const previous={role:'user',text:'Pergunta'}
const answer={...newAnswer(plain.model),text:'Código 東京, exemplo de resposta — '.repeat(12000),
  usage:{type:'usage',input:800,output:124005,reasoning:5}}
answer.inputBasis=current.inputBasis(current.prepare([],plain,previous),plain,previous,answer)
assert.ok(answer.inputBasis)
measure('calibrated long reply',[{prompt:previous,answer}],plain,typing)
for(const count of [1000,5000]){
  const turns=Array.from({length:count},(_,i)=>({
    pinned:i===150,
    prompt:{role:'user',text:'Pergunta '+i+' '+'O documento e o projeto de infraestrutura. '.repeat(8)},
    answer:{...newAnswer(config.model),text:'Resposta '+i+' '+'Análise de registros e conclusões técnicas. '.repeat(35)}
  }))
  // Start with no prebuilt term filters, as when opening a long conversation.
  measure('typing',turns,{...config,compact:true},typing,31000)
  measure('choice',turns,config,typing,31000)
  measure('draft exceeds ceiling',turns,{...config,compact:true},typing,4)
  for(const mode of ['compact','rolling','repeated','new query']){
    const settings={...config,compact:mode!=='rolling',rolling:mode==='rolling'}
    measure(mode,turns,settings,r=>{
      const suffix=mode==='new query'?r:0
      const terms=Array.from({length:19},(_,i)=>'keyword'+i+'a'+suffix)
      return terms.join(' ')+' consulta'+(mode==='repeated'?0:r)
    },31000)
  }
  const dense=turns.map(t=>({...t,answer:{...t.answer,text:'漢字'.repeat(900)}}))
  measure('typing CJK history',dense,{...config,compact:true},typing,31000)
  if(count===5000){
    firstWord('Portuguese',turns)
    firstWord('Portuguese with punctuation',turns.map(t=>({...t,
      answer:{...t.answer,text:'“Análise” — informações e ações do projeto. '.repeat(35)}})))
    firstWord('CJK',dense)
    firstWord('ASCII',turns.map(t=>({...t,answer:{...t.answer,text:'Registro e resultados. '.repeat(64)}})))
  }
  const short=turns.map((_,i)=>({prompt:{role:'user',text:'Pergunta '+i},
    answer:{...newAnswer(config.model),text:'Resposta '+i}}))
  measure('full history',short,config,typing)
  const links=short.map(t=>({...t,answer:{...t.answer,sources:Array.from({length:8},(_,j)=>({
    type:'source',title:'Referência '+j,url:'https://example.org/'+j+'x'.repeat(500)
  }))}}))
  measure('full history with long links',links,config,typing)
}

// First cross the single ranking window, then span several. Include the
// real preview, cost of crossing the Wasm boundary, pins and stable ties.
for(const count of [65537,200000]){
  const turns=Array.from({length:count},(_,i)=>({
    pinned:i%10001===3,
    prompt:{role:'user',text:'Pergunta '+i+(i%7===0?' documento exemplo ':i%5===4?' exemplo ':'')},
    answer:{...newAnswer(config.model),text:'Resposta '+i+' com detalhes e esclarecimentos.'}
  }))
  for(const compact of [true,false]){
    measure(compact?'compact':'rolling',turns,{...config,compact,rolling:!compact},r=>'documento exemplo '+r,31000)
  }
}
