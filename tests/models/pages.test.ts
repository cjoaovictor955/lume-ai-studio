import { test } from 'node:test'
import assert from 'node:assert/strict'
import { IDBFactory } from 'fake-indexeddb'
import { applyEvent, modelTitle, newAnswer, restoreSettings, storedSettings } from '../../src/chat/chat.ts'
import { session, direct, manageKeys } from '../../src/models/direct.ts'
import { getModel, withModel } from '../../shared/models.ts'
import type { ChatRequest } from '../../shared/types.ts'

test('Pages envia GPT-5.6 Sol à OpenAI, respeita o esforço e remove a chave', async t => {
  const s = withModel(getModel('gpt-5.6-sol'))
  assert.equal(s.model, 'gpt-5.6-sol')
  assert.ok(getModel(s.model).efforts.includes('max'))
  const request: ChatRequest = { ...s, effort: 'max', messages: [{role:'user',text:'Teste'}] }
  const key = 'fixture-pages-direct'
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response('data: {"type":"response.output_text.delta","delta":"OK"}\n\ndata: {"type":"response.completed","response":{"output":[]}}\n\n'))
  const signal = new AbortController().signal
  assert.deepEqual(session('openai', key), {openai:true, anthropic:false, gemini:false, groq:false, openrouter:false, deepseek:false})
  const result = []
  for await (const event of direct(request, signal)) result.push(event)
  assert.equal(result.at(-1)?.type, 'done')
  const [url, init] = fetch.mock.calls[0].arguments
  assert.ok(init && typeof init.body === 'string')
  assert.equal(url, 'https://api.openai.com/v1/responses')
  assert.equal(new Headers(init.headers).get('Authorization'), 'Bearer ' + key)
  assert.ok(!init.body.includes(key))
  assert.equal(JSON.parse(init.body).reasoning.effort, 'max')
  assert.equal(JSON.parse(init.body).model, 'gpt-5.6-sol')
  session('openai')
  await assert.rejects(direct(request, signal).next(), /chave/)
  assert.equal(fetch.mock.callCount(), 1)
})

test('Pages mantém chaves isoladas mesmo quando o OpenRouter oferece um modelo da Groq', async t => {
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
  t.after(() => {
    Reflect.deleteProperty(globalThis,'indexedDB')
    session('groq'); session('deepseek'); session('openrouter')
  })
  const testFetch = t.mock.method(globalThis,'fetch',async () => new Response(
    'data: {"model":"exemplo/modelo-efetivo","choices":[{"delta":{"content":"Oi"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n'))
  const signal = new AbortController().signal
  const model = getModel('@openrouter:openai/gpt-oss-20b')
  assert.equal(model.provider,'openrouter')
  assert.match(modelTitle(model.id),/^OpenRouter · /)
  const input:ChatRequest = {...withModel(model),messages:[{role:'user',text:'Mensagem'}]}
  await manageKeys('groq','fixture-only-groq')
  await manageKeys('deepseek','fixture-only-deepseek',true)
  await assert.rejects(direct(input,signal).next(),/chave/)
  await assert.rejects(direct({...input,provider:'groq'},signal).next(),/modelo/)
  await manageKeys('openrouter','fixture-only-router',true)
  assert.equal((await manageKeys()).openrouter,true)
  assert.equal(testFetch.mock.callCount(),0)
  let answer = newAnswer(input.model)
  for await (const event of direct(input,signal)) answer = applyEvent(answer,event,100)
  assert.equal(answer.model,input.model)
  assert.equal(answer.servedModel,'exemplo/modelo-efetivo')
  assert.equal(answer.text,'Oi')
  const [url,init] = testFetch.mock.calls[0].arguments
  assert.equal(url,'https://openrouter.ai/api/v1/chat/completions')
  assert.equal(new Headers(init?.headers).get('authorization'),'Bearer fixture-only-router')
  assert.equal(JSON.parse(String(init?.body)).model,'openai/gpt-oss-20b')
  assert.equal(init?.redirect,'error')
  const state = await manageKeys('openrouter')
  assert.equal(state.openrouter,false)
  assert.equal(state.deepseek,true)
  assert.equal(state.groq,true)
  await assert.rejects(direct(input,signal).next(),/chave/)
  const ds = {...input,...withModel(getModel('@deepseek:deepseek-flash'))}
  assert.equal(ds.provider,'deepseek')
  const events = []
  for await (const event of direct(ds,signal)) events.push(event)
  assert.equal(events.at(-1)?.type,'done')
  const [dsUrl,dsInit] = testFetch.mock.calls[1].arguments
  assert.equal(new URL(String(dsUrl)).origin,'https://api.deepseek.com')
  assert.equal(new Headers(dsInit?.headers).get('authorization'),'Bearer fixture-only-deepseek')
  assert.equal(testFetch.mock.callCount(),2)
})

test('Um modelo personalizado do OpenRouter conserva janela e esforço do catálogo ao reabrir', () => {
  const model = getModel('@openrouter:demo/modelo-dinamico')
  const restored = restoreSettings({...withModel(model),effort:'high',limits:{
    context:160000,maxOutput:12000,efforts:['auto','none','high','inválido']
  }})
  assert.equal(restored.effort,'high')
  assert.equal(restored.provider,'openrouter')
  assert.deepEqual(storedSettings(restored).limits,{context:160000,maxOutput:12000,efforts:['auto','none','high']})
})
