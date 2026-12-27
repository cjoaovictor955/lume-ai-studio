import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {getModel,withModel} from '../../shared/models.ts'
import {newAnswer,type Conversation} from '../../src/chat/chat.ts'
import {base64,compress,decompress,historyDelta,mergeHistory,prepareHistory,unpack} from '../../src/account/syncHistory.ts'

function chat(i:number):Conversation {
  const settings=withModel(getModel())
  return {id:i.toString(16).padStart(36,'0'),updated:i,settings,temporary:false,
    turns:[{prompt:{role:'user',text:'Ação 🚀 東 e\u0301 \ud800'},
      answer:{...newAnswer(settings.model),text:'Resposta\n'+i},favoriteAnswer:true}]}
}
function digest({folder:_folder,...c}:Conversation) {
  return createHash('sha256').update(JSON.stringify(c)).digest('base64')
}

async function payload(json:string){
  const stream=new Blob([json]).stream().pipeThrough(new CompressionStream('gzip'))
  return {data:await new Response(stream).arrayBuffer(),suffix:'.test',file:{id:'test',version:'2'}}
}

test('Sincronização reaproveita o JSON validado, sem recodificar um histórico idêntico',async t=>{
  const rows=[chat(1),chat(2),chat(3)]
  for(const c of rows)c.turns[0].answer.text='🧩 e "código", }],{\n'.repeat(8100)+c.id
  const local=rows.map(c=>({...c,folder:'PC'}))
  const base=Object.fromEntries(rows.map(c=>[c.id,digest(c)]))
  const db={cloudSnapshot:async()=>({chats:local,base,recent:[],file:'test'})}
  const raw=JSON.stringify(rows)
  const file=await payload(raw)
  const calls=t.mock.method(JSON,'stringify')
  const {plan,packed}=await prepareHistory(db,file)
  const count=calls.mock.callCount()
  calls.mock.restore()
  assert.equal(count,rows.length)
  assert.equal(plan.changes.size,0)
  assert.equal(plan.upload,false)
  assert.equal(packed,undefined)
  assert.deepEqual(plan.next,base)
  assert.equal(plan.chats[0].turns,local[0].turns)
  assert.equal(local[0].folder,'PC')

  // The same content need not have a canonical wire representation.
  for(const json of [' '+raw,raw.replace('Ação','\\u0041ção'),JSON.stringify([...rows].reverse()),
    JSON.stringify(rows.map(c=>({...c,folder:'outro'})))]){
    const delta=await historyDelta(db,await payload(json))
    assert.deepEqual(delta.plan.next,base)
    assert.equal(delta.plan.changes.size,0)
  }
  const changed=structuredClone(rows)
  changed[1].turns[0].answer.text=changed[1].turns[0].answer.text.slice(0,-1)+'B'
  changed[2].turns[0].prompt.text+=' nova'
  const revision=await payload(JSON.stringify(changed))
  const delta=await historyDelta(db,revision)
  assert.deepEqual([...delta.plan.changes.keys()],changed.slice(1).map(c=>c.id))
  assert.equal(delta.plan.changes.get(changed[1].id)?.folder,'PC')
  assert.deepEqual(delta.plan.next,Object.fromEntries(changed.map(c=>[c.id,digest(c)])))
  local[1].turns[0].answer={...local[1].turns[0].answer,text:'Outro texto local'}
  const conflict=await prepareHistory(db,revision)
  assert.equal(conflict.plan.copies,1)
  assert.equal(conflict.plan.chats.length,4)
  assert.ok(conflict.plan.chats.some(c=>c.turns[0].answer.text===changed[1].turns[0].answer.text))
  assert.ok(conflict.plan.chats.some(c=>c.turns[0].answer.text==='Outro texto local'))
  const invalid=await payload(raw.replace('"role":"user"','"role":"invalid"'))
  await assert.rejects(prepareHistory(db,invalid),/não é compatível/)
})

test('IDs ambíguos, modelos sem provedor e mensagens inválidas bloqueiam o plano',async()=>{
  const row=chat(1)
  for(const malformed of [
    row, null, {...row,id:[row.id]}, {...row,id:chat(2).id+'\n'},
    {...chat(2),settings:null}, {...chat(2),settings:{system:''}},
    {...chat(2),settings:{...row.settings,provider:'incorreto'}},
    {...chat(2),turns:[null]}, {...chat(2),turns:[{...row.turns[0],prompt:null}]}
  ]){
    const body=new Blob([JSON.stringify([row,malformed])])
    const data=await new Response(body.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
    await assert.rejects(unpack(data),/não é compatível/)
  }
})

test('Mesclagem mantém digests, ordem, rascunhos e cópias divergentes em vários lotes',async()=>{
  const local=Array.from({length:45},(_,i)=>({...chat(i),folder:'local'}))
  const base=Object.fromEntries(local.map(c=>[c.id,digest(c)]))
  const remote=await unpack(await compress(local))
  remote[3].name='Do celular'
  remote[3].folder='outra'
  local[9].name='Do PC'
  for(const i of [0,20,40]){
    local[i].turns[0].answer.text='Minha edição'
    remote[i].turns[0].answer.text='Outra edição'
    remote[i].branch={parent:local[1].id,root:local[1].id,at:1,kind:'fork'}
  }
  const [deleted,draft]=remote.splice(41,2)
  remote.push(chat(50))
  const original=structuredClone({local,remote})
  const result=await mergeHistory(local,remote,base,new Set([draft.id]))
  assert.deepEqual({local,remote},original)
  assert.equal(result.copies,3)
  assert.equal(result.upload,true)
  const copies=result.chats.filter(c=>!(c.id in base) && c.id!==remote.at(-1)!.id)
  assert.equal(copies.length,3)
  assert.deepEqual(result.chats.map(c=>c.id),
    [...local.map(c=>c.id).filter(id=>id!==deleted.id),...copies.map(c=>c.id),remote.at(-1)!.id])
  for(const [i,copy] of copies.entries()){
    const {folder:_folder,...source}=remote[i*20]
    assert.deepEqual(copy,{...source,id:copy.id,name:'Outra versão · '+source.turns[0].prompt.text})
  }
  assert.deepEqual([...result.changes.keys()],[copies[0].id,local[3].id,copies[1].id,copies[2].id,deleted.id,remote.at(-1)!.id])
  assert.equal(result.changes.get(deleted.id),undefined)
  assert.equal(result.changes.get(local[3].id)?.folder,'local')
  assert.equal(result.changes.get(local[3].id)?.name,'Do celular')
  assert.equal(result.chats[9].name,'Do PC')
  assert.ok(result.chats.every(c=>!Object.hasOwn(c,'folder')))
  assert.deepEqual(result.next,Object.fromEntries(result.chats.map(c=>[c.id,digest(c)])))
  const roundtrip=await unpack(await compress(result.chats))
  const again=await mergeHistory(result.chats,roundtrip,result.next,new Set())
  assert.equal(again.upload,false)
  assert.equal(again.changes.size,0)
  assert.deepEqual(again.next,result.next)
})

test('Ordem da base e referências dos turnos sobrevivem ao conflito com corte UTF-16',async()=>{
  const a=chat(1),b=chat(2),same=chat(3)
  const remote=chat(2)
  remote.turns[0].prompt.text='x'.repeat(54)+'🚀'
  const merged=await mergeHistory([a,b,same],[remote,same],{},new Set())
  const copy=merged.chats[3]
  assert.equal(copy.name,'Outra versão · '+'x'.repeat(54)+'\ud83d')
  assert.equal(copy.turns,remote.turns)
  assert.equal(merged.chats[0].turns,a.turns)
  assert.notEqual(merged.chats[0],a)
  assert.deepEqual(Object.keys(merged.next),[same.id,a.id,b.id,copy.id])
  assert.equal(merged.next[copy.id],digest(copy))
})

test('Campos JSON extras permanecem dados durante a cópia de um histórico remoto',async()=>{
  const remote={...chat(4),['__proto__']:{folder:'privada'},extension:{version:1}}
  const [decoded]=await unpack(await compress([remote]))
  const result=await mergeHistory([],[decoded],{},new Set())
  const incoming=result.changes.get(remote.id)!
  // JSON drops optional settings whose value is undefined.
  assert.deepEqual(incoming,decoded)
  assert.equal(Object.hasOwn(incoming,'__proto__'),true)
  assert.equal(Object.getPrototypeOf(incoming),Object.prototype)
  assert.equal(incoming.folder,undefined)
  assert.equal(result.next[remote.id],digest(remote))
})

test('UTF-8 em vários blocos de gzip preserva caracteres e recusa arquivos truncados e excessivos',async()=>{
  const value={text:'ação 東京 🚀\0\ud800'.repeat(40000)}
  const data=await compress(value)
  assert.deepEqual(await decompress(data),value)
  await assert.rejects(decompress(data.slice(0,-5)))
  const chunk='x'.repeat(1024*1024)
  const oversized=new Blob([...Array<string>(48).fill(chunk),'x'])
  const zipped=await new Response(oversized.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer()
  await assert.rejects(decompress(zipped),/grande demais/)
})

test('SHA-256 reaproveita só JSON idêntico e mantém os bytes de cada chamada concorrente',async t=>{
  const local=Array.from({length:40},(_,i)=>chat(i))
  local[1].turns[0].answer.text='漢🚀'.repeat(45000)
  const remote=structuredClone(local)
  remote[0].folder='outra'
  remote[2].turns[0].answer.text='Edição sem alterar o horário'
  const base=Object.fromEntries(local.map(c=>[c.id,digest(c)]))
  const sha=t.mock.method(crypto.subtle,'digest')
  const [plan,other]=await Promise.all([
    mergeHistory(local,remote,base,new Set()),
    mergeHistory(local,[],{},new Set())
  ])
  assert.equal(sha.mock.callCount(),2*local.length+1)
  assert.deepEqual([...plan.changes.keys()],[remote[2].id])
  assert.deepEqual(plan.next,Object.fromEntries(remote.map(c=>[c.id,digest(c)])))
  assert.deepEqual(other.next,base)
})

test('Falha no SHA-256 interrompe a mesclagem sem editar os originais',async t=>{
  const local=Array.from({length:40},(_,i)=>chat(i))
  const before=structuredClone(local)
  const digest=t.mock.method(crypto.subtle,'digest')
  digest.mock.mockImplementationOnce(async()=>{throw Error('Falha de teste')},19)
  await assert.rejects(mergeHistory(local,[],{},new Set()),/Falha de teste/)
  assert.deepEqual(local,before)
})

test('Base64 de partes de documento cobre blocos parciais, offsets e todos os bytes',t=>{
  const instances=t.mock.method(WebAssembly,'Instance')
  const bytes=new Uint8Array(6*1024*1024+7)
  for(let i=0;i<bytes.length;i++)bytes[i]=i&255
  for(const size of [0,1,2,3,32,4095,4096,4097,49151,49152,49153,98306,6*1024*1024]){
    const part=bytes.subarray(7,7+size)
    const expected=Buffer.from(part).toString('base64')
    assert.equal(base64(part),expected)
    Object.defineProperty(part,'toBase64',{value:undefined})
    assert.equal(base64(part),expected)
    if(size===32)assert.equal(instances.mock.callCount(),0)
  }
  assert.equal(instances.mock.callCount(),1)
})

test('Base64 com WebAssembly bloqueado conserva o padding sem recompilar',async t=>{
  const blocked=t.mock.method(WebAssembly,'Module',function(){throw new WebAssembly.CompileError('blocked')})
  const path='../../src/account/syncCodec.ts?blocked'
  const fallback:typeof import('../../src/account/syncCodec.ts')=await import(path)
  for(const size of [12287,12288,12289,49155]){
    const bytes=Uint8Array.from({length:size},(_,i)=>i&255)
    Object.defineProperty(bytes,'toBase64',{value:undefined})
    assert.equal(fallback.base64(bytes),Buffer.from(bytes).toString('base64'))
  }
  assert.equal(blocked.mock.callCount(),1)
})
