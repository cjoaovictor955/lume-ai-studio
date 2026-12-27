import { media } from '../../native/modules.ts'
import { lazyWasm } from './wasm.ts'

const load = lazyWasm(media)
const headerSize = 44

// Short mono excerpts only. Source file metadata is never included.
function writeHeader(bytes: Uint8Array<ArrayBuffer>, count: number, rate: number) {
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const put = (at: number, value: number) => data.setUint32(at, value, true)
  const label = (at: number, s: string) => bytes.set(new TextEncoder().encode(s), at)
  label(0, 'RIFF'); put(4, 36 + count * 2); label(8, 'WAVEfmt '); put(16, 16)
  data.setUint16(20, 1, true); data.setUint16(22, 1, true); put(24, rate); put(28, rate * 2)
  data.setUint16(32, 2, true); data.setUint16(34, 16, true); label(36, 'data'); put(40, count * 2)
  return data
}

export function wavTypeScript(samples: Float32Array, rate: number) {
  const bytes = new Uint8Array(headerSize + samples.length * 2)
  const data = writeHeader(bytes, samples.length, rate)
  samples.forEach((v, i) => data.setInt16(headerSize + 2 * i, Math.round(Math.max(-1, Math.min(1, v)) * 32767), true))
  let raw = ''
  for (let i = 0; i < bytes.length; i += 16384) raw += String.fromCharCode(...bytes.subarray(i, i + 16384))
  return btoa(raw)
}

export function wav(samples: Float32Array, rate: number) {
  const wasm = load()
  if (!wasm) return wavTypeScript(samples, rate)
  const { memory, INPUT, OUTPUT, HEADER, capacity, run } = wasm
  if (!(memory instanceof WebAssembly.Memory) || !(INPUT instanceof WebAssembly.Global) ||
      !(OUTPUT instanceof WebAssembly.Global) || !(HEADER instanceof WebAssembly.Global) ||
      typeof capacity !== 'function' || typeof run !== 'function') {
    throw new TypeError('Invalid Lume media module')
  }
  const limit = Number(capacity())
  // Only the final block may contain Base64 padding.
  if (limit <= headerSize / 2 || limit % 3 !== 0) throw new RangeError('Invalid PCM block size')
  const input = new Float32Array(memory.buffer, Number(INPUT.value), limit)
  const output = new Uint8Array(memory.buffer, Number(OUTPUT.value), limit * 2 / 3 * 4)
  writeHeader(new Uint8Array(memory.buffer, Number(HEADER.value), headerSize), samples.length, rate)
  const decoder = new TextDecoder()
  let encoded = ''
  let start = 0
  let prefix = headerSize
  do {
    const count = Math.min(samples.length - start, limit - prefix / 2)
    input.set(samples.subarray(start, start + count))
    if (run(count, prefix) !== 1) throw new RangeError('Invalid PCM block')
    encoded += decoder.decode(output.subarray(0, 4 * Math.ceil((prefix + count * 2) / 3)))
    start += count
    prefix = 0
  } while (start < samples.length)
  return encoded
}
