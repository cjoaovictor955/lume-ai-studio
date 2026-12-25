import test from 'node:test'
import assert from 'node:assert/strict'
import {newAnswer,applyEvent} from '../../src/chat/chat.ts'
import {reasoningStart} from '../../src/chat/streamActivity.ts'

test('Relógio do raciocínio não soma espera inicial nem pesquisas e coincide com o histórico',()=>{
  const start=900
  const thinking={type:'status' as const,stage:'reasoning' as const}
  let a=applyEvent(newAnswer('gpt-5.4-mini'),thinking,10000)
  a=applyEvent(a,{type:'summary',delta:'A'},18000)
  assert.equal(start+20000-reasoningStart(start,a),10000)
  a=applyEvent(a,{type:'status',stage:'web'},20000)
  a=applyEvent(a,thinking,26000)
  const live=start+50000-reasoningStart(start,a)
  a=applyEvent(a,{type:'text',delta:'Texto'},50000)
  a=applyEvent(a,{type:'done'},53000)
  assert.equal(live,34000)
  assert.equal(live,a.reasoningMs)
  assert.equal(a.elapsed,53000)
})
