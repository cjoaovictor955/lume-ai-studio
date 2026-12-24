import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getModel, withModel } from '../../shared/models.ts'
import { groq } from '../../server/providers/groq.ts'
import { direct, session } from '../../src/models/direct.ts'
import type { ChatRequest } from '../../shared/types.ts'

const request: ChatRequest = {
  ...withModel(getModel('openai/gpt-oss-20b')), effort: 'low', maxTokens: 150, system: 'Em português',
  messages: [{ role: 'user', text: 'Leia', files: [{ name: 'a.txt', mime: 'text/plain', data: 'Olá' }] }],
}
const signal = new AbortController().signal
const fixture = 'fixture-groq-test'
async function collect(stream: ReturnType<typeof groq>) {
  const events = []
  for await (const event of stream) events.push(event)
  return events
}
function sse(...chunks: unknown[]) {
  return new Response(chunks.map(chunk => 'data: ' + JSON.stringify(chunk) + '\n\n').join('') + 'data: [DONE]\n\n')
}

test('Groq transmite a cota uma única vez e preserva zero',async t=>{
  t.mock.method(globalThis,'fetch',async()=>{
    const response=sse({choices:[{delta:{content:'Olá'}}]},{choices:[{finish_reason:'stop'}]})
    response.headers.set('x-ratelimit-remaining-requests','0')
    response.headers.set('x-ratelimit-remaining-tokens','501')
    return response
  })
  const events=await collect(groq(request,fixture,signal))
  assert.deepEqual(events.filter(e=>e.type==='quota'),[{type:'quota',requests:0,tokens:501}])
})

test('Groq no Pages usa apenas a chave do provedor e separa raciocínio, texto e uso', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async (_url: string, _init: RequestInit) => sse(
    { choices: [{ delta: { reasoning: 'Análise', signature: 'privado' } }] },
    { choices: [{ delta: { content: 'OK' } }] },
    { choices: [{ finish_reason: 'stop' }], x_groq: { usage: { prompt_tokens: 79, completion_tokens: 17 } } }))
  session('groq', fixture)
  t.after(() => { session('groq') })
  const events = await collect(direct(request, signal))
  assert.deepEqual(events, [
    { type: 'status', stage: 'reasoning' }, { type: 'summary', delta: 'Análise' },
    { type: 'status', stage: 'answer' }, { type: 'text', delta: 'OK' },
    { type: 'usage', input: 79, output: 17, reasoning: undefined }, { type: 'done' },
  ])
  const [url, options] = fetch.mock.calls[0].arguments
  assert.equal(url, 'https://api.groq.com/openai/v1/chat/completions')
  assert.ok(options)
  assert.equal(new Headers(options.headers).get('authorization'), 'Bearer ' + fixture)
  const body = JSON.parse(String(options.body))
  assert.equal(body.model, 'openai/gpt-oss-20b')
  assert.equal(body.reasoning_effort, 'low')
  assert.equal(body.include_reasoning, true)
  assert.equal(body.max_completion_tokens, 150)
  assert.deepEqual(body.messages, [{ role: 'system', content: 'Em português' }, { role: 'user', content: 'Leia\n\nArquivo a.txt\nOlá' }])
})

test('Qwen na Groq separa o raciocínio e preserva o esforço escolhido ou padrão', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => sse(
    { choices: [{ delta: { content: 'OK' }, finish_reason: 'stop' }] }))
  for (const effort of ['auto', 'none', 'low', 'medium', 'high'] as const) {
    await collect(groq({ ...request, model: 'qwen/qwen3.8-27b', effort }, fixture, signal))
    const body = JSON.parse(String(fetch.mock.calls.at(-1)?.arguments[1]?.body))
    assert.equal(body.include_reasoning, true)
    assert.equal(body.reasoning_format, undefined)
    assert.equal(body.reasoning_effort, effort === 'auto' ? undefined : effort)
  }
})

test('Groq bloqueia anexos incompatíveis antes da chamada', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => sse())
  const messages: ChatRequest['messages'] = [{ role: 'user', text: '', files: [{ name: 'a.pdf', mime: 'application/pdf', data: 'QQ==' }] }]
  await assert.rejects(groq({ ...request, messages }, fixture, signal).next(), /PDF/)
  assert.equal(fetch.mock.callCount(), 0)
})

test('Groq sinaliza limite, transmissão interrompida e erro sem vazar o retorno bruto', async t => {
  const chunks = [
    { choices: [{ finish_reason: 'length' }] },
    { choices: [{ delta: { content: 'Parcial' } }] },
    { error: { message: 'segredo' } },
  ]
  t.mock.method(globalThis, 'fetch', async () => sse(chunks.shift()))
  const run = () => collect(groq(request, fixture, signal))
  await assert.rejects(run(), /Limite/)
  await assert.rejects(run(), /interrompida/)
  await assert.rejects(run(), { message: 'A Groq interrompeu a geração.' })
})
