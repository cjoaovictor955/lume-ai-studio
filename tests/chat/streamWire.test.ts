import {strict as assert} from 'node:assert'
import {test} from 'node:test'
import {PublicError, streamJSON} from '../../server/transport.ts'
import {getModel, withModel} from '../../shared/models.ts'
import {reply} from '../../src/chat/chat.ts'

const encoder = new TextEncoder()
const request = {...withModel(getModel()), messages:[{role:'user' as const, text:'Olá'}]}
const sse = (signal = new AbortController().signal) => streamJSON('https://example.invalid', {}, {}, signal)
const local = () => reply(request, new AbortController().signal)

function response(...chunks:Uint8Array[]) {
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  }))
}

test('SSE cancela entre eventos já recebidos no mesmo bloco', async t => {
  const controller = new AbortController()
  let cancelled = false
  t.mock.method(globalThis, 'fetch', async () => new Response(new ReadableStream({
    start(stream) { stream.enqueue(encoder.encode('data: 1\n\ndata: 2\n\n')) },
    cancel() { cancelled = true },
  })))
  const stream = sse(controller.signal)
  assert.deepEqual(await stream.next(), {done:false, value:1})
  controller.abort()
  await assert.rejects(stream.next(), {name:'AbortError'})
  assert.ok(cancelled)
})

test('SSE e NDJSON preservam caracteres e delimitadores com cortes em qualquer byte', async t => {
  let chunks:Uint8Array[] = []
  t.mock.method(globalThis, 'fetch', async () => response(...chunks))
  const item = {type:'text', delta:'Olá 🌍'}
  for (const upstream of [true,false]) {
    const wire = upstream
      ? '\ufeff: ping\r\ndata: {"type":"text",\r\ndata: "delta":"Olá 🌍"}\r\n\r\ndata: 2\r'
      : '\ufeff\r\n'+JSON.stringify(item)+'\r\n{"type":"done"}'
    const bytes = encoder.encode(wire)
    for (let i=0; i<=bytes.length; i++) {
      chunks = [bytes.subarray(0,i), new Uint8Array(), bytes.subarray(i)]
      const events = []
      for await (const event of upstream ? sse() : local()) events.push(event)
      assert.deepEqual(events, [item, upstream ? 2 : {type:'done'}])
    }
  }
})

test('Blocos densos preservam ordem, escapes, metadados e valores de cada delta', async t => {
  const items = Array.from({length:1024}, (_, i) => {
    const type = i%2 ? 'summary' : 'text'
    const delta = ['ação 🌍', '', '"\\\t\n', 'a\u0000b', '\u2028\u2029', '\ud800'][i%6] + i
    return i%7 ? {type,delta} : {type,delta,index:i}
  })
  const lines = items.map(item => JSON.stringify(item))
  const responses = [
    response(encoder.encode(lines.map(line => 'data: '+line+'\r\n\r\n').join('')+'data: [DONE]\n\n')),
    response(encoder.encode(lines.join('\n')+'\n{"type":"done"}\n')),
  ]
  t.mock.method(globalThis, 'fetch', async () => responses.shift())
  for (const upstream of [true,false]) {
    const received = []
    for await (const event of upstream ? sse() : local()) received.push(event)
    assert.deepEqual(received, upstream ? items : [...items,{type:'done'}])
  }
})

test('Deltas malformados no mesmo bloco falham depois do último evento válido', async t => {
  const valid = '{"type":"text","delta":"ok"}'
  const responses: Response[] = []
  t.mock.method(globalThis, 'fetch', async () => responses.shift())
  for (const value of ['a\u0000b','a\tb','a"b','a\\qb']) {
    const bad = '{"type":"text","delta":"'+value+'"}'
    responses.push(new Response('data: '+valid+'\n\ndata: '+bad+'\n\n'), new Response(valid+'\n'+bad+'\n'))
    for (const stream of [sse(),local()]) {
      assert.deepEqual(await stream.next(), {done:false,value:{type:'text',delta:'ok'}})
      await assert.rejects(stream.next(), /inválida ou incompleta/)
    }
  }
})

test('Linhas longas fragmentadas mantêm o texto até o último byte em ambos os transportes', async t => {
  const item = {type:'text', delta:'abc🌍'.repeat(32768)}
  const json = JSON.stringify(item)
  const responses = ['data: '+json, json+'\n{"type":"done"}'].map(wire => {
    const bytes = encoder.encode(wire)
    const chunks = []
    for (let i=0; i<bytes.length; i+=127) chunks.push(bytes.subarray(i,i+127))
    return response(...chunks)
  })
  t.mock.method(globalThis, 'fetch', async () => responses.shift())
  const events = []
  for await (const event of sse()) events.push(event)
  for await (const event of local()) events.push(event)
  assert.deepEqual(events, [item, item, {type:'done'}])
})

test('O fim de uma sequência UTF-8 truncada não transforma JSON corrompido em evento válido', async t => {
  const tail = Uint8Array.of(0xf0,0x9f)
  const responses = ['data: 1', '{"type":"done"}'].map(wire => response(encoder.encode(wire), tail))
  t.mock.method(globalThis, 'fetch', async () => responses.shift())
  await assert.rejects(sse().next(), error => error instanceof PublicError && /inválida ou incompleta/.test(error.message))
  await assert.rejects(local().next(), /inválida ou incompleta/)
})

test('SSE aplica o limite ao conjunto de linhas data mesmo em um único bloco', async t => {
  const line = encoder.encode('data: '+'x'.repeat(1024*1024)+'\n')
  const block = new Uint8Array(line.length*40+1)
  for (let i=0; i<40; i++) block.set(line, i*line.length)
  block[block.length-1] = 10
  t.mock.method(globalThis, 'fetch', async () => response(block))
  await assert.rejects(sse().next(), error => error instanceof PublicError && /limite de transporte/.test(error.message))
})
