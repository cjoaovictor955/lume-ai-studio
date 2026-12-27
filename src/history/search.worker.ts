import { startSearch, type SearchRequest } from './tantivy.ts'
import { fold } from './fold.ts'
import { foldChat } from './foldChat.ts'
import { prepareLogic,type LogicJob } from '../platform/logic.ts'

async function loadSearch(shared?:WebAssembly.Module,canShare=false){
  if(shared)return startSearch(shared)
  const url = new URL('../../native/search.wasm',import.meta.url)
  const response = await fetch(url,{ credentials:'omit',redirect:'error' })
  if (!response.ok) throw new Error('Índice indisponível.')
  const module=typeof WebAssembly.compileStreaming==='function' && response.headers.get('content-type')==='application/wasm'
    ?await WebAssembly.compileStreaming(response)
    :await WebAssembly.compile(await response.arrayBuffer())
  const engine=await startSearch(module)
  // Only send the compiled code back. The instance and every indexed
  // document disappear when the dialog closes and its worker terminates.
  if(canShare){
    try { self.postMessage({searchModule:module}) }
    catch(error){
      if(!(error instanceof DOMException && error.name==='DataCloneError'))throw error
    }
  }
  return engine
}

let ready:ReturnType<typeof loadSearch>|undefined
let size = 0
let next: Extract<SearchRequest,{term:string}> | undefined
let readyForQueries = false

function run() {
  const request = next
  if (!request || !readyForQueries || !ready) return
  next = undefined
  void ready.then(engine => {
    const ids = engine.search(fold(request.term),size)
    self.postMessage({serial:request.serial,ids}, { transfer:[ids.buffer] })
  }).catch(() => self.postMessage({error:true}))
}

self.onmessageerror = () => self.postMessage({error:true})
self.onmessage = ({data}: MessageEvent<LogicJob<SearchRequest>>) => {
  if ('documents' in data) {
    const docs = data.documents
    ready??=Promise.all([
      loadSearch(data.searchModule,!!data.logicModule && data.shareModule),
      prepareLogic(data.logicModule)
    ]).then(([engine])=>engine)
    void ready.then(engine => {
      size = docs.length
      for (let i=0;i<size;i++) docs[i] = foldChat(docs[i])
      engine.index(docs)
      readyForQueries = true
      self.postMessage({indexed:true})
      run()
    }).catch(() => self.postMessage({error:true}))
  } else {
    next = data
    run()
  }
}
