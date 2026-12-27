import * as bindings from '../../native/generated/logic.js'

// One content-addressed Wasm file for the app and all workers. Each realm
// needs a separate instance, including its own memory.
const url=new URL('../../native/generated/logic.wasm',import.meta.url)
let compiled:WebAssembly.Module|undefined
let pending:Promise<void>|undefined

function init(module:WebAssembly.Module){
  bindings.initSync({module})
  compiled=module
}

async function load(shared?:WebAssembly.Module){
  if(compiled)return
  if(shared)return init(shared)
  if(url.protocol==='file:'){ensureLogic();return}
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),30000)
  try {
    const response=await fetch(url,{redirect:'error',signal:controller.signal})
    if(!response.ok)throw Error('WebAssembly HTTP '+response.status)
    const module=typeof WebAssembly.compileStreaming==='function' && response.headers.get('Content-Type')==='application/wasm'
      ?await WebAssembly.compileStreaming(response)
      :await WebAssembly.compile(await response.arrayBuffer())
    init(module)
  } finally {clearTimeout(timer)}
}

export function prepareLogic(shared?:WebAssembly.Module){
  return pending??=load(shared).catch(error=>{pending=undefined;throw error})
}

export type LogicJob<T>=T & {logicModule?:WebAssembly.Module}

export function postLogicJob<T extends object>(target:Pick<Worker,'postMessage'>,job:T,
  modules?:Record<string,WebAssembly.Module>){
  if(compiled){
    try {
      target.postMessage({...modules,logicModule:compiled,...job})
      return
    } catch(error){
      // Some WebViews cannot clone modules. Retry with no compiled code.
      if(!(error instanceof DOMException && error.name==='DataCloneError'))throw error
    }
  }
  target.postMessage(job)
}

// Workers call ensureLogic() before a statically named binding. Returning
// the whole namespace would keep every generated wrapper in each worker.
export {bindings}
export function ensureLogic(){
  // Node tests and offline CLI benchmarks use the same bytes synchronously.
  if(!compiled && !import.meta.env?.PROD && url.protocol==='file:' && typeof process!=='undefined'){
    init(new WebAssembly.Module(process.getBuiltinModule('node:fs').readFileSync(url)))
  }
  if(!compiled)throw Error('WebAssembly ainda não está disponível.')
}

export function logic(){
  ensureLogic()
  return bindings
}
