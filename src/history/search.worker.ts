import { startSearch, type SearchRequest } from './tantivy.ts'
import { fold } from './fold.ts'
import { foldChat } from './foldChat.ts'

const ready = (async () => {
  const url = new URL('../../native/search.wasm',import.meta.url)
  const response = await fetch(url,{ credentials:'omit',redirect:'error' })
  if (!response.ok) throw new Error('Índice indisponível.')
  return startSearch(await WebAssembly.compile(await response.arrayBuffer()))
})()

let size = 0
let next: Extract<SearchRequest,{term:string}> | undefined
let readyForQueries = false

function run() {
  const request = next
  if (!request || !readyForQueries) return
  next = undefined
  void ready.then(engine => {
    const ids = engine.search(fold(request.term),size)
    self.postMessage({serial:request.serial,ids}, { transfer:[ids.buffer] })
  }).catch(() => self.postMessage({error:true}))
}

self.onmessage = ({data}: MessageEvent<SearchRequest>) => {
  if ('documents' in data) {
    const docs = data.documents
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
