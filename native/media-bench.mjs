import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { wav, wavTypeScript } from '../src/platform/media.ts'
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
