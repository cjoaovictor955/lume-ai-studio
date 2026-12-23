import test from 'node:test'
import assert from 'node:assert/strict'
import {placeHint} from '../src/interface.ts'
import {applyEvent,newAnswer,sessionUsage,type Turn} from '../src/chat.ts'

const turn=():Turn=>({prompt:{role:'user',text:'Teste'},answer:newAnswer('modelo')})

test('soma rodadas do turno e da sessão sem inflar a janela da última chamada',()=>{
  const a=turn(),b=turn()
  a.answer=applyEvent(a.answer,{type:'usage',input:50000,output:7000,reasoning:6000},100)
  b.answer=applyEvent(b.answer,{type:'usage',input:1600,output:700,reasoning:600},100)
  b.answer=applyEvent(b.answer,{type:'usage',input:2061,output:1066,reasoning:900},200)
  assert.equal(b.answer.usage?.input,2061)
  assert.deepEqual(sessionUsage([a,b]),{input:53661,output:8766,reasoning:7500,lastInput:3661,partial:false,partialReasoning:false})
})

test('distingue zero de ausência de dados e não repete a última entrada conhecida',()=>{
  const a=turn(),b=turn()
  assert.equal(sessionUsage([]).lastInput,undefined)
  assert.equal(sessionUsage([a]).output,undefined)
  a.answer=applyEvent(a.answer,{type:'usage',input:42,output:0},500)
  const incomplete=sessionUsage([a,b])
  assert.equal(incomplete.lastInput,undefined)
  assert.equal(incomplete.reasoning,undefined)
  assert.equal(incomplete.output,0)
  assert.equal(incomplete.partial,true)
  b.answer=applyEvent(b.answer,{type:'usage',input:0,output:0,reasoning:0},150)
  const both=sessionUsage([a,b])
  assert.equal(both.reasoning,0)
  assert.equal(both.lastInput,0)
  assert.equal(both.partialReasoning,true)
})

test('dicas respeitam as margens e mudam de lado junto às bordas',()=>{
  assert.deepEqual(placeHint({left:0,width:32,top:0,bottom:32},140,32,360,720),
    {above:false,left:8,top:41,arrow:12})
  assert.deepEqual(placeHint({left:328,width:32,top:688,bottom:720},140,32,360,720),
    {above:true,left:212,top:647,arrow:128})
})
