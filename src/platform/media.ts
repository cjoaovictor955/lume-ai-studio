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
  const pcm = new Uint8Array(memory.buffer, Number(HEADER.value), limit * 2)
  writeHeader(pcm, samples.length, rate)
  const decoder = new TextDecoder()
  let encoded = ''
  let start = 0
  let prefix = headerSize
  try {
    do {
      const count = Math.min(samples.length - start, limit - prefix / 2)
      input.set(samples.subarray(start, start + count))
      if (run(count, prefix) !== 1) throw new RangeError('Invalid PCM block')
      encoded += decoder.decode(output.subarray(0, 4 * Math.ceil((prefix + count * 2) / 3)))
      start += count
      prefix = 0
    } while (start < samples.length)
    return encoded
  } finally {
    input.fill(0)
    pcm.fill(0)
    output.fill(0)
  }
}

export function envelopeTypeScript(samples:Float32Array,size:number) {
  if (!Number.isSafeInteger(size) || size < 1) throw new RangeError('Invalid window size')
  const values:number[]=[]
  for(let start=0;start<samples.length;start+=size) {
    let sum=0
    const end=Math.min(start+size,samples.length)
    for(let i=start;i<end;i++)sum+=samples[i]*samples[i]
    values.push(Math.round(Math.sqrt(sum/(end-start))*1000))
  }
  return values
}
export function movementTypeScript(now:Uint8ClampedArray,before:Uint8ClampedArray) {
  const lines:number[]=[]
  let total=0
  for(let y=0;y<24;y++){
    let diff=0
    for(let x=0;x<48;x++){
      const i=(y*48+x)*4
      for(let c=i;c<i+3;c++)diff+=Math.abs(now[c]-before[c])
    }
    lines.push(diff/(48*3*255));total+=lines[y]
  }
  return {lines,percent:total*100/24}
}

const frameBytes = 48 * 24 * 4

function analysisBuffers(wasm: WebAssembly.Exports) {
  const { memory, INPUT, HEADER, RESULTS, capacity, windows, mix, energy, motion } = wasm
  if (!(memory instanceof WebAssembly.Memory) || !(INPUT instanceof WebAssembly.Global) ||
      !(HEADER instanceof WebAssembly.Global) || !(RESULTS instanceof WebAssembly.Global) ||
      typeof capacity !== 'function' || typeof windows !== 'function' || typeof mix !== 'function' ||
      typeof energy !== 'function' || typeof motion !== 'function') {
    throw new TypeError('Invalid Lume analysis module')
  }
  const limit = Number(capacity())
  const rows = Number(windows())
  if (limit < frameBytes || limit % 2 || rows < 24) throw new RangeError('Invalid analysis capacity')
  return {
    input: new Float32Array(memory.buffer, Number(INPUT.value), limit),
    frames: new Uint8ClampedArray(memory.buffer, Number(HEADER.value), 2 * frameBytes),
    results: new Float64Array(memory.buffer, Number(RESULTS.value), rows),
    mix, energy, motion
  }
}

// The module never grows its memory. Copy results out before reusing its buffers.
let buffers: ReturnType<typeof analysisBuffers> | undefined
function analysis() {
  const wasm = load()
  if (wasm) return buffers ??= analysisBuffers(wasm)
}

function analyze(audio: ReturnType<typeof analysisBuffers>, channels: readonly Float32Array[],
                 size: number, mono?: Float32Array) {
  const { input, results, mix, energy } = audio
  const length = channels[0].length
  const limit = mono ? input.length / 2 : input.length
  // Keep full windows within a block, except the final (possibly shorter) one.
  const block = Math.min(Math.floor(limit / size), results.length) * size
  const bars: number[] = []
  try {
    for (let start = 0; start < length; start += block) {
      const count = Math.min(block, length - start)
      if (mono) {
        for (let i = 0; i < channels.length; i++) {
          input.set(channels[i].subarray(start, start + count), limit)
          if (mix(count, channels.length, i) !== 1) throw new RangeError('Invalid audio channel')
        }
        mono.set(input.subarray(0, count), start)
      } else input.set(channels[0].subarray(start, start + count))
      const rows = energy(count, size)
      if (rows !== Math.ceil(count / size)) throw new RangeError('Invalid audio block')
      for (let i = 0; i < rows; i++) bars.push(Math.round(Math.sqrt(results[i]) * 1000))
    }
    return bars
  } finally {
    input.fill(0)
    results.fill(0)
  }
}

export function envelope(samples: Float32Array, size: number) {
  if (!Number.isSafeInteger(size) || size < 1) throw new RangeError('Invalid window size')
  const audio = analysis()
  if (!audio || size > audio.input.length) return envelopeTypeScript(samples, size)
  return analyze(audio, [samples], size)
}

export function monoPreviewTypeScript(channels: readonly Float32Array[]) {
  const mono = new Float32Array(channels[0].length)
  for (let i = 0; i < channels.length; i++) {
    const channel = channels[i]
    for (let j = 0; j < mono.length; j++) mono[j] += channel[j] / channels.length
  }
  return { mono, bars: envelopeTypeScript(mono, Math.max(1, Math.ceil(mono.length / 180))) }
}

export function monoPreview(channels: readonly Float32Array[]) {
  if (!channels.length || channels.some(channel => channel.length !== channels[0].length)) {
    throw new RangeError('Invalid audio channels')
  }
  const length = channels[0].length
  const size = Math.ceil(length / 180)
  const audio = analysis()
  if (!audio || !size || size > audio.input.length / 2) return monoPreviewTypeScript(channels)
  const mono = new Float32Array(length)
  return { mono, bars: analyze(audio, channels, size, mono) }
}

export function movement(now: Uint8ClampedArray, before: Uint8ClampedArray) {
  const video = analysis()
  if (!video || now.length !== frameBytes || before.length !== frameBytes) return movementTypeScript(now, before)
  try {
    video.frames.set(now)
    video.frames.set(before, frameBytes)
    const percent = Number(video.motion())
    const lines: number[] = []
    for (let i = 0; i < 24; i++) lines.push(video.results[i])
    return { lines, percent }
  } finally {
    video.frames.fill(0)
    video.results.fill(0)
  }
}
