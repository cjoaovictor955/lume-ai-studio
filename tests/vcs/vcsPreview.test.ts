import assert from 'node:assert/strict'
import test from 'node:test'
import type { ChatEvent, ChatRequest } from '../../shared/types.ts'
import { forgetStudio, getModel, registerStudio, studioModel, withModel } from '../../shared/models.ts'
import { previewPlan, testInstructions, appendGuide, firstDifference, previewStats } from '../../src/vcs/vcsPreview.ts'
import { estimate, newAnswer, type Keys } from '../../src/chat/chat.ts'
import { dollars } from '../../src/usage/pricing.ts'

const access: Keys = {groq:true, openai:false, openrouter:false, gemini:false, anthropic:false, deepseek:false}
const settings = withModel(getModel('qwen/qwen3.8-27b'))
const signal = new AbortController().signal

test('Guia só inclui campos preenchidos e conserva instruções anteriores literalmente', () => {
  const system = '  Prioridade A\n\n'
  assert.equal(appendGuide('', {}), '')
  assert.equal(appendGuide(system, {task:'  '}), system)
  assert.equal(appendGuide(system, {format:'JSON', task:'Resuma\no texto'}),
    system + '\n\nTarefa\nResuma\no texto\n\nFormato\nJSON')
  assert.equal(appendGuide('', {context:'A', role:'B'}), 'Papel\nB\n\nContexto\nA')
})

test('Gabarito local compara linhas de Windows e conta colunas sem dividir um emoji', () => {
  assert.equal(firstDifference('abc\r\ndef','abc\ndef'), undefined)
  assert.deepEqual(firstDifference('ok\n🎯 1', 'ok\n🎯 2'), {line:2,column:3})
  assert.deepEqual(firstDifference('abc ', 'abc'), {line:1,column:4})
  assert.deepEqual(firstDifference('abc', 'abc '), {line:1,column:4})
})

test('Prévia mantém resumo separado e soma uso e cache com as tarifas do perfil', async () => {
  const stages: string[] = []
  const result = await testInstructions(settings, access, 'oi', signal, {
    update: answer => stages.push(answer.stage + '/' + answer.text)
  }, async function*() {
    yield {type:'status', stage:'reasoning'}
    yield {type:'summary', delta:'Resumo'}
    yield {type:'usage', input:100, cached:50, output:10, reasoning:4}
    yield {type:'text', delta:'Oi!'}
    yield {type:'usage', input:200, cached:100, output:30, reasoning:10}
    yield {type:'done'}
  })
  assert.deepEqual(stages, ['reasoning/','reasoning/','answer/Oi!'])
  assert.equal(result.summary,'Resumo')
  assert.equal(result.text,'Oi!')
  assert.ok(result.finishedAt)
  const stats = previewStats(result, '.pessoa', key => {
    assert.equal(key,'lume.rates.1.pessoa')
    return JSON.stringify({[settings.model]:{input:10,cached:2,output:5,web:0}})
  })
  assert.deepEqual(stats.tokens,{input:'300',cached:'150',output:'40',reasoning:'14'})
  assert.equal(stats.cost, '≈ ' + dollars(.002))
  assert.equal(stats.partial,false)
})

test('Custo desconhecido, dados parciais e tarifa real zero são estados distintos', () => {
  const answer = newAnswer(settings.model)
  assert.equal(previewStats(answer,'',()=>null).cost,'—')
  answer.usage={type:'usage',input:10,output:40}
  answer.partialUsage=true
  const stats=previewStats(answer,'',()=>{throw Error('falha no navegador')})
  assert.equal(stats.ratesUnavailable,true)
  assert.equal(stats.partial,true)
  assert.match(stats.cost,/^≈ .*\*$/)
  const reported = newAnswer('@openrouter:openrouter/free')
  reported.usage={...answer.usage,costUsd:0}
  assert.equal(previewStats(reported,'',()=>null).cost,dollars(0))
})

test('Prévia envia apenas a pergunta e o sistema literal com os parâmetros escolhidos', async () => {
  const system = '  Minhas regras\n'
  const text = ' Pergunta  '
  const original = {...settings, system, web:true, code:true, image:true, maxTokens:1024, temperature:0, topP:.6,
    capabilities:[{name:'lume_skill_0'}], audioWav:'privado', vcs:{id:'segredo',name:'Nome',locked:true}}
  const snapshot = structuredClone(original)
  const requests: ChatRequest[] = []
  const send = async function*(request:ChatRequest, received:AbortSignal):AsyncGenerator<ChatEvent> {
    assert.equal(received,signal)
    requests.push(request)
    yield {type:'model',id:'alternativo'}
    yield {type:'summary',delta:'interno'}
    yield {type:'text',delta:'olá'}
    yield {type:'text',delta:'!'}
    yield {type:'usage',input:20,output:4}
    yield {type:'warning',message:'limite'}
    yield {type:'done'}
  }
  const plan = previewPlan(original, access, text)
  assert.equal(plan.input, estimate(system) + estimate(text) + 8)
  assert.equal(requests.length,0)
  const updates:string[]=[]
  const result=await testInstructions(original, access, text, signal, value=>updates.push(value), send)
  assert.deepEqual(requests.map(req=>JSON.parse(JSON.stringify(req))), [{
    provider:'groq', model:'qwen/qwen3.8-27b', effort:'auto', system, maxTokens:1024, temperature:0, topP:.6,
    web:false, code:false, image:false, messages:[{role:'user',text}],
  }])
  assert.deepEqual(updates,['olá','olá!'])
  assert.equal(result.text,'olá!')
  assert.equal(result.warning,'limite')
  assert.equal(result.servedModel,'alternativo')
  assert.equal(result.usage?.input,20)
  assert.equal(result.usage?.output,4)
  assert.ok(result.elapsed>=0)
  assert.deepEqual(original,snapshot)
  assert.equal(previewPlan(settings,access,text).request?.system,'')
})

test('Modelo, acesso e parâmetros inválidos bloqueiam o envio sem redirecionar para outro provedor', async () => {
  let calls = 0
  const send = async function*():AsyncGenerator<ChatEvent> {
    calls++
    yield {type:'done'}
  }
  const check=(s=settings, text='olá', keys=access)=>testInstructions(s,keys,text,signal,()=>{},send)
  for(const model of ['ausente','@paint:openai:gpt-image-1','@studio:chat-00000000-0000-0000-0000-000000000001','gpt-5.4']){
    await assert.rejects(check({...settings,model}),/modelo de conversa/)
  }
  await assert.rejects(check(settings,'olá',{...access,groq:false}),/chave/)
  await assert.rejects(check(settings,'  '),/pergunta/)
  for(const patch of [{temperature:NaN},{maxTokens:2},{repetition:1},{topP:1.01}]){
    await assert.rejects(check({...settings,...patch}),/parâmetros/)
  }
  assert.equal(calls,0)
})

test('Janela local reserva a saída configurada antes de testar e não exige chave externa', () => {
  const model=studioModel('@studio:chat-00000000-0000-0000-0000-000000000003','Local',256)
  registerStudio(model)
  try {
    const input={...withModel(model),maxTokens:100}
    assert.equal(previewPlan(input,access,'Olá').request?.model,model.id)
    assert.equal(previewPlan({...input,system:'x'.repeat(600)},access,'Olá').request,undefined)
  } finally {forgetStudio(model.id)}
})

test('Prévia usa cache válido do VCS e restringe Top-P por modelo',()=>{
  const gpt=withModel(getModel('gpt-6.2-sol'))
  const promptCache={provider:'openai',mode:'explicit',ttl:'30m'} as const
  const enabled={...access,openai:true,deepseek:true}
  assert.deepEqual(previewPlan({...gpt,promptCache},enabled,'Olá').request?.promptCache,promptCache)
  const flash=getModel('@deepseek:deepseek-flash')
  const pro=getModel('@deepseek:deepseek-v4-pro')
  const s={...withModel(flash),effort:'none' as const,temperature:0,topP:0.5}
  assert.equal(previewPlan(s,enabled,'Olá').request,undefined)
  assert.equal(withModel(flash,s).topP,undefined)
  assert.equal(previewPlan(withModel(flash,s),enabled,'Olá').request?.temperature,0)
  assert.equal(previewPlan(withModel(pro,s),enabled,'Olá').request?.topP,0.5)
})

test('Cancelar ou receber resposta incompleta, vazia ou com ferramenta nunca conclui a prévia', async () => {
  const run=(events:ChatEvent[],control?:AbortController)=>testInstructions(settings,access,'olá',control?.signal??signal,
    ()=>control?.abort(),async function*(){yield* events})
  const text:ChatEvent={type:'text',delta:'parcial'}
  await assert.rejects(run([text]),/interrompida/)
  await assert.rejects(run([{type:'done'}]),/não retornou/)
  await assert.rejects(run([{type:'error',message:'erro simulado'}]),/simulado/)
  await assert.rejects(run([{type:'invoke',name:'lume_skill_0',args:'{}'}]),/apenas texto/)
  await assert.rejects(run([text,{type:'done'}],new AbortController()),{name:'AbortError'})
})
