import { rank, speed } from '../../native/modules.ts'

function load(encoded: string) {
  // Wasm memory is little-endian. Typed arrays use the host byte order.
  if (typeof WebAssembly === 'undefined' || typeof atob === 'undefined' ||
    new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) return null
  const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0))
  const { memory, INPUT, OUTPUT, capacity, run, RGBA, painted } = new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports
  if (!(memory instanceof WebAssembly.Memory) || !(INPUT instanceof WebAssembly.Global) ||
    !(OUTPUT instanceof WebAssembly.Global) || typeof capacity !== 'function' || typeof run !== 'function') {
    throw new TypeError('Invalid Lume WebAssembly module')
  }
  return { buffer: memory.buffer, input: Number(INPUT.value), output: Number(OUTPUT.value),
    pixels:RGBA instanceof WebAssembly.Global && typeof painted==='function'
      ? {input:Number(RGBA.value),check:(n:number)=>painted(n) as number}:null,
    limit: Number(capacity()), run: (count: number) => run(count) === 1 }
}

// Compile at first use. A browser policy may forbid Wasm even when the API exists.
function lazyModule(encoded: string) {
  let instance: ReturnType<typeof load> | undefined
  return () => {
    if (instance === undefined) {
      try {
        instance = load(encoded)
      } catch (error) {
        if (!(error instanceof WebAssembly.CompileError || error instanceof WebAssembly.LinkError ||
          error instanceof RangeError)) throw error
        instance = null
      }
    }
    return instance
  }
}

const cpp = lazyModule(speed)
const rust = lazyModule(rank)

export function hasSelection(data:Uint8ClampedArray) {
  if(data.length%4) throw Error('Pixels RGBA incompletos.')
  const wasm=cpp()
  if(wasm?.pixels) {
    const scratch=new Uint8Array(wasm.buffer,wasm.pixels.input,65536)
    for(let i=0;i<data.length;i+=scratch.length) {
      const slice=data.subarray(i,i+scratch.length)
      scratch.set(slice)
      if(wasm.pixels.check(slice.length)===1) return true
    }
    return false
  }
  for(let i=3;i<data.length;i+=4) if(data[i]<255) return true
  return false
}

export function speedStats(bins: readonly number[]) {
  if (!bins.length) return { median: 0, peak: 0 }
  const wasm = cpp()
  if (wasm && bins.length <= wasm.limit) {
    new Float64Array(wasm.buffer, wasm.input, bins.length).set(bins)
    if (wasm.run(bins.length)) {
      const result = new Float64Array(wasm.buffer, wasm.output, 2)
      return { median: result[0], peak: result[1] }
    }
  }
  const rates = bins.map(chars => chars / 3.5).sort((a, b) => a - b)
  return { median: (rates[Math.floor(rates.length / 2)] + rates[Math.floor((rates.length - 1) / 2)]) / 2,
    peak: rates[rates.length - 1] }
}

export function rankByScore(scores: Uint8Array) {
  const wasm = rust()
  if (wasm && scores.length <= wasm.limit) {
    new Uint8Array(wasm.buffer, wasm.input, scores.length).set(scores)
    if (wasm.run(scores.length)) {
      // A later request can reuse the same scratch space.
      return new Uint32Array(wasm.buffer, wasm.output, scores.length).slice()
    }
  }
  const groups: number[][] = []
  for (let i = scores.length - 1; i >= 0; i--) (groups[scores[i]] ??= []).push(i)
  return Uint32Array.from(groups.reverse().flat())
}
