import {test} from 'node:test'
import assert from 'node:assert/strict'
import {conversation,estimate,forApi,newAnswer,sessionUsage,textMeter,type Answer,type Turn} from '../../src/chat/chat.ts'
import {conversationCost,costLabel,dollars,incomplete,listedRates,overrides,rateFor} from '../../src/usage/pricing.ts'
import {models,withModel} from '../../shared/models.ts'
import {editAnswer} from '../../src/history/versions.ts'

const mini='gpt-5.4-mini', groq='openai/gpt-oss-20b'
const usage={type:'usage' as const,input:1000,output:200,cached:400,reasoning:180}
const free={input:0,cached:0,output:0,web:0}
function turn(model=mini,fields:Partial<Answer>={}):Turn{
  return {prompt:{role:'user',text:'Mensagem'},answer:{...newAnswer(model),text:'Texto',usage,...fields}}
}
const near=(a:number,b:number)=>assert.ok(Math.abs(a-b)<1e-12, a+' != '+b)

test('O medidor incremental e o contexto usam o mesmo peso para texto longo, CJK e emojis divididos',()=>{
  const meter=textMeter()
  let text='',ms=0
  for (const part of ['葡萄です','\uD83C','\uDF47','Olá ', '☀️'.repeat(30000)]) {
    text+=part
    meter.add(part,ms+=1000)
    assert.equal(meter.tokens(),estimate(text))
  }
  const chinese=textMeter()
  chinese.add('葡萄',100)
  chinese.add('水果',1200)
  assert.deepEqual(chinese.finish().speed,{median:2,peak:2})
})

test('Custo por modelo e último turno separa cache, não soma raciocínio duas vezes e cobra chamadas, não consultas',()=>{
  const history=[turn(mini,{queries:['a','b'],usage:{...usage,webCalls:1},priorUsage:[{...usage,webCalls:0}]}),turn(groq)]
  const {total,models,last}=conversationCost(history)
  const a=models.get(mini)!
  assert.equal(incomplete(a),false)
  near(a.input,.0009)
  near(a.cached,.00006)
  near(a.saved,.00054)
  near(a.output,.0018)
  near(a.web,.01)
  near(a.total,.01276)
  near(last.total,.000208)
  near(total.total,a.total+last.total)
  assert.equal(total.priced,3)
  assert.equal(total.calls,1)
  assert.deepEqual(last,models.get(groq))
})

test('Limite longo calculado em cada rodada, cache faz parte do total de entrada',()=>{
  const a=rateFor('gpt-5.4',272000,{})!
  assert.deepEqual(a,{input:2.5,cached:.25,output:15,web:.01})
  assert.deepEqual(rateFor('gpt-5.4',272001,{}),{input:5,cached:.5,output:22.5,web:.01})
  const v={...usage,input:180000}
  const {total}=conversationCost([turn('gpt-5.4',{usage:v,priorUsage:[v]})])
  near(total.total,2*(179600*2.5+400*.25+200*15)/1e6)
  assert.equal(rateFor(mini,300000,{})?.input,.75)
})

test('Preço de pico usa UTC, ignora o fim de semana e respeita a tarifa fixa',()=>{
  const id='@deepseek:deepseek-flash'
  const peak=Date.parse('2026-12-23T06:00:00Z')
  assert.equal(rateFor(id,100,{},peak)?.input,.3)
  assert.equal(rateFor(id,100,{},Date.parse('2026-12-23T10:00:00Z'))?.input,.15)
  assert.equal(rateFor(id,100,{},Date.parse('2026-12-26T06:00:00Z'))?.input,.15)
  assert.deepEqual(rateFor(id,100,{[id]:free},peak),free)
})

test('Custo preserva a versão da OpenAI e aplica a faixa longa da família',()=>{
  const id='@openai:gpt-5.4-2026-01-01'
  const {total,models}=conversationCost([turn(id,{usage:{...usage,input:300000}})])
  assert.equal(incomplete(total),false)
  assert.deepEqual([...models.keys()],[id])
  near(total.total,(299600*5+400*.5+200*22.5)/1e6)
})

test('Valor informado pelo OpenRouter prevalece sobre tabela e tarifas próprias, inclusive zero e BYOK',()=>{
  const id='@openrouter:openai/gpt-oss-20b'
  const {total,last}=conversationCost([
    turn(id,{usage:{...usage,costUsd:.001,webCalls:3,byok:true}}),
    turn(id,{usage:{...usage,costUsd:0}}),
  ],{[id]:{...free,web:8}})
  assert.equal(total.total,.001)
  assert.equal(total.reportedCount,2)
  assert.equal(total.web,0)
  assert.equal(incomplete(total),true)
  assert.equal(costLabel(last),dollars(0))
  assert.equal(conversationCost([turn(groq,{usage:{...usage,costUsd:50}})]).total.reportedCount,0)
})

test('Um dado ausente ou inválido não transforma o gasto em zero nem atribui preço de outra empresa',()=>{
  const id='@groq:gpt-5.4-mini'
  assert.equal(listedRates(id),undefined)
  for(const t of [turn(id),turn(mini,{usage:undefined}),turn(mini,{usage:{...usage,output:-1}}),turn(42 as unknown as string)]){
    const {total}=conversationCost([t])
    assert.equal(incomplete(total),true)
    assert.equal(costLabel(total),'—')
  }
  const row=conversationCost([turn(mini,{partialUsage:true,usage:{...usage,cached:1001}})]).total
  assert.equal(row.unknownCache,true)
  near(row.input,.00075)
  assert.match(costLabel(row),/\*$/)
  assert.equal(incomplete(conversationCost([turn(mini,{queries:['x'],priorUsage:[{...usage,webCalls:0}]})]).total),true)
  assert.ok(dollars(.00000001).startsWith('< '))
})

test('Tarifas locais filtram dados corrompidos e preservam um plano gratuito',()=>{
  const saved=overrides(JSON.stringify({[groq]:free,[mini]:{...free,input:-1},wrong:free,'@openai:abc':{...free,output:'3'}}))
  assert.deepEqual(saved,{[groq]:free})
  assert.deepEqual(overrides('not JSON'),{})
  assert.deepEqual(overrides('[]'),{})
  const {total}=conversationCost([turn(groq)],saved)
  assert.equal(total.total,0)
  assert.equal(total.priced,1)
  assert.equal(incomplete(total),false)
})

test('Edição e regeneração preservam o custo sem transmitir uso ou texto antigo para o modelo',()=>{
  const original=conversation(withModel(models[0]))
  original.turns=[turn(),turn()]
  const changed=editAnswer(original,0,'Nova',true,[{model:groq,usage}])
  const final=editAnswer(changed,0,'Versão',false)
  const {total}=conversationCost(final.turns)
  assert.equal(total.priced,2)
  near(total.total,.00138+.000208)
  assert.equal(sessionUsage(final.turns).input,2000)
  assert.equal(original.turns[0].answer.text,'Texto')
  assert.deepEqual(forApi(final.turns),[
    {role:'user',text:'Mensagem',files:undefined},{role:'assistant',text:'Versão',files:undefined}
  ])
})
