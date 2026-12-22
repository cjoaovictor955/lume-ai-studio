import { test } from 'node:test'
import assert from 'node:assert/strict'
import { session, direct } from '../src/direct.ts'
import { getModel, withModel } from '../shared/models.ts'
import type { ChatRequest } from '../shared/types.ts'

test('Pages envia GPT-5.6 Sol à OpenAI, respeita o esforço e remove a chave', async t => {
  const s = withModel(getModel('gpt-5.6-sol'))
  assert.equal(s.model, 'gpt-5.6-sol')
  assert.ok(getModel(s.model).efforts.includes('max'))
  const request: ChatRequest = { ...s, effort: 'max', messages: [{role:'user',text:'Teste'}] }
  const key = 'fixture-pages-direct'
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response('data: {"type":"response.output_text.delta","delta":"OK"}\n\ndata: {"type":"response.completed","response":{"output":[]}}\n\n'))
  const signal = new AbortController().signal
  assert.deepEqual(session('openai', key), {openai:true, anthropic:false, gemini:false, groq:false})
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
