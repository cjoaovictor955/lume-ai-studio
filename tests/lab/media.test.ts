import assert from 'node:assert/strict'
import { test } from 'node:test'
import { media } from '../../native/modules.ts'
import { wav } from '../../src/lab/experiments.ts'
import { envelope, envelopeTypeScript, monoPreview, monoPreviewTypeScript, movement, movementTypeScript, wavTypeScript } from '../../src/platform/media.ts'

test('WAV em Rust preserva todos os bytes, inclusive nas fronteiras de blocos e com entradas deslocadas', t => {
  const instances = t.mock.method(WebAssembly, 'Instance')
  const samples = Float32Array.from({ length: 480_001 }, (_, i) => Math.sin(i * .125) * 1.01)
  samples.set([NaN, -Infinity, Infinity, 0, -0, 1, -1, .5, -.5, 1e-39], 1)
  const copy = samples.slice()
  // A 44-byte header occupies 22 sample slots in the first 12,288-sample block.
  for (const length of [0, 1, 2, 3, 10, 12265, 12266, 12267, 12268, 24553, 24554, 24555, 480000, 1]) {
    const input = samples.subarray(1, 1 + length)
    assert.equal(wav(input, 16000), wavTypeScript(input, 16000))
  }
  assert.deepEqual(samples, copy)
  assert.equal(instances.mock.callCount(), 1)
  const bytes = Buffer.from(wav(Float32Array.of(.5, -.5, NaN, Infinity, -Infinity), 44100), 'base64')
  assert.equal(bytes.readUInt32LE(24), 44100)
  assert.equal(bytes.readUInt32LE(40), 10)
  assert.deepEqual([44, 46, 48, 50, 52].map(offset => bytes.readInt16LE(offset)), [16384, -16383, 0, 32767, -32767])
})

test('O módulo de áudio rejeita prefixos inválidos e respeita o espaço do cabeçalho', () => {
  const module = new WebAssembly.Module(Buffer.from(media, 'base64'))
  const { run, capacity } = new WebAssembly.Instance(module).exports
  assert.ok(typeof run === 'function' && typeof capacity === 'function')
  assert.equal(run(capacity() - 22, 44), 1)
  assert.equal(run(capacity() - 21, 44), 0)
  assert.equal(run(1, 43), 0)
  assert.equal(run(1, -1), 0)
})

test('Sem permissão para WebAssembly, o laboratório continua gerando WAV e analisando mídia em TypeScript', async t => {
  const blocked = t.mock.method(WebAssembly, 'Module', function () {
    throw new WebAssembly.CompileError('blocked')
  })
  const path = '../../src/platform/media.ts?blocked'
  const fallback: typeof import('../../src/platform/media.ts') = await import(path)
  const input = Float32Array.of(.5, -.5)
  for (const rate of [16000, 48000]) assert.equal(fallback.wav(input, rate), wavTypeScript(input, rate))
  assert.deepEqual(fallback.monoPreview([input, input]), { mono: input, bars: [500, 500] })
  assert.deepEqual(fallback.envelope(input, 2), [500])
  const pixels = new Uint8ClampedArray(48 * 24 * 4)
  assert.equal(fallback.movement(pixels, pixels.map(() => 255)).percent, 100)
  assert.equal(blocked.mock.callCount(), 1)
})

test('Prévia mono e energia preservam o arredondamento por canal e por janela', () => {
  const audio = Array.from({ length: 6 }, (_, c) => Float32Array.from({ length: 480_003 },
    (_, i) => Math.sin(i * .07 + c) * 1.01))
  audio[0].set([.0625, -.0625, 0, -0, NaN, Infinity, -Infinity, 1e-39], 3)
  const original = audio.map(channel => channel.slice())
  for (const [length, count] of [[0, 2], [1, 1], [17, 2], [6143, 3], [6144, 1], [6145, 6], [80000, 2], [480000, 2]]) {
    const channels = audio.slice(0, count).map(channel => channel.subarray(3, length + 3))
    const clip = monoPreview(channels)
    assert.deepEqual(clip, monoPreviewTypeScript(channels))
    assert.notEqual(clip.mono.buffer, channels[0].buffer)
  }
  for (const size of [1, 2, 23, 24, 25, 1600, 2667, 12288, 12289, 900000]) {
    const samples = audio[0].subarray(3, size < 24 ? 24581 : undefined)
    assert.deepEqual(envelope(samples, size), envelopeTypeScript(samples, size))
  }
  assert.deepEqual(envelope(new Float32Array(), 1), [])
  assert.deepEqual(audio, original)
  for (const size of [0, -1, .5, NaN, Infinity]) assert.throws(() => envelope(audio[0], size), RangeError)
  assert.throws(() => monoPreview([]), RangeError)
  assert.throws(() => monoPreview([audio[0], audio[1].subarray(1)]), RangeError)
})

test('A grade 48 × 24 compara apenas RGB e não retém vistas da memória do módulo', () => {
  const frame = (step: number) => Uint8ClampedArray.from({ length: 48 * 24 * 4 + 3 },
    (_, i) => i * step % 256).subarray(3)
  const now = frame(17), before = frame(53)
  const result = movement(now, before)
  const alpha = now.slice()
  for (let i = 3; i < alpha.length; i += 4) alpha[i] ^= 255
  assert.equal(movement(now, alpha).percent, 0)
  assert.deepEqual(result, movementTypeScript(now, before))
})

test('Rust limita as janelas, os canais e a área de mistura no módulo de mídia', () => {
  const { mix, energy, capacity, windows, motion } = new WebAssembly.Instance(
    new WebAssembly.Module(Buffer.from(media, 'base64'))).exports
  assert.ok(typeof mix === 'function' && typeof energy === 'function' && typeof motion === 'function')
  assert.ok(typeof capacity === 'function' && typeof windows === 'function')
  assert.equal(mix(capacity() / 2, 2, 0), 1)
  assert.equal(mix(capacity() / 2 + 1, 2, 1), 0)
  assert.equal(mix(1, 0, 0), 0)
  assert.equal(mix(1, 2, 2), 0)
  assert.equal(energy(capacity() + 1, 1600), 0)
  assert.equal(energy(1, 0), 0)
  assert.equal(energy(windows(), 1), windows())
  assert.equal(energy(windows() + 1, 1), 0)
})

test('A instância reutilizada descarta os blocos de áudio e os quadros após cada análise',async t=>{
  const instances=t.mock.method(WebAssembly,'Instance')
  const path='../../src/platform/media.ts?retention'
  const codec:typeof import('../../src/platform/media.ts')=await import(path)
  const samples=new Float32Array(13000).fill(.375)
  const frame=new Uint8ClampedArray(48*24*4).fill(63)
  for(const analyze of [
    ()=>codec.wav(samples,16000),()=>codec.monoPreview([samples,samples]),
    ()=>codec.envelope(samples,90),()=>codec.movement(frame,new Uint8ClampedArray(frame.length))
  ]){
    analyze()
    assert.equal(instances.mock.callCount(),1)
    const instance=instances.mock.calls[0].result
    assert.ok(instance instanceof WebAssembly.Instance)
    const {memory,INPUT,HEADER,OUTPUT,RESULTS,capacity,windows}=instance.exports
    assert.ok(memory instanceof WebAssembly.Memory && typeof capacity==='function' && typeof windows==='function')
    const size=Number(capacity())
    for(const [address,length] of [[INPUT,size*4],[HEADER,size*2],[OUTPUT,size*2/3*4],[RESULTS,windows()*8]] as const){
      assert.ok(address instanceof WebAssembly.Global)
      assert.equal(new Uint8Array(memory.buffer,Number(address.value),length).some(Boolean),false)
    }
  }
})
