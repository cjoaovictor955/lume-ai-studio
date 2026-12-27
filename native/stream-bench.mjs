import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {streamJSON} from '../server/transport.ts'
import {reply} from '../src/chat/chat.ts'
import {getModel, withModel} from '../shared/models.ts'

// The same synthetic bytes go through fetch, decoding, framing and JSON.parse.
// Keep encoding, slicing and data generation outside timed iterations.
const request = {...withModel(getModel()), messages:[{role:'user',text:'Olá'}]}
const signal = new AbortController().signal
const encoder = new TextEncoder()
const originalFetch = globalThis.fetch
async function measure(sse, count, delta, chunkSize, iterations) {
  const event = JSON.stringify({type:'text', delta})
  const wire = sse ? ('data: '+event+'\r\n\r\n').repeat(count)+'data: [DONE]\n\n'
                   : (event+'\n').repeat(count)+'{"type":"done"}\n'
  const bytes = encoder.encode(wire)
  const chunks = []
  for (let offset=0; offset<bytes.length; offset+=chunkSize) chunks.push(bytes.subarray(offset, offset+chunkSize))
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk)
      controller.close()
    },
  }))
  const samples = []
  for (let round=0; round<25; round++) {
    let chars = 0, events = 0
    const start = performance.now()
    for (let i=0; i<iterations; i++) {
      const stream = sse ? streamJSON('https://example.invalid', {}, request, signal) : reply(request, signal)
      for await (const item of stream) {
        events++
        if (item.type === 'text') chars += item.delta.length
      }
    }
    const micros = (performance.now()-start)*1000/iterations
    assert.equal(chars, count*delta.length*iterations)
    assert.equal(events, (count+(sse ? 0 : 1))*iterations)
    if (round>=5) samples.push(micros)
  }
  samples.sort((a,b)=>a-b)
  console.log(sse?'SSE':'NDJSON', count, bytes.length, chunks.length, samples[9].toFixed(1), samples[18].toFixed(1))
}

console.log(process.version, process.platform, process.arch, cpus()[0].model)
console.log('protocol events bytes chunks p50(µs) p95(µs) per response')
try {
  for (const sse of [true,false]) {
    await measure(sse, 1, 'Olá!', 1024, 100)
    await measure(sse, 256, 'ação 🌍', 32, 5)
    await measure(sse, 1024, 'ação 🌍', 65536, 5)
    await measure(sse, 1, 'x'.repeat(1024*1024), 1024, 2)
  }
} finally {
  globalThis.fetch = originalFetch
}
