import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { PublicError, streamJSON } from '../../server/transport.ts'

const marker = 'fixture-privado'
function request() {
  return streamJSON('https://example.invalid', { Authorization: 'Bearer ' + marker }, {}, new AbortController().signal)
}

for (const [status, retry, expected] of [
  [401, '', /chave/],
  [429, '27', /27 s\./],
  [429, marker, /cota/],
  [500, '', /indisponível/],
] as const) {
  test(`HTTP ${status} com Retry-After ${retry || 'ausente'} não revela dados nem repete o pedido`, async t => {
    const headers = new Headers()
    if (retry) headers.set('Retry-After', retry)
    const response = new Response(JSON.stringify({ message: marker }), { status, headers })
    const fetch = t.mock.method(globalThis, 'fetch', async () => response)
    await assert.rejects(request().next(), error => {
      assert.ok(error instanceof PublicError)
      assert.match(error.message, expected)
      assert.ok(!error.message.includes(marker))
      return true
    })
    assert.equal(fetch.mock.callCount(), 1)
    assert.equal(fetch.mock.calls[0].arguments[1]?.redirect, 'error')
    assert.ok(response.bodyUsed)
  })
}

test('SSE combina linhas e bytes UTF-8 fragmentados e para em [DONE]', async t => {
  const raw = ': ping\r\nevent: update\r\ndata: {"texto":\r\ndata: "ação 🌍"}\r\n\r\n' +
    'data: 42\n\ndata: [DONE]\n\ndata: inválido\n\n'
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of new TextEncoder().encode(raw)) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  })
  t.mock.method(globalThis, 'fetch', async () => new Response(body))
  const received = []
  for await (const item of request()) received.push(item)
  assert.deepEqual(received, [{ texto: 'ação 🌍' }, 42])
})

test('SSE entrega JSON completo ao fechar a conexão mesmo sem linha final', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('data: {"fim":true}'))
  const stream = request()
  assert.deepEqual(await stream.next(), { done: false, value: { fim: true } })
  assert.equal((await stream.next()).done, true)
})

test('SSE separa eventos por CR e aceita CRLF dividido entre blocos', async t => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of ['data: 1\r\rdata: {\r', '\ndata: "x": 2}\r', '\n\r\ndata: [DONE]\r\r']) {
        controller.enqueue(new TextEncoder().encode(chunk))
      }
      controller.close()
    },
  })
  t.mock.method(globalThis, 'fetch', async () => new Response(body))
  const items = []
  for await (const item of request()) items.push(item)
  assert.deepEqual(items, [1, { x: 2 }])
})

test('SSE distingue JSON truncado de erro de rede e preserva os eventos anteriores', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () =>
    new Response('data: 1\n\ndata: {"texto":"' + marker))
  const stream = request()
  assert.deepEqual(await stream.next(), { done: false, value: 1 })
  await assert.rejects(stream.next(), e => e instanceof PublicError &&
    /inválida/.test(e.message) && !e.message.includes(marker))
  assert.equal(fetch.mock.callCount(), 1)
})

test('SSE cancela a leitura no provedor quando o consumidor encerra o fluxo', { timeout: 2000 }, async t => {
  let cancelled = false
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new TextEncoder().encode('data: 123\n\n')) },
    cancel() { cancelled = true },
  })
  t.mock.method(globalThis, 'fetch', async () => new Response(body))
  const stream = request()
  assert.deepEqual(await stream.next(), { done: false, value: 123 })
  await stream.return(undefined)
  assert.ok(cancelled)
})

test('Classifica limite real do provedor sem expor mensagens ou repetir a chamada', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(
    JSON.stringify({ error: { code: 'context_length_exceeded', message: marker } }), { status: 400 }))
  await assert.rejects(request().next(), e => e instanceof PublicError &&
    e.message.includes('Limite de contexto') && !e.message.includes(marker))
  assert.equal(fetch.mock.callCount(), 1)
})
