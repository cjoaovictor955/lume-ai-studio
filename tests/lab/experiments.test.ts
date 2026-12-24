import test from 'node:test'
import assert from 'node:assert/strict'
import {answerKey,challenge,compareSample,envelope,experiment,gradeTrial,movement,resultsByModel,trialCosts,trialReport,wav} from '../../src/lab/experiments.ts'
import {gemini} from '../../server/providers/gemini.ts'
import {groq} from '../../server/providers/groq.ts'
import type {ChatRequest,ChatEvent} from '../../shared/types.ts'
import {registerStudio,forgetStudio,studioModel} from '../../shared/models.ts'

test('Ao editar a tarefa, não se aplica o gabarito anterior de texto ou imagem',()=>{
  assert.equal(answerKey(' Tarefa ','Tarefa',undefined,'0'),'0')
  assert.equal(answerKey('Outra tarefa','Tarefa',undefined,'0'),undefined)
  assert.equal(answerKey('Outra tarefa','Tarefa',' Valor ','0'),'Valor')
  assert.equal(answerKey('Tarefa','Tarefa','','0'),undefined)
  assert.equal(answerKey('Tarefa','Tarefa',undefined,undefined),undefined)
})

test('Reavaliar compara localmente e mantém votos e anonimato no relatório',()=>{
  const row={model:'privado',alias:'A',vote:true,batch:1,title:'Teste',elapsed:42,
    response:'  CAFe\u0301\n  preto ',expected:'Café preto'}
  const strict=gradeTrial(row,'exact')
  assert.equal(strict.match,false)
  const flexible=gradeTrial(strict,'flexible')
  assert.equal(flexible.match,true)
  assert.equal(strict.match,false)
  assert.equal(flexible.response,row.response)
  assert.equal(flexible.vote,true)
  assert.equal(gradeTrial(flexible,'exact').match,false)
  assert.equal(gradeTrial({...row,response:'cafe preto'},'flexible').match,false)
  const ungraded=gradeTrial({...row,expected:' '},'flexible')
  const totals=resultsByModel([flexible,ungraded]).get(row.model)
  assert.deepEqual(totals,{count:2,graded:1,hits:1,elapsed:84})
  const [hidden]=trialReport([flexible],{},false)
  assert.equal(hidden.grading,'flexible')
  assert.equal(hidden.match,true)
  assert.equal(hidden.model,'A')
  assert.doesNotMatch(JSON.stringify(hidden),/privado/)
})

test('A comparação sem ordem preserva linhas repetidas e diferenças de conteúdo',()=>{
  const row={model:'m',title:'Teste',elapsed:1,expected:'A\nB\nB',response:' B\r\nA \n\nB'}
  assert.equal(gradeTrial(row,'lines').match,true)
  assert.equal(gradeTrial({...row,response:'B\nA'},'lines').match,false)
  assert.equal(gradeTrial({...row,response:'B\na\nB'},'lines').match,false)
})

test('Um evento de texto vazio não antecipa a primeira resposta nem aciona a prévia',async()=>{
  const preview:string[]=[]
  const send=async function*():AsyncGenerator<ChatEvent>{
    yield {type:'text',delta:''}
    yield {type:'text',delta:'Olá'}
    yield {type:'done'}
  }
  const row=await experiment('gpt-5.4-mini','Teste',{text:'x'},new AbortController().signal,text=>preview.push(text),send)
  assert.deepEqual(preview,['Olá'])
  assert.ok(row.first!==undefined && row.first<=row.elapsed)
})

test('Um ID inválido nunca redireciona a amostra para o modelo padrão',async()=>{
  let requests=0
  const send=async function*():AsyncGenerator<ChatEvent>{
    requests++
    yield {type:'done'}
  }
  await assert.rejects(experiment('desconhecido','Teste',{text:'Privado'},new AbortController().signal,()=>{},send),/modelo de conversa/)
  assert.equal(requests,0)
})

test('Janelas locais curtas aceitam amostras pequenas e recusam excesso antes do envio',async()=>{
  const id='@studio:chat-00000000-0000-0000-0000-000000000001'
  registerStudio(studioModel(id,'Local',256))
  let requests=0
  const send=async function*(req:ChatRequest):AsyncGenerator<ChatEvent>{
    requests++
    assert.equal(req.model,id)
    yield {type:'text',delta:'ok'}
    yield {type:'done'}
  }
  try {
    const run=(text:string)=>experiment(id,'Teste',{text},new AbortController().signal,()=>{},send)
    assert.equal((await run('Olá')).response,'ok')
    await assert.rejects(run('x'.repeat(1000)),/janela/)
    assert.equal(requests,1)
  } finally {forgetStudio(id)}
})

test('A comparação valida ambos os modelos antes de qualquer envio e mede apenas respostas avaliadas',async()=>{
  const a='gemini-4-neon',b='qwen/qwen3.8-27b'
  const requests:ChatRequest[]=[]
  const send=async function*(req:ChatRequest):AsyncGenerator<ChatEvent>{
    requests.push(req)
    yield {type:'text',delta:req.model===a?'acerto':'outro'}
    yield {type:'done'}
  }
  const sample={text:'teste',expected:'acerto'}
  const run=async(audioWav?:string)=>{
    const rows=[]
    for await(const result of compareSample([a,b],'Teste',{...sample,audioWav},
      new AbortController().signal,()=>{},()=>{},send))rows.push(result)
    return rows
  }
  await assert.rejects(run('RIFF'),/Gemini/)
  assert.equal(requests.length,0)
  const [first,second]=await run()
  assert.ok(first && second)
  assert.deepEqual(requests.map(r=>r.model),[a,b])
  assert.deepEqual(requests[0]?.messages,requests[1]?.messages)
  assert.ok(requests.every(r=>!JSON.stringify(r).includes(sample.expected)))
  const stats=resultsByModel([{...first,elapsed:40},{...second,elapsed:10},{...first,match:undefined,elapsed:30}])
  assert.deepEqual(stats.get(a),{count:2,graded:1,hits:1,elapsed:70})
  assert.deepEqual(stats.get(b),{count:1,graded:1,hits:0,elapsed:10})
})

test('Cancelar entre A e B preserva o primeiro resultado e impede a próxima chamada',async()=>{
  const control=new AbortController()
  const started:string[]=[]
  const send=async function*():AsyncGenerator<ChatEvent>{
    yield {type:'text',delta:'ok'}
    yield {type:'done'}
  }
  const iter=compareSample(['gemini-4-neon','qwen/qwen3.8-27b'],'Teste',{text:'teste'},control.signal,
    key=>started.push(key),()=>{},send)
  const result=await iter.next()
  assert.ok(!result.done)
  assert.equal(result.value.response,'ok')
  control.abort()
  await assert.rejects(iter.next(),/aborted/i)
  assert.deepEqual(started,['gemini-4-neon'])
})

test('Experimentos produzem tarefas verificáveis em cinco dificuldades',()=>{
  for(let i=1;i<=5;i++){
    const {text,expected}=challenge('Memória longa',i)
    const key=text.match(/valor do registro (\d+)/)![1]
    assert.ok(text.split('\n').includes('Registro '+key+' / '+expected))
    const count=challenge('Conta encadeada',i,()=>0)
    assert.equal(count.expected,String(-4*i))
    const reverse=challenge('Palavra inversa',i)
    assert.equal(reverse.expected,[...reverse.text.split(' de ')[1].split('.')[0]].reverse().join(''))
    assert.equal(challenge('Ordenação',i,()=>0).expected,'-25')
    assert.equal(challenge('Rastreamento',i,()=>0).expected,i%2?'BACD':'ABCD')
  }
})
test('Mede variação real nas linhas, energia do áudio e metadados PCM',()=>{
  const prior=new Uint8ClampedArray(48*24*4),now=prior.slice()
  now.fill(255,48*4,48*8)
  const motion=movement(now,prior)
  assert.equal(motion.lines[1],1)
  assert.equal(motion.lines[2],0)
  assert.equal(motion.percent,100/24)
  assert.equal(movement(now,now).percent,0)
  const sample=new Float32Array([0,0,.5,-.5])
  assert.deepEqual(envelope(sample,2),[0,500])
  const bytes=Buffer.from(wav(sample,16000),'base64')
  assert.equal(bytes.toString('ascii',0,4),'RIFF')
  assert.equal(bytes.readUInt32LE(24),16000)
  assert.equal(bytes.readUInt32LE(40),8)
  assert.equal(bytes.readInt16LE(48),16384)
})
test('Sessão isolada não envia gabarito, ferramentas ou instruções e descarta respostas interrompidas',async()=>{
  const sample={text:'Tarefa sintética',expected:'alvo local'}
  const send=async function*(req:ChatRequest):AsyncGenerator<ChatEvent>{
    assert.equal(req.messages.length,1)
    assert.equal(req.messages[0].text,sample.text)
    assert.ok(!JSON.stringify(req).includes(sample.expected))
    assert.equal(req.system,'')
    assert.ok(!req.web && !req.code && !req.vcs && !req.capabilities)
    yield {type:'text',delta:'alvo local\n'}
    yield {type:'usage',input:50,output:4}
    yield {type:'done'}
  }
  const run=(fn:typeof send,signal=new AbortController().signal)=>experiment('qwen/qwen3.8-27b','Personalizado',sample,signal,()=>{},fn)
  const result=await run(send)
  assert.equal(result.match,true)
  assert.equal(result.output,4)
  assert.deepEqual(result.usage,{type:'usage',input:50,output:4})
  await assert.rejects(run(async function*(){yield {type:'text',delta:'parcial'}}),/interrompido/)
  await assert.rejects(run(async function*(){assert.fail('não deve enviar')},AbortSignal.abort()),/aborted/i)
})
test('Testes preservam o último uso com cache e sinalizam dados parciais',async()=>{
  const send=async function*():AsyncGenerator<ChatEvent>{
    yield {type:'text',delta:'ok'}
    yield {type:'usage',input:1,output:1}
    yield {type:'usage',input:100000,output:10000,cached:50000,reasoning:5000}
    yield {type:'done',partialUsage:true}
  }
  const row=await experiment('gpt-5.4-mini','Teste',{text:'x'},new AbortController().signal,()=>{},send)
  assert.equal(row.usage?.cached,50000)
  assert.equal(row.partialUsage,true)
  assert.ok(row.finishedAt)
  const rates={[row.model]:{input:2,cached:1,output:10,web:0}}
  const unknown={...row,usage:undefined,partialUsage:false,model:'other'}
  const costs=trialCosts([row,row,unknown],rates)
  assert.equal(costs.total.total,.5)
  assert.equal(costs.models.get(row.model)?.total,.5)
  assert.equal(costs.models.get('other')?.priced,0)
  const report=JSON.parse(JSON.stringify(trialReport([row,unknown],rates,true)))
  assert.equal(report[0].costUsd,.25)
  assert.equal(report[0].partialCost,true)
  assert.equal(report[1].costUsd,null)
})
test('Exportação cega oculta modelo, aviso e cobrança até a revelação',()=>{
  const model='@openrouter:private'
  const trial={alias:'B',batch:3,model,warning:'provider '+model,title:'Teste',response:'ok',elapsed:5,
    usage:{type:'usage' as const,input:10,output:25,costUsd:.123}}
  const hidden=JSON.stringify(trialReport([trial],{},false))
  assert.doesNotMatch(hidden,/openrouter|provider|costUsd|0\.123/)
  assert.equal(JSON.parse(hidden)[0].model,'B')
  const revealed=JSON.parse(JSON.stringify(trialReport([trial],{},true)))[0]
  assert.equal(revealed.model,model)
  assert.equal(revealed.costUsd,.123)
  assert.equal(revealed.estimatedCost,false)
})
test('Uma contagem inválida não vira uma cobrança zero',async()=>{
  const send=async function*():AsyncGenerator<ChatEvent>{
    yield {type:'text',delta:'ok'}
    yield {type:'usage',input:-1,output:2}
    yield {type:'done'}
  }
  const row=await experiment('gpt-5.4-mini','Teste',{text:'x'},new AbortController().signal,()=>{},send)
  assert.equal(row.usage,undefined)
  assert.equal(row.input,undefined)
  assert.equal(trialCosts([row],{}).total.missing,1)
  const free={...row,model:'@openrouter:free',usage:{type:'usage' as const,input:2,output:1,costUsd:0}}
  const report=JSON.parse(JSON.stringify(trialReport([row,free],{},true)))
  assert.equal(report[0].costUsd,null)
  assert.equal(report[1].costUsd,0)
})
test('WAV só chega ao adaptador do Gemini escolhido e o recorte visual chega ao de visão',async t=>{
  const signal=new AbortController().signal
  const audioWav=wav(new Float32Array([.15,-.25]),16000)
  const mock=t.mock.method(globalThis,'fetch',async (_url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body))
    let event
    if(body.contents){
      assert.deepEqual(body.contents[0].parts[0],{inlineData:{mimeType:'audio/wav',data:audioWav}})
      event={candidates:[{content:{parts:[{text:'áudio'}]},finishReason:'STOP'}]}
    }else{
      assert.equal(body.messages[0].content[1].image_url.url,'data:image/jpeg;base64,YWJj')
      event={choices:[{delta:{content:'imagem'},finish_reason:'stop'}]}
    }
    return new Response('data: '+JSON.stringify(event)+'\n\n',{headers:{'Content-Type':'text/event-stream'}})
  })
  const send=async function*(req:ChatRequest){yield* (req.provider==='groq'?groq:gemini)(req,'fixture',signal)}
  const audio={text:'Teste',audioWav}
  await assert.rejects(experiment('qwen/qwen3.8-27b','Som',audio,signal,()=>{},send),/Gemini/)
  assert.equal(mock.mock.callCount(),0)
  assert.equal((await experiment('gemini-4-neon','Som',audio,signal,()=>{},send)).response,'áudio')
  const image={text:'teste',files:[{mime:'image/jpeg' as const,name:'recorte.jpg',data:'YWJj'}]}
  assert.equal((await experiment('qwen/qwen3.8-27b','Visual',image,signal,()=>{},send)).response,'imagem')
  assert.equal(mock.mock.callCount(),2)
})
