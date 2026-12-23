import test from 'node:test'
import assert from 'node:assert/strict'
import {challenge,compareSample,envelope,experiment,movement,resultsByModel,wav} from '../src/experiments.ts'
import {gemini} from '../server/gemini.ts'
import {groq} from '../server/groq.ts'
import type {ChatRequest,ChatEvent} from '../shared/types.ts'
import {registerStudio,forgetStudio,studioModel} from '../shared/models.ts'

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
  await assert.rejects(run(async function*(){yield {type:'text',delta:'parcial'}}),/interrompido/)
  await assert.rejects(run(async function*(){assert.fail('não deve enviar')},AbortSignal.abort()),/aborted/i)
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
