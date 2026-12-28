import assert from 'node:assert/strict'
import {cpus} from 'node:os'
import {decodeBytes} from '../src/account/syncCodec.ts'

// Original Drive reader and a single-allocation JS control. No I/O or WebCrypto.
const readers=[
  encoded=>Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)),
  encoded=>{
    const raw=atob(encoded)
    const bytes=new Uint8Array(raw.length)
    for(let i=0;i<raw.length;i++)bytes[i]=raw.charCodeAt(i)
    return bytes
  },
  decodeBytes
]
console.log(process.version,process.platform,process.arch,cpus()[0].model)
console.log('Base64 decode including copies, p50/p95 ms: original / JS loop / current')
for(const size of [49153,6*1024*1024]){
  const bytes=new Uint8Array(size)
  for(let i=0;i<size;i++)bytes[i]=(i*31+i%17)&255
  const encoded=Buffer.from(bytes).toString('base64')
  const times=readers.map(()=>[])
  for(let round=0;round<24;round++){
    for(let j=0;j<readers.length;j++){
      const i=(round+j)%readers.length
      const start=performance.now()
      const result=readers[i](encoded)
      const elapsed=performance.now()-start
      assert.deepEqual(result,bytes)
      if(round>=3)times[i].push(elapsed)
    }
  }
  console.log(size,'bytes',...times.map(samples=>{
    samples.sort((a,b)=>a-b)
    return samples[10].toFixed(3)+'/'+samples[19].toFixed(3)
  }))
}
