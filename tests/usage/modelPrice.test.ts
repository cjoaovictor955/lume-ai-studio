import test from 'node:test'
import assert from 'node:assert/strict'
import {catalog} from '../../shared/catalog.ts'
import {catalogModel,getModel,models} from '../../shared/models.ts'
import {priceFormatter} from '../../src/usage/modelPrice.ts'
import {rateFor,listedRates} from '../../src/usage/pricing.ts'

test('A cotação usa uma única leitura da tarifa dinâmica para entrada e saída',()=>{
  for(const model of [getModel('gpt-5.4-mini'),{...catalogModel('openrouter','demo/m'),catalogPrice:{input:5,output:10}}]){
    let n=0
    const price=priceFormatter({get [model.id](){return {input:++n,output:10*n,cached:0,web:0}}})
    assert.equal(price(model),'$1/$10')
    assert.equal(price(model),'$2/$20')
  }
})

test('Seletor e custo usam a mesma tarifa de pico da DeepSeek em UTC',()=>{
  const flash=getModel('@deepseek:deepseek-flash')
  const peak=Date.parse('2026-12-23T06:00:00Z')
  assert.equal(priceFormatter({},peak)(flash),'$0,3/$1,2')
  assert.equal(priceFormatter({},peak-1)(flash),'$0,15/$0,6')
  assert.equal(priceFormatter({[flash.id]:{input:1,cached:0,output:2,web:0}},peak)(flash),'$1/$2')
})

test('Versões datadas conhecidas da OpenAI preservam tarifas, faixas e empresa',()=>{
  const id='gpt-5.4-2026-01-01'
  const snapshot=catalogModel('openai',id)
  assert.deepEqual(listedRates(snapshot.id),listedRates('gpt-5.4'))
  assert.deepEqual(rateFor(snapshot.id,272001,{}),rateFor('gpt-5.4',272001,{}))
  assert.equal(priceFormatter({})(snapshot,272001),'$5/$22,5')
  const custom={'gpt-5.4':{input:1,output:2,cached:0,web:0}}
  assert.deepEqual(rateFor(snapshot.id,272001,custom),custom['gpt-5.4'])
  const specific={input:3,output:4,cached:0,web:0}
  const exact={...custom,[snapshot.id]:specific}
  assert.equal(priceFormatter(exact)(snapshot),'$3/$4')
  assert.deepEqual(rateFor(snapshot.id,272001,exact),specific)
  for(const other of [catalogModel('groq',id),catalogModel('openai','claude-sonnet-5-6-2026-01-01'),catalogModel('openai','ft:'+id)]){
    assert.equal(listedRates(other.id),undefined)
    assert.equal(priceFormatter(custom)(other),'—')
  }
  assert.equal(priceFormatter({})(catalogModel('openai','text-embedding-3-small')),'$0,02/$0')
})

test('O seletor mostra entrada/saída, aceita valores locais e distingue gratuito de desconhecido',()=>{
  const price=priceFormatter({})
  assert.equal(price(getModel('gpt-5.6-sol'),272000),'$5/$30')
  assert.equal(price(getModel('gpt-5.6-sol'),272001),'$10/$45')
  assert.equal(price(getModel('gpt-5.4-mini'),272001),'$0,75/$4,5')
  assert.equal(price(getModel('gpt-5.4-mini')),'$0,75/$4,5')
  assert.equal(price(catalogModel('openai','gpt-5.4-mini-2026-01-01')),'$0,75/$4,5')
  assert.equal(price(catalogModel('groq','gpt-5.4-mini')),'—')
  assert.equal(price(getModel('@openrouter:openrouter/free')),'$0/$0')
  assert.equal(priceFormatter({'gpt-5.4-mini':{input:25,output:50,cached:1,web:0}})(getModel('gpt-5.4-mini')),'$25/$50')
  assert.deepEqual(models.filter(m=>price(m)==='—').map(m=>m.id),['llama-3.1-8b-instant','llama-3.3-70b-versatile'])
})

test('A cotação complementar acompanha o modelo e dá prioridade à tarifa local válida',()=>{
  const model={...catalogModel('openai','gpt-4o')}
  const local={input:2,cached:0,output:5,web:-1}
  const format=priceFormatter({[model.id]:local})
  assert.equal(format(model),'$2,5/$10')
  local.web=0
  assert.equal(format(model),'$2/$5')
  local.output=NaN
  model.apiId='gpt-live-1.2'
  assert.equal(format(model),'$0,05/min')
  model.provider='groq'
  assert.equal(format(model),'—')
})

test('OpenRouter converte a tarifa por token sem confundir preço inválido com zero',async()=>{
  const list=await catalog('openrouter','fixture',new AbortController().signal,async()=>Response.json({data:
    ['0.000000035','0','',null,'-1'].map((prompt,i)=>({id:'demo/m'+i,pricing:{prompt,completion:'0.000002'}}))}))
  assert.deepEqual(list.map(model=>priceFormatter({})(model)),['$0,035/$2','$0/$2','—','—','—'])
})
