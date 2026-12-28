import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { conversation, newAnswer } from '../../src/chat/chat.ts'
import { fold, rankedHits, searchDocuments, prepareSearch, searchMessages } from '../../src/history/versions.ts'
import { logic } from '../../src/platform/logic.ts'
import { startSearch, type SearchRequest } from '../../src/history/tantivy.ts'
import { getModel, withModel } from '../../shared/models.ts'

const wasm = await WebAssembly.compile(new Uint8Array(await readFile(new URL('../../native/search.wasm',import.meta.url))))

test('A escolha do índice respeita as cotas por palavra em UTF-8 após normalizar a consulta', () => {
  const {indexable_query}=logic()
  assert.equal(indexable_query('… !'),false)
  assert.equal(indexable_query('ação '.repeat(64)),true)
  assert.equal(indexable_query('ação '.repeat(65)),false)
  assert.equal(indexable_query('é'.repeat(255)),true)
  assert.equal(indexable_query('é'.repeat(256)),false)
  assert.equal(indexable_query('東'.repeat(85)),true)
  assert.equal(indexable_query('東'.repeat(86)),false)
})

test('Tantivy combina palavras, completa prefixos, prioriza termos exatos e mantém os ids', async () => {
  const engine = await startSearch(wasm)
  engine.index(['bancos regionais','','banco regional','banco privado','ação local','東京'].map(fold))
  assert.deepEqual([...engine.search('banco',6)].sort(),[0,2,3])
  assert.deepEqual([...engine.search('banco regional',6)],[2])
  assert.deepEqual([...engine.search('banco regi',2)],[2,0])
  assert.deepEqual([...engine.search('banco regi',1)],[2])
  assert.deepEqual([...engine.search(fold('AÇÃO'),6)],[4])
  assert.deepEqual([...engine.search('東',6)],[5])
  assert.deepEqual([...engine.search('nada',6)],[])
  assert.deepEqual([...engine.search('ação',0)],[])
})

test('O índice em memória pode ser substituído e não mistura conversas', async () => {
  const engine = await startSearch(wasm)
  engine.index([])
  assert.equal(engine.search('apagar',20).length,0)
  engine.index(['apagar'])
  const old = engine.search('apagar',20)
  engine.index(['novo'])
  assert.equal(engine.search('apagar',20).length,0)
  assert.deepEqual([...old],[0])
  assert.deepEqual([...engine.search('novo',2)],[0])
})

test('A codificação preserva os limites entre documentos curtos, longos e multibyte', async () => {
  const engine = await startSearch(wasm)
  engine.index(['東京 '.repeat(3000)+'último', '', '東京', '𠮷 '.repeat(9000)+'fim', 'x', '𠮷'])
  assert.deepEqual([...engine.search('último',6)],[0])
  assert.deepEqual([...engine.search('fim',6)],[3])
  assert.deepEqual([...engine.search('東',6)],[0,2])
  assert.deepEqual([...engine.search('𠮷',6)].sort(),[3,5])
  assert.deepEqual([...engine.search('x',6)],[4])
})

test('Resultados do índice respeitam pasta e favorito, abrem o lado correto e não duplicam título', async () => {
  const settings = withModel(getModel())
  const first = conversation(settings)
  const draft = {...conversation(settings),draftTitle:'Relatório anual'}
  first.turns.push({
    prompt:{role:'user', text:'Relatório',files:[{name:'nota.txt',mime:'text/plain',data:'anexosecreto'}]},
    answer:{...newAnswer(settings.model),text:'Segue o relatório mensal'},favoriteAnswer:true
  })
  const docs = searchDocuments([draft,first])
  const engine = await startSearch(wasm)
  engine.index(docs.map(d => fold(d.text)))
  const ids = engine.search('relat',docs.length)
  const scope = new Set([first.id])
  const hits = rankedHits(docs,ids,scope,'relat',false,40)
  const packed=prepareSearch([draft,first])
  assert.deepEqual(packed.texts,docs.map(d=>d.text))
  assert.deepEqual(rankedHits(packed,ids,scope,'relat',false,40),hits)
  assert.equal(hits.length,2)
  assert.ok(hits.every(hit => hit.chat === first && hit.index === 0))
  assert.deepEqual(rankedHits(docs,ids,scope,'relat',true,40).map(h => h.side),['answer'])
  assert.equal(rankedHits(docs,ids,new Set([draft.id]),'relat',false,40)[0].index,-1)
  assert.equal(engine.search('anexosecreto',5).length,0)
})

test('A busca literal mostra o título quando só ele corresponde, preservando o destino e os favoritos',()=>{
  const settings=withModel(getModel())
  const chat=conversation(settings)
  chat.name='Açúcar e café'
  chat.turns.push({prompt:{role:'user',text:'Pergunta sobre açúcar'},
    answer:{...newAnswer(settings.model),text:'Resposta sem relação'}})
  const [hit]=searchMessages([chat],'acucar cafe',false,10)
  assert.equal(hit.snippet,chat.name)
  assert.equal(hit.chat,chat)
  assert.equal(hit.index,0)
  assert.equal(hit.side,'prompt')
  assert.deepEqual(searchMessages([chat],'acucar cafe',true,10),[])
  chat.turns[0].favoritePrompt=true
  assert.equal(searchMessages([chat],'acucar cafe',true,10)[0].snippet,chat.name)
  assert.equal(searchMessages([chat],'acucar',true,10)[0].snippet,'Pergunta sobre açúcar')
})

test('A prévia em blocos exige todas as palavras na mesma mensagem sem cruzar os limites',()=>{
  const texts:string[]=Array.from({length:512},(_,i)=>i%2?'AÇÚCAR':'cafe\u0301')
  texts[127]='café e açúcar'
  texts[128]='x'.repeat(90000)+' açúcar e cafe\u0301'
  texts[255]='café com açúcar'
  texts[511]='Açúcar\nCAFÉ'
  const ids=(term:string,limit:number)=>[...logic().literal_ids(texts,term,limit)]
  assert.deepEqual(ids('cafe acucar',10),[127,128,255,511])
  assert.deepEqual(ids(' CAFÉ   AÇÚCAR ',2),[127,128])
  assert.deepEqual(ids('cafeacucar',10),[])
  assert.deepEqual(ids('açúcar',0),[])
  assert.deepEqual(ids(' ',10),[])
  const variants=['AÇÃO','Ação local','東京','école','ΔΟΣ','Dos','ВОСХОД','a\u0301','🖌','🙂']
  const corpus=Array.from({length:900},(_,i)=>variants[i%variants.length]+' '+i)
  for(const term of ['a','ação','eC','δΟς','東','о','🖌','99','🙂','ausente']){
    const expected=corpus.flatMap((text,i)=>fold(text).includes(fold(term))?[i]:[])
    assert.deepEqual([...logic().literal_ids(corpus,term,1000)],expected,term)
  }
})

test('Índice compacto mantém título, posição e favoritos quando há mensagens sem texto',()=>{
  const chat=conversation(withModel(getModel()))
  chat.name='Nome'
  for(let i=0;i<16;i++){
    chat.turns.push({
      prompt:{role:'user',text:i&1?'p'+i:''},
      answer:{...newAnswer(chat.settings.model),text:i&2?'r'+i:''},
      favoritePrompt:!!(i&4),favoriteAnswer:!!(i&8)
    })
  }
  const batch=prepareSearch([chat])
  const expected=[{chat,index:0,side:'prompt',text:'Nome',favorite:false}]
  for(let i=15;i>=0;i--){
    if(i&1)expected.push({chat,index:i,side:'prompt',text:'p'+i,favorite:!!(i&4)})
    if(i&2)expected.push({chat,index:i,side:'answer',text:'r'+i,favorite:!!(i&8)})
  }
  assert.deepEqual(batch.texts.map((_,i)=>batch.read(i)),expected)
  assert.equal(batch.read(0xffffffff),undefined)
  assert.throws(()=>logic().search_positions(Uint32Array.of(2),Uint8Array.of(1)),/inválido/)
})

test('O worker usa o contrato da tela e atende a consulta mais recente feita durante a indexação', {timeout:5000}, async t => {
  const messages: {indexed?:boolean,serial?:number,ids?:Uint32Array,error?:boolean}[] = []
  let finish!: () => void
  const completed = new Promise<void>(resolve => { finish = resolve })
  const worker = {
    onmessage: undefined as ((event:{data:SearchRequest}) => void) | undefined,
    postMessage(value:typeof messages[number]) {
      messages.push(value)
      if (value.error || value.serial) finish()
    }
  }
  Object.defineProperty(globalThis,'self',{value:worker,configurable:true})
  t.after(() => { Reflect.deleteProperty(globalThis,'self') })
  const request = t.mock.method(globalThis,'fetch',async (url:URL) => {
    assert.equal(url.href,new URL('../../native/search.wasm',import.meta.url).href)
    return new Response(new Uint8Array(await readFile(url)))
  })
  await import('../../src/history/search.worker.ts')
  worker.onmessage!({data:{documents:['Café da tarde','Água e açúcar','Café da manhã']}})
  worker.onmessage!({data:{serial:1,term:'acucar'}})
  worker.onmessage!({data:{serial:2,term:'manha CAF'}})
  await completed
  assert.equal(request.mock.callCount(),1)
  assert.deepEqual(messages,[{indexed:true},{serial:2,ids:Uint32Array.of(2)}])
})
