import {test} from 'node:test'
import assert from 'node:assert/strict'
import {newAnswer, type Turn} from '../../src/chat/chat.ts'
import {streamFrame} from '../../src/chat/streamFrame.ts'

function status(text:string,tokens:number,omitted=0){
  const turn:Turn={prompt:{role:'user',text:'Pergunta'},answer:{...newAnswer('local'),text}}
  return {turn,tokens,omitted}
}

test('Uma publicação atualiza o leitor e o medidor com o mesmo turno e não muda a leitura anterior',()=>{
  const start=status('',21)
  const store=streamFrame(start)
  const seen:ReturnType<typeof status>[]=[]
  const a=store.subscribe(()=>seen.push(store.read()))
  const b=store.subscribe(()=>seen.push(store.read()))
  assert.equal(store.read(),start)
  const next=status('Resposta',24,3)
  store.publish(next)
  assert.equal(seen.length,2)
  assert.equal(seen[0],next)
  assert.equal(seen[1],next)
  assert.equal(start.turn.answer.text,'')
  a()
  store.publish(status('Resposta completa',28,3))
  assert.equal(seen.length,3)
  assert.equal(seen[2].turn.answer.text,'Resposta completa')
  b()
  store.publish(status('Encerrado',29))
  assert.equal(seen.length,3)
})

test('A nova resposta e uma revisão têm fluxos independentes, inclusive antes da montagem',()=>{
  const a=streamFrame(status('',54))
  const b=streamFrame(status('',13))
  a.publish(status('Já chegou',57))
  assert.equal(a.read().turn.answer.text,'Já chegou')
  let updates=0
  const stop=b.subscribe(()=>updates++)
  a.publish(status('Concluída',70))
  assert.equal(updates,0)
  assert.equal(b.read().tokens,13)
  b.publish(status('Segunda',16))
  assert.equal(updates,1)
  assert.equal(a.read().tokens,70)
  stop()
})
