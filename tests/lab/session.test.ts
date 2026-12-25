import test from 'node:test'
import assert from 'node:assert/strict'
import {comparisons,toggleVote,trialReport,type Trial} from '../../src/lab/experiments.ts'
import {LabDrafts,makeRound,newDraft,resultList,runRound,type Round} from '../../src/lab/session.ts'
import type {ChatEvent,ChatRequest} from '../../shared/types.ts'

test('Rascunhos isolam exercícios homônimos e preservam nível, enunciado, padrão e gabarito local',()=>{
  const drafts=new LabDrafts()
  const first={...newDraft('Texto','Personalizado'),taskText:'Pergunta',manual:'Resposta'}
  const generated={...newDraft('Imagem','Contar formas',4),manual:''}
  const other=drafts.switch(first,'Imagem','Personalizado')
  assert.equal(other.taskText,'')
  assert.equal(other.manual,undefined)
  const text=drafts.switch(generated,'Texto')
  assert.deepEqual(text,first)
  const restored=drafts.switch(text,'Imagem')
  assert.deepEqual(restored,generated)
  assert.ok(restored.pattern && 'circles' in restored.pattern)
  assert.equal(restored.pattern.circles.length,72)
  assert.equal(new LabDrafts().switch(restored,'Texto','Personalizado').taskText,'')
})

test('Falha em B mantém A e repete somente B com o mesmo recorte e sem enviar o gabarito',async()=>{
  const requests:ChatRequest[]=[]
  const send=async function*(request:ChatRequest):AsyncGenerator<ChatEvent>{
    requests.push(request)
    if(requests.length===2){yield {type:'error',message:'falhou'};return}
    yield {type:'text',delta:'ok'}
    yield {type:'done'}
  }
  const round=makeRound(7,'Vídeo',{text:'Tarefa',expected:'segredo',span:'1–2 s',
    files:[{mime:'image/jpeg',data:'YWJj',name:'frame.jpg'}]},['gemini-4-neon','gpt-5.4-mini'],true)
  const rows:Trial[]=[]
  let pending=round
  async function run(input:Round){
    for await(const trial of runRound(input,new AbortController().signal,next=>{pending=next},()=>{},send))rows.push(trial)
  }
  await assert.rejects(run(round),/falhou/)
  assert.equal(requests.length,2)
  assert.equal(rows.length,1)
  assert.equal(rows[0].alias,'A')
  assert.equal(pending.offset,1)
  await run(pending)
  assert.deepEqual(requests.map(row=>row.model),[...round.order,round.order[1]])
  assert.deepEqual(requests[1],requests[2])
  assert.doesNotMatch(JSON.stringify(requests),/segredo/)
  assert.deepEqual(rows.map(row=>[row.batch,row.alias,row.span]),[[7,'A','1–2 s'],[7,'B','1–2 s']])
  assert.doesNotMatch(JSON.stringify(trialReport(rows,{},false)),/gemini|gpt-5/)
})

test('Uma rodada rejeitada na validação não inicia envio nem oferece retomada',async()=>{
  const invalid=makeRound(1,'Texto',{text:'Tarefa'},['gemini-4-neon','desconhecido'],false)
  const send=async function*():AsyncGenerator<ChatEvent>{assert.fail('envio inesperado')}
  const run=runRound(invalid,new AbortController().signal,()=>assert.fail('retomada indevida'),()=>{},send)
  await assert.rejects(run.next(),/modelo de conversa/)
})

test('Falha na primeira resposta deixa os dois envios pendentes sem novas chamadas automáticas',async()=>{
  const round=makeRound(2,'Texto',{text:'Tarefa'},['gemini-4-neon','gpt-5.4-mini'],true)
  let calls=0
  const send=async function*():AsyncGenerator<ChatEvent>{
    calls++
    yield {type:'error',message:'indisponível'}
  }
  const pending:Round[]=[]
  const run=runRound(round,new AbortController().signal,next=>pending.push(next),()=>{},send)
  await assert.rejects(run.next(),/indisponível/)
  assert.equal(calls,1)
  assert.deepEqual(pending,[round])
})

test('Filtros incluem os dois lados da rodada sem confundir votos já encerrados com pendentes',()=>{
  const base={model:'x',title:'Teste',response:'x',elapsed:5}
  const rows:Trial[]=[base,...[3,2,1].flatMap(batch=>[
    {...base,batch,alias:'B',model:'y',response:'y',match:false},
    {...base,batch,alias:'A',match:true}
  ])]
  const voted=toggleVote(rows,3,'B',1)
  const {different,pending}=comparisons(voted,'exact',1)
  assert.deepEqual([...pending],[2])
  assert.deepEqual(resultList(voted,different,pending,'pending').map(({row})=>row.alias),['B','A'])
  assert.deepEqual(resultList(voted,different,pending,'pairs').map(({id})=>id),[6,5,4,3,2,1])
  assert.deepEqual(resultList(voted,different,pending,'misses').map(({id})=>id),[6,4,2])
  assert.deepEqual(resultList(voted,different,pending,'hits').map(({id})=>id),[5,3,1])
  assert.deepEqual(resultList(voted,different,pending,'ungraded').map(({id})=>id),[7])
  assert.equal(resultList(voted,different,pending,'all').length,7)
})
