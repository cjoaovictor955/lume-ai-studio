import { strict as assert } from 'node:assert'
import { EventEmitter, once } from 'node:events'
import { createServer } from 'node:http'
import { test, type TestContext } from 'node:test'
import { createApi } from '../../server/api.ts'
import { openai } from '../../server/providers/openai.ts'
import type { Adapter, ChatRequest } from '../../shared/types.ts'

const chat: ChatRequest = {
  provider: 'openai', model: 'gpt-5.4-mini', effort: 'auto', system: '',
  code: false, image: false, web: false, messages: [{ role: 'user', text: 'Olá' }],
}
const empty = { openai: false, gemini: false, anthropic: false, groq: false, openrouter: false, deepseek: false }
const keyA = 'fixture-alpha-12345'
const keyB = 'fixture-bravo-12345'

async function serve(t: TestContext, adapter: Adapter, timeoutMs?: number) {
  const server = createServer(createApi({ openai: adapter, gemini: adapter, anthropic: adapter, groq: adapter, openrouter: adapter, deepseek: adapter }, timeoutMs))
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const origin = 'http://127.0.0.1:' + address.port

  function request(method: string, path: string, body?: unknown, cookie = '', headers: Record<string, string> = {}) {
    return fetch(origin + '/api/' + path, {
      method, body: JSON.stringify(body), signal: AbortSignal.timeout(5000),
      headers: { origin, cookie, 'x-lume': '1', 'content-type': 'application/json', ...headers },
    })
  }
  async function connect(key = keyA) {
    const response = await request('PUT', 'keys', { provider: 'openai', key })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await response.json(), { ...empty, openai: true })
    const cookie = response.headers.get('set-cookie')
    assert.ok(cookie && !cookie.includes(key))
    assert.match(cookie, /;\s*HttpOnly\b/i)
    assert.match(cookie, /;\s*SameSite=Strict\b/i)
    return cookie.split(';')[0]!
  }
  return { request, connect }
}

async function events(response: Response) {
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type') ?? '', /ndjson/i)
  const text = await response.text()
  assert.ok(!text.includes(keyA) && !text.includes(keyB))
  return text.trim().split('\n').map(line => JSON.parse(line))
}

test('API só expõe a presença das chaves e respeita a remoção e o isolamento por sessão', async t => {
  let calls = 0
  const { request, connect } = await serve(t, async function* () {
    calls++
    yield { type: 'done' }
  })
  const cookie = await connect()
  assert.deepEqual(await (await request('GET', 'keys')).json(), empty)
  assert.deepEqual(await (await request('GET', 'keys', undefined, cookie)).json(), { ...empty, openai: true })
  assert.equal((await request('POST', 'chat', chat)).status, 401)
  const removed = await request('DELETE', 'keys', { provider: 'openai' }, cookie)
  assert.equal(removed.status, 200)
  assert.deepEqual(await removed.json(), empty)
  assert.equal((await request('POST', 'chat', chat, cookie)).status, 401)
  assert.equal(calls, 0)
})

test('API rejeita origem externa, cabeçalho incorreto e entrada inválida antes de chamar o provedor', async t => {
  let calls = 0
  const { request, connect } = await serve(t, async function* () {
    calls++
    yield { type: 'done' }
  })
  const cookie = await connect()
  const foreign = { origin: 'https://example.org' }
  assert.equal((await request('POST', 'chat', chat, cookie, foreign)).status, 403)
  assert.equal((await request('GET', 'keys', undefined, cookie, { 'x-lume': '0' })).status, 403)
  assert.equal((await request('POST', 'chat', chat, cookie, { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await request('PUT', 'keys', { provider: 'openai', key: 'invalid key' })).status, 400)
  assert.equal((await request('PUT', 'keys', { provider: 'openai', key: 'a'.repeat(9000) })).status, 413)
  const withFile = (mime: unknown, data: string) => ({
    messages: [{ role: 'user', text: 'Veja', files: [{ name: 'arquivo.png', mime, data }] }],
  })
  for (const overrides of [
    { model: 'inventado' }, { provider: '__proto__' }, { messages: [] },
    { messages: [{ role: 'system', text: 'inválido' }] }, { code: 'false' }, { maxTokens: -2 },
    { provider: 'gemini', model: 'gemini-4-neon', web: true },
    { provider: 'deepseek', model:'@deepseek:deepseek-flash', effort:'none', topP:0.5 },
    { promptCache: {provider:'openai', mode:'explicit', ttl:'12h'} },
    { promptCache: {provider:'openai', retention:'24h'} },
    { promptCache: {provider:'openai', key:'value', extra:'leak'} },
    { promptCache: {provider:'anthropic', mode:'automatic', ttl:'5m'} },
    { model:'gpt-6.2-sol', promptCache:{provider:'openai', mode:'explicit', ttl:'24h'} },
    { provider:'gemini', model:'@gemini:gemini-3.8-flash', system:'Leia', promptCache:{provider:'gemini',id:'123'} },
    withFile({ toString: null }, 'QQ=='), withFile('image/png', '____'),
  ]) {
    const response = await request('POST', 'chat', { ...chat, ...overrides }, cookie)
    assert.equal(response.status, 400, JSON.stringify(overrides))
  }
  assert.equal(calls, 0)
})

test('API aplica cache explícito na Responses, transmite deltas e preserva a medição do provedor',async t=>{
  const {request,connect}=await serve(t,openai)
  const cookie=await connect()
  const local=globalThis.fetch
  const usage={input_tokens:1600,input_tokens_details:{cached_tokens:1300},output_tokens:4}
  const chunks=[
    {type:'response.output_text.delta',item_id:'a',delta:'Bom '},
    {type:'response.output_text.delta',item_id:'a',delta:'dia!'},
    {type:'response.completed',response:{usage,output_text:'Bom dia!'}},
  ]
  const calls:string[]=[]
  t.mock.method(globalThis,'fetch',async (url:string,init:RequestInit)=>{
    if(url.startsWith('http://127.0.0.1:'))return local(url,init)
    assert.equal(url,'https://api.openai.com/v1/responses')
    calls.push(String(init.body))
    return new Response(chunks.map(chunk=>'data: '+JSON.stringify(chunk)+'\n\n').join(''),{
      headers:{'content-type':'text/event-stream'}
    })
  })
  const input={...chat,model:'gpt-6.2-sol',system:'Texto '.repeat(1300),promptCache:{provider:'openai',mode:'explicit',ttl:'30m',key:'suite'}}
  const stream=await events(await request('POST','chat',input,cookie))
  assert.equal(calls.length,1)
  const body=JSON.parse(calls[0])
  assert.deepEqual(body.prompt_cache_options,{mode:'explicit',ttl:'30m'})
  assert.equal(body.prompt_cache_key,'suite')
  assert.equal(body.input[0].content[0].prompt_cache_breakpoint.mode,'explicit')
  assert.deepEqual(stream.filter(e=>e.type==='text').map(e=>e.delta),['Bom ','dia!'])
  assert.equal(stream.find(e=>e.type==='usage')?.cached,1300)
  assert.equal(stream.at(-1)?.type,'done')
})

test('API separa sessões simultâneas e transmite os eventos na ordem do provedor', async t => {
  const gate = new EventEmitter()
  const both = once(gate, 'ready')
  const received = new Map<string, string>()
  const { request, connect } = await serve(t, async function* (data, key) {
    received.set(data.system, key)
    if (received.size === 2) gate.emit('ready')
    await both
    yield { type: 'text', delta: 'Olá, ' }
    yield { type: 'text', delta: data.system.slice(0, 1) }
    yield { type: 'usage', input: 40_000, output: 2 }
    yield { type: 'done' }
  })
  const prompts = ['A'.repeat(100_000), 'B'.repeat(100_000)]
  await Promise.all([keyA, keyB].map(async (key, i) => {
    const cookie = await connect(key)
    const system = prompts[i]!
    const response = await request('POST', 'chat', { ...chat, system }, cookie)
    assert.deepEqual(await events(response), [
      { type: 'text', delta: 'Olá, ' }, { type: 'text', delta: system[0] },
      { type: 'usage', input: 40_000, output: 2 }, { type: 'done' },
    ])
    assert.ok(received.get(system) === key)
  }))
})

test('API sinaliza uma transmissão incompleta ou indisponibilidade sem revelar o erro bruto', async t => {
  const { request, connect } = await serve(t, async function* (data, key) {
    yield { type: 'text', delta: 'Parcial' }
    if (data.system) throw new Error('upstream unavailable: ' + key)
  })
  const cookie = await connect()
  for (const system of ['', 'falhar']) {
    const result = await events(await request('POST', 'chat', { ...chat, system }, cookie))
    assert.deepEqual(result.map(event => event.type), ['text', 'error'])
    assert.ok(result[1].message && !result[1].message.includes('upstream unavailable'))
  }
})

test('API limita chamadas simultâneas e libera as vagas após a conclusão', async t => {
  const gate = new EventEmitter()
  const released = once(gate, 'release')
  const { request, connect } = await serve(t, async function* () {
    yield { type: 'text', delta: 'Início' }
    await released
    yield { type: 'done' }
  })
  const cookie = await connect()
  const send = () => request('POST', 'chat', chat, cookie)
  const responses = await Promise.all([send(), send()])
  try {
    assert.equal((await send()).status, 429)
  } finally {
    gate.emit('release')
  }
  for (const response of responses) {
    const result = await events(response)
    assert.equal(result.at(-1).type, 'done')
  }
  assert.equal((await events(await send())).at(-1).type, 'done')
})

test('API interrompe o provedor no prazo configurado e sinaliza o tempo excedido', async t => {
  const { request, connect } = await serve(t, async function* (_data, _key, signal) {
    yield { type: 'text', delta: 'Início' }
    if (!signal.aborted) await once(signal, 'abort')
    throw signal.reason
  }, 50)
  const result = await events(await request('POST', 'chat', chat, await connect()))
  assert.deepEqual(result.map(event => event.type), ['text', 'error'])
  assert.match(result[1].message, /tempo/i)
})

test('API cancela o provedor ao desconectar o cliente durante a resposta', { timeout: 6000 }, async t => {
  const upstream = new EventEmitter()
  const aborted = once(upstream, 'abort')
  const { request, connect } = await serve(t, async function* (_data, _key, signal) {
    signal.addEventListener('abort', () => upstream.emit('abort'), { once: true })
    yield { type: 'text', delta: 'Início' }
    await aborted
  })
  const response = await request('POST', 'chat', chat, await connect())
  assert.equal(response.status, 200)
  const reader = response.body!.getReader()
  const first = await reader.read()
  assert.equal(first.done, false)
  await reader.cancel()
  await aborted
})

test('O servidor separa o OpenRouter da Groq quando o nome do modelo é igual',async t => {
  const selected: string[] = []
  const { request, connect } = await serve(t,async function* (input,key) {
    selected.push(input.provider + ':' + key)
    yield {type:'done'}
  })
  const cookie = await connect()
  const model = 'openai/gpt-oss-20b'
  const router = {...chat,provider:'openrouter',model:'@openrouter:' + model}
  const groq = {...chat,provider:'groq',model}
  assert.equal((await request('POST','chat',router,cookie)).status,401)
  assert.equal((await request('PUT','keys',{provider:'openrouter',key:keyB},cookie)).status,200)
  assert.equal((await request('POST','chat',{...groq,provider:'openrouter'},cookie)).status,400)
  assert.equal((await request('POST','chat',groq,cookie)).status,401)
  assert.deepEqual(await events(await request('POST','chat',router,cookie)),[{type:'done'}])
  assert.deepEqual(selected,['openrouter:' + keyB])
})
