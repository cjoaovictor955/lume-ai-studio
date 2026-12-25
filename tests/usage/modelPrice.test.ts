import test from 'node:test'
import assert from 'node:assert/strict'
import {catalog} from '../../shared/catalog.ts'
import {catalogModel,getModel,models} from '../../shared/models.ts'
import {priceFormatter} from '../../src/usage/modelPrice.ts'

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

test('OpenRouter converte a tarifa por token sem confundir preço inválido com zero',async()=>{
  const list=await catalog('openrouter','fixture',new AbortController().signal,async()=>Response.json({data:
    ['0.000000035','0','',null,'-1'].map((prompt,i)=>({id:'demo/m'+i,pricing:{prompt,completion:'0.000002'}}))}))
  assert.deepEqual(list.map(model=>priceFormatter({})(model)),['$0,035/$2','$0/$2','—','—','—'])
})
