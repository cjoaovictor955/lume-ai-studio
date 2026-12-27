import assert from 'node:assert/strict'
import { test } from 'node:test'
import { media } from '../../native/modules.ts'
import { wav } from '../../src/lab/experiments.ts'
import { wavTypeScript } from '../../src/platform/media.ts'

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

test('Sem permissão para WebAssembly, o laboratório continua gerando WAV em TypeScript', async t => {
  const blocked = t.mock.method(WebAssembly, 'Module', function () {
    throw new WebAssembly.CompileError('blocked')
  })
  const path = '../../src/platform/media.ts?blocked'
  const fallback: typeof import('../../src/platform/media.ts') = await import(path)
  const input = Float32Array.of(.5, -.5)
  for (const rate of [16000, 48000]) assert.equal(fallback.wav(input, rate), wavTypeScript(input, rate))
  assert.equal(blocked.mock.callCount(), 1)
})
