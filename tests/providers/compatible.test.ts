import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deepseek, openrouter } from '../../server/providers/compatible.ts'
import { PublicError } from '../../server/transport.ts'
import type { ChatEvent, ChatRequest } from '../../shared/types.ts'
import { direct, session } from '../../src/models/direct.ts'

const router: ChatRequest = {
  provider: 'openrouter', model: '@openrouter:openrouter/free', effort: 'auto', system: 'Em português',
  web: false, code: false, image: false, maxTokens: 800,
  messages: [
    { role: 'user', text: 'Olá' }, { role: 'assistant', text: 'Oi' },
    { role: 'user', text: 'Leia', files: [{ name: 'a.txt', mime: 'text/plain', data: 'ação' }] },
  ],
}
const seek: ChatRequest = { ...router, provider: 'deepseek', model: '@deepseek:deepseek-flash', effort: 'max' }
const signal = new AbortController().signal
const fixture = 'fixture-router-test'
const other = 'fixture-seek-test'
const usage = { prompt_tokens: 45, prompt_tokens_details:{cached_tokens:0}, completion_tokens: 21, completion_tokens_details: { reasoning_tokens: 17 } }
const answer = { choices: [{ delta: { content: 'OK' } }] }
const stop = { choices: [{ finish_reason: 'stop' }] }
const limit = { choices: [{ finish_reason: 'length' }] }

async function collect(stream: AsyncIterable<ChatEvent>) {
  const events: ChatEvent[] = []
  for await (const event of stream) events.push(event)
  return events
}

function sse(...chunks: object[]) {
  const body = chunks.map(chunk => 'data: ' + JSON.stringify(chunk) + '\r\n\r\n').join('')
  return new Response(': keep-alive\r\n\r\n' + body + 'data: [DONE]\r\n\r\n')
}

test('OpenRouter mantém a cobrança final, inclusive zero e BYOK, sem somar custos do upstream', async t => {
  let cost=0
  t.mock.method(globalThis,'fetch',async()=>sse(
    answer,{ ...stop, usage }, { choices:[],usage:{ cost,is_byok:true,cost_details:{upstream_inference_cost:4} } },
    { choices:[],usage:{ ...usage,cost:-1,is_byok:'no' } }))
  for(cost of [0,.0000123]){
    const records=(await collect(openrouter(router,fixture,signal))).filter(e=>e.type==='usage')
    assert.deepEqual(records,[{type:'usage',input:45,output:21,cached:0,reasoning:17,costUsd:cost,byok:true}])
  }
  const [record]=(await collect(deepseek(seek,other,signal))).filter(e=>e.type==='usage')
  assert.equal(record.costUsd,undefined)
  assert.equal(record.byok,undefined)
})

test('Mudança do total invalida um preço preliminar e não aceita cobrança em texto',async t=>{
  t.mock.method(globalThis,'fetch',async()=>sse(
    {...answer,usage:{...usage,cost:.1}}, {...stop,usage:{...usage,completion_tokens:30,cost:'0.10'}}))
  const [record]=(await collect(openrouter(router,fixture,signal))).filter(e=>e.type==='usage')
  assert.equal(record.costUsd,undefined)
  assert.equal(record.output,30)
})

test('Pages separa chaves, opções e raciocínios publicados em conversas simultâneas', async t => {
  const routerUrl = 'https://openrouter.ai/api/v1/chat/completions'
  const seekUrl = 'https://api.deepseek.com/chat/completions'
  const model = 'openai/gpt-oss-20b:free'
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string, _init: RequestInit) => url === routerUrl
    ? sse({ model, choices: [{ delta: { reasoning: 'Resumo', reasoning_details: [
        { type: 'reasoning.summary', summary: 'Resumo' }, { text: 'privado' },
        { type: 'reasoning.encrypted', data: 'privado', text: 'privado' },
      ] } }] },
      { model, ...answer }, stop, { model, ...stop, usage }, { choices: [], usage })
    : sse({ model, choices: [{ delta: { reasoning_content: 'Análise', signature: 'privado' } }], usage: null },
      answer, { ...stop, usage }))
  session('openrouter', fixture)
  session('deepseek', other)
  t.after(() => { session('openrouter'); session('deepseek') })
  const events = await Promise.all([collect(direct(router, signal)), collect(direct(seek, signal))])
  const expected = (delta: string) => [
    { type: 'status', stage: 'reasoning' }, { type: 'summary', delta },
    { type: 'status', stage: 'answer' }, { type: 'text', delta: 'OK' },
    { type: 'usage', input: 45, cached: 0, output: 21, reasoning: 17 }, { type: 'done' },
  ]
  assert.deepEqual(events, [[{ type: 'model', id: model }, ...expected('Resumo')], expected('Análise')])
  session('deepseek')
  await assert.rejects(direct(seek, signal).next(), /chave/)
  assert.equal(fetch.mock.callCount(), 2)
  for (const [url, key, options] of [
    [routerUrl, fixture, { model: 'openrouter/free' }],
    [seekUrl, other, { model: 'deepseek-flash', reasoning_effort: 'max' }],
  ] as const) {
    const init = fetch.mock.calls.find(call => call.arguments[0] === url)?.arguments[1]
    assert.ok(init)
    assert.equal(init.method, 'POST')
    assert.equal(init.redirect, 'error')
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + key)
    assert.deepEqual(JSON.parse(String(init.body)), {
      ...options, stream: true, stream_options: { include_usage: true }, max_tokens: 800,
      messages: [
        { role: 'system', content: 'Em português' }, { role: 'user', content: 'Olá' },
        { role: 'assistant', content: 'Oi' }, { role: 'user', content: 'Leia\n\nArquivo a.txt\nação' },
      ],
    })
  }
})

test('OpenRouter usa o último total cumulativo após stop uma única vez e mantém detalhes do mesmo total', async t => {
  t.mock.method(globalThis, 'fetch', async () => sse(
    { ...answer, usage: { prompt_tokens: 45, completion_tokens: 1 } },
    { ...stop, usage: { prompt_tokens: 45, completion_tokens: 8 } },
    { choices: [], usage },
    { choices: [], usage: { prompt_tokens: 45, completion_tokens: 21 } },
    { choices: [], usage: { prompt_tokens: -1, completion_tokens: 99 } }))
  assert.deepEqual(await collect(openrouter(router, fixture, signal)), [
    { type: 'text', delta: 'OK' },
    { type: 'usage', input: 45, cached: 0, output: 21, reasoning: 17 },
    { type: 'done' },
  ])
})

test('DeepSeek aceita contagens e detalhes em eventos separados', async t => {
  t.mock.method(globalThis, 'fetch', async () => sse(
    { ...answer, usage: { prompt_tokens: 34, prompt_cache_hit_tokens: 22 } },
    { ...stop, usage: { completion_tokens: 12 } },
    { choices: [], usage: { completion_tokens_details: { reasoning_tokens: 8 } } }))
  assert.deepEqual(await collect(deepseek(seek, other, signal)), [
    { type: 'text', delta: 'OK' },
    { type: 'usage', input: 34, cached: 22, output: 12, reasoning: 8 },
    { type: 'done' },
  ])
})

test('Uso de ferramentas mantém o último total e descarta parcelas inválidas ou desatualizadas', async t => {
  const tool = { function: { name: 'consulta', arguments: '{}' } }
  t.mock.method(globalThis, 'fetch', async () => sse(
    { choices: [{ delta: { tool_calls: [tool] }, finish_reason: 'tool_calls' }], usage },
    { choices: [], usage: { prompt_tokens: 46, prompt_cache_hit_tokens: 47, completion_tokens: 25,
      completion_tokens_details: { reasoning_tokens: 26 } } }))
  assert.deepEqual(await collect(deepseek(seek, other, signal)), [
    { type: 'usage', input: 46, output: 25, reasoning: undefined },
    { type: 'invoke', name: 'consulta', args: '{}' }, { type: 'done' },
  ])
})

test('OpenRouter valida o modelo efetivo e só anuncia uma mudança, inclusive no delta', async t => {
  const id = 'openai/gpt-oss-20b'
  const fetch = t.mock.method(globalThis, 'fetch', async () => sse(
    { model: id }, { model: 'id inválido' }, { model: fixture },
    { choices: [{ delta: { model: 'empresa/modelo:free', content: 'OK' } }] }, { model: 'outro', ...stop }))
  const events = await collect(openrouter({ ...router, model: '@openrouter:' + id, effort: 'high' }, fixture, signal))
  assert.deepEqual(events, [{ type: 'model', id: 'empresa/modelo:free' }, { type: 'text', delta: 'OK' }, { type: 'done' }])
  const body = JSON.parse(String(fetch.mock.calls[0].arguments[1]?.body))
  assert.equal(body.model, id)
  assert.deepEqual(body.reasoning, { effort: 'high' })
})

test('OpenRouter transmite texto uma vez e ignora assinaturas, dados cifrados e blocos desconhecidos', async t => {
  const delta = (data: object) => ({ choices: [{ delta: data }] })
  t.mock.method(globalThis, 'fetch', async () => sse(
    delta({ reasoning: '[REDACTED]' }),
    delta({ reasoning: 'privado', reasoning_details: [{ type: 'reasoning.encrypted', data: 'privado' }] }),
    delta({ reasoning_details: [{ type: 'hidden', text: 'privado' }, null] }),
    delta({ reasoning: 'Verifiquei', reasoning_details: [] }),
    delta({ reasoning: ' os dados.', reasoning_details: [
      { type: 'reasoning.text', text: ' os', signature: 'privado' },
      { type: 'reasoning.text', text: ' dados.' },
    ], content: 'OK' }), stop))
  assert.deepEqual(await collect(openrouter(router, fixture, signal)), [
    { type: 'status', stage: 'reasoning' }, { type: 'summary', delta: 'Verifiquei' },
    { type: 'summary', delta: ' os dados.' }, { type: 'status', stage: 'answer' },
    { type: 'text', delta: 'OK' }, { type: 'done' },
  ])
})

test('DeepSeek não confunde raciocínio com resposta em caso de limite', async t => {
  t.mock.method(globalThis, 'fetch', async () => sse({ choices: [{ delta: { reasoning_content: 'Análise' } }] }, limit))
  await assert.rejects(collect(deepseek(seek, other, signal)), /Limite/)
})

test('DeepSeek só envia temperatura sem raciocínio e preserva o padrão automático', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => sse(answer, stop))
  for (const effort of ['auto', 'none'] as const) {
    await collect(deepseek({ ...seek, effort, temperature: 0 }, other, signal))
    const body = JSON.parse(String(fetch.mock.calls.at(-1)?.arguments[1]?.body))
    assert.equal(body.reasoning_effort, effort === 'auto' ? undefined : 'none')
    assert.equal(body.temperature, effort === 'auto' ? undefined : 0)
  }
})

test('DeepSeek com raciocínio desligado envia Top-P no Pro e omite o valor ignorado no Flash',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async()=>sse(answer,stop))
  for(const model of ['@deepseek:deepseek-flash','@deepseek:deepseek-v4-pro']){
    await collect(deepseek({...seek,model,effort:'none',topP:0.5,temperature:0},other,signal))
    const body=JSON.parse(String(fetch.mock.calls.at(-1)?.arguments[1]?.body))
    assert.equal(body.temperature,0)
    assert.equal(body.top_p,model.endsWith('flash')?undefined:0.5)
  }
})

test('Ferramentas, anexos binários e modelos de outro provedor são recusados antes do envio', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => sse(answer, stop))
  for (const [adapter, request] of [[openrouter, router], [deepseek, seek]] as const) {
    for (const mime of ['image/png', 'application/pdf'] as const) {
      const files = [{ name: 'a', mime, data: 'QQ==' }]
      const input = { ...request, messages: [{ ...request.messages[0], files }, ...request.messages.slice(1)] }
      await assert.rejects(adapter(input, fixture, signal).next(), /PDF/)
    }
    for (const flag of ['image', 'web', 'code']) {
      await assert.rejects(adapter({ ...request, [flag]: true }, fixture, signal).next(), /ferramentas/)
    }
    await assert.rejects(adapter({ ...request, model: 'gpt-5.4' }, fixture, signal).next(), /provedor/)
  }
  assert.equal(fetch.mock.callCount(), 0)
})

test('Limite sem conteúdo, fluxo incompleto, evento inválido e erro SSE não geram sucesso nem expõem dados', async t => {
  const responses = [
    sse(answer, limit), sse(limit), sse(answer), sse(stop), sse(answer, stop, limit),
    sse({ error: { message: fixture }, ...answer }), new Response('data: ' + fixture + '\n\n'),
  ]
  const fetch = t.mock.method(globalThis, 'fetch', async () => responses.shift())
  const run = () => collect(openrouter(router, fixture, signal))
  const events = await run()
  assert.deepEqual(events.map(event => event.type), ['text', 'warning', 'done'])
  for (const expected of [/Limite/, /interrompida/, /não concluiu/, /interrompeu/, /interrompeu/, /inválida/]) {
    await assert.rejects(run(), e => e instanceof PublicError && expected.test(e.message) && !e.message.includes(fixture))
  }
  assert.equal(fetch.mock.callCount(), 7)
})

test('Cancelar DeepSeek interrompe o fluxo mesmo com dados pendentes e impede novo envio', async t => {
  const controller = new AbortController()
  const fetch = t.mock.method(globalThis, 'fetch', async () => sse({ ...answer, usage }, stop))
  const stream = deepseek(seek, other, controller.signal)
  assert.deepEqual((await stream.next()).value, { type: 'text', delta: 'OK' })
  assert.equal(fetch.mock.calls[0].arguments[1]?.signal, controller.signal)
  controller.abort()
  await assert.rejects(stream.next(), { name: 'AbortError' })
  await assert.rejects(deepseek(seek, other, controller.signal).next(), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 1)
})
