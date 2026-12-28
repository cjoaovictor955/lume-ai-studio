export type SearchRequest = { documents: string[], searchModule?:WebAssembly.Module, shareModule?:boolean } | { term: string, serial: number }

// Narrow WASI host for a RAM-only index. No filesystem, environment or network access.
export async function startSearch(module: WebAssembly.Module) {
  let memory: WebAssembly.Memory
  const view = () => new DataView(memory.buffer)
  const wasi = {
    random_get(ptr: number, length: number) {
      const bytes = new Uint8Array(memory.buffer,ptr,length)
      for (let i=0; i<bytes.length; i+=65536) crypto.getRandomValues(bytes.subarray(i,i+65536))
      return 0
    },
    clock_time_get(id: number, _precision: bigint, ptr: number) {
      const nanos = id === 0 ? BigInt(Date.now())*1_000_000n : BigInt(Math.floor(performance.now()*1e6))
      view().setBigUint64(ptr,nanos,true)
      return 0
    },
    environ_sizes_get(count: number, bytes: number) {
      view().setUint32(count,0,true)
      view().setUint32(bytes,0,true)
      return 0
    },
    environ_get: () => 0,
    fd_write: () => 8,
    poll_oneoff: () => 52,
    sched_yield: () => 0,
    proc_exit() { throw new Error('O índice local foi interrompido.') }
  }
  const instance = await WebAssembly.instantiate(module,{wasi_snapshot_preview1:wasi})
  const api = instance.exports as {
    _initialize:()=>void, memory: WebAssembly.Memory, input:(len:number)=>number, reset:()=>number, add:(id:number)=>number,
    finish:()=>number, search:(limit:number)=>number, results:()=>number
  }
  memory = api.memory
  api._initialize()
  const utf8 = new TextEncoder()
  // Most messages fit in one reusable buffer. Three bytes per UTF-16
  // code unit cover even isolated surrogates, without a partial write.
  const scratch = new Uint8Array(8192)
  function write(value: string) {
    const bytes = typeof utf8.encodeInto==='function' && value.length*3 <= scratch.length
      ? scratch.subarray(0,utf8.encodeInto(value,scratch).written)
      : utf8.encode(value)
    const ptr = api.input(bytes.length)
    if (!ptr) throw new Error('Sem espaço para o índice.')
    new Uint8Array(memory.buffer,ptr,bytes.length).set(bytes)
  }
  return {
    index(documents: string[]) {
      if (api.reset() !== 1) throw new Error('Falha ao iniciar o índice.')
      for (const [id, text] of documents.entries()) {
        if (!text) continue
        write(text)
        if (api.add(id) !== 1) throw new Error('Falha na indexação.')
      }
      if (api.finish() !== 1) throw new Error('Falha ao concluir o índice.')
    },
    search(query:string,limit:number) {
      if (!limit || !query.trim()) return new Uint32Array()
      write(query)
      const n = api.search(limit)
      if (n < 0 || n > limit) throw new Error('Falha na busca.')
      return new Uint32Array(memory.buffer,api.results(),n).slice()
    },
  }
}
