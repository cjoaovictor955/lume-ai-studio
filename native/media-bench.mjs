import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { wav, wavTypeScript, envelope, envelopeTypeScript, monoPreview, monoPreviewTypeScript, movement, movementTypeScript } from '../src/platform/media.ts'
import { media } from './modules.ts'

const rate = 16000
const signal = Float32Array.from({ length: 30 * rate }, (_, i) => Math.sin(i / 7))
const encoders = [wavTypeScript, wav]
function measure(encode, input) {
  const start = performance.now()
  const output = encode(input, rate)
  const micros = (performance.now() - start) * 1000
  assert.equal(output.length, 4 * Math.ceil((44 + input.length * 2) / 3))
  return micros
}

console.log(process.version, process.platform, process.arch, cpus()[0].model)
const clip = signal.subarray(0, 5 * rate)
console.log('First call, 5 s (µs), TypeScript / Wasm', ...encoders.map(fn => measure(fn, clip).toFixed(1)))
const { memory } = new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(media, 'base64'))).exports
console.log('Wasm memory (bytes)', memory.buffer.byteLength)
console.log('Mono WAV 16 kHz including Base64 and bridge copies, p50/p95 (µs), TypeScript / Wasm')
for (const seconds of [1, 5, 30]) {
  const input = signal.subarray(0, seconds * rate)
  assert.equal(wav(input, rate), wavTypeScript(input, rate))
  const times = [[], []]
  for (let round = 0; round < 45; round++) {
    for (const i of [round % 2, 1 - round % 2]) {
      const elapsed = measure(encoders[i], input)
      if (round >= 5) times[i].push(elapsed)
    }
  }
  console.log(seconds + ' s', ...times.map(values => {
    values.sort((a, b) => a - b)
    return values[19].toFixed(1) + '/' + values[37].toFixed(1)
  }))
}

function compare(label, baseline, native, batch = 1) {
  assert.deepEqual(native(), baseline())
  const times = [[], []]
  const methods = [baseline, native]
  let result
  for (let round = 0; round < 100; round++) {
    for (const i of [round % 2, 1 - round % 2]) {
      const start = performance.now()
      for (let run = 0; run < batch; run++) result = methods[i]()
      if (round >= 20) times[i].push((performance.now() - start) * 1000 / batch)
    }
  }
  assert.deepEqual(result, baseline())
  console.log(label, ...times.map(values => {
    values.sort((a, b) => a - b)
    return values[39].toFixed(2) + '/' + values[75].toFixed(2)
  }))
}

console.log('Lab analysis with copies, p50/p95 (µs), TypeScript / Wasm')
const right = Float32Array.from(signal, (_, i) => Math.sin(i / 4))
for (const seconds of [5, 30]) {
  const channels = [signal, right].map(ch => ch.subarray(0, seconds * rate))
  compare('Stereo preview ' + seconds + ' s', () => monoPreviewTypeScript(channels), () => monoPreview(channels))
  compare('RMS ' + seconds + ' s', () => envelopeTypeScript(channels[0], 1600), () => envelope(channels[0], 1600))
}
const now = Uint8ClampedArray.from({ length: 48 * 24 * 4 }, (_, i) => i % 251)
const before = Uint8ClampedArray.from(now, (_, i) => i % 137)
compare('Motion 48x24 (100 pairs per batch)', () => movementTypeScript(now, before), () => movement(now, before), 100)
