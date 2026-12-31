import assert from 'node:assert/strict'
import test from 'node:test'
import {newAnswer,sessionUsage,usageTable,type Answer,type Turn} from '../../src/chat/chat.ts'
import {changeLanguage,locale} from '../../src/ui/i18n.ts'

const row=(usage?:Answer['usage']):Turn=>({
  prompt:{role:'user',text:''},answer:{...newAnswer('local'),usage},
})

test('Cada turno simples lê uma única vez a lista das medições anteriores',()=>{
  const usage=(n:number)=>({type:'usage' as const,input:n,output:n,cached:n,reasoning:n})
  const turn=row(usage(2))
  let reads=0
  Object.defineProperty(turn.answer,'priorUsage',{get(){return ++reads===1?[usage(7)]:[]}})
  const summary=sessionUsage([turn])
  assert.equal(summary.input,9)
  assert.equal(summary.cached,9)
  assert.equal(reads,1)
})

test('Ausência não ganha asterisco e o zero parcial não vira uma medição exata',()=>{
  const empty={input:'—',output:'—',cached:'—',reasoning:'—'}
  assert.deepEqual(usageTable([row()]),{last:empty,total:empty,partial:false})
  const measured=row({type:'usage',input:0,output:0,cached:0,reasoning:0})
  assert.deepEqual(usageTable([row(),measured]),{
    last:{input:'0',output:'0',cached:'0',reasoning:'0'},
    total:{input:'—*',output:'—*',cached:'—*',reasoning:'—*'},partial:true,
  })
})

test('Histórico editado preserva gerações, zeros e mudança de idioma no painel de uso',()=>{
  const edited=row({type:'usage',input:1,output:1})
  edited.edited=true
  edited.generations=[
    {model:'a',usage:{type:'usage',input:15000,output:0,cached:0}},
    {model:'b',usage:{type:'usage',input:12,output:3,reasoning:2}},
  ]
  assert.equal(sessionUsage([edited]).lastInput,15012)
  const store={setItem(){}}, initial=locale()
  try {
    for(const language of ['en','es','pt-BR'] as const){
      changeLanguage(language,store)
      const expected={input:(15012).toLocaleString(language),output:'3',cached:'—*',reasoning:'2*'}
      const table=usageTable([edited])
      assert.deepEqual(table,{last:expected,total:expected,partial:true})
      assert.notEqual(table.last,table.total)
    }
  } finally { changeLanguage(initial,store) }
})
