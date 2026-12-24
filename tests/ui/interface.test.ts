import test from 'node:test'
import assert from 'node:assert/strict'
import {catalogWithFavorite,catalogModel} from '../../shared/models.ts'
import {cacheRead} from '../../server/transport.ts'
import {placeHint,sendOnEnter,touchComposer} from '../../src/ui/interface.ts'
import {applyEvent,newAnswer,sessionUsage,usageTable,contextWindow,type Turn} from '../../src/chat/chat.ts'

const turn=():Turn=>({prompt:{role:'user',text:'Teste'},answer:newAnswer('modelo')})

test('janela não inclui custos acumulados e não arredonda para cheia antes do limite',()=>{
  assert.deepEqual(contextWindow(174532,1050000),{remaining:875468,percent:16.62})
  assert.equal(contextWindow(1049999,1050000).percent,99.99)
  assert.deepEqual(contextWindow(1050001,1050000),{remaining:0,percent:100})
})

test('cache zero parcial não vira total confirmado e raciocínio não duplica a saída',()=>{
  const a=turn(),b=turn()
  a.answer=applyEvent(a.answer,{type:'usage',input:425901,output:30000,reasoning:12000},10)
  b.answer=applyEvent(b.answer,{type:'usage',input:170118,cached:0,output:4567,reasoning:1558},20)
  const {last,total}=usageTable([a,b])
  assert.equal(last.cached,'0')
  assert.equal(total.cached,'—*')
  assert.equal(total.input,(596019).toLocaleString('pt-BR'))
  assert.equal(total.output,(34567).toLocaleString('pt-BR'))
  assert.equal(total.reasoning,(13558).toLocaleString('pt-BR'))
  assert.equal(usageTable([a,b,turn()]).last.input,'—')
  assert.equal(usageTable([a,b,turn()]).total.output,total.output+'*')
})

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

test('cache é subconjunto da entrada e só agrega leituras informadas',()=>{
  const a=turn(),b=turn()
  a.answer=applyEvent(a.answer,{type:'usage',input:80,cached:60,output:20},20)
  b.answer=applyEvent(b.answer,{type:'usage',input:100,cached:0,output:5},20)
  b.answer=applyEvent(b.answer,{type:'usage',input:120,cached:80,output:1},40)
  const totals=sessionUsage([a,b])
  assert.equal(totals.input,300)
  assert.equal(totals.cached,140)
  assert.equal(totals.lastInput,220)
  assert.equal(totals.lastCached,80)
  b.answer=applyEvent(b.answer,{type:'usage',input:50,output:4},60)
  assert.equal(sessionUsage([a,b]).lastCached,undefined)
  assert.equal(sessionUsage([a,b]).partialCache,true)
  assert.deepEqual(cacheRead(0,10),{cached:0})
  for(const n of [undefined,null,11,-1,2.5,'8'])assert.deepEqual(cacheRead(n,10),{})
})

test('favorito permanece no topo mesmo se o catálogo mudar, sem duplicar nem trocar de empresa',()=>{
  const favorite=catalogModel('groq','example-model')
  const fresh=catalogModel('groq','example-model',96000)
  const other=catalogModel('groq','another-model')
  const different=catalogModel('openai','another-model')
  assert.deepEqual(catalogWithFavorite([other],favorite,'groq'),[favorite,other])
  assert.deepEqual(catalogWithFavorite([other,fresh],favorite,'groq'),[fresh,other])
  assert.deepEqual(catalogWithFavorite([other,different],favorite,'openai'),[different])
})

test('dicas respeitam as margens e mudam de lado junto às bordas',()=>{
  assert.deepEqual(placeHint({left:0,width:32,top:0,bottom:32},140,32,360,720),
    {above:false,left:8,top:41,arrow:12})
  assert.deepEqual(placeHint({left:328,width:32,top:688,bottom:720},140,32,360,720),
    {above:true,left:212,top:647,arrow:128})
})

test('Enter no celular sempre quebra linha, mesmo com o atalho do PC sincronizado',()=>{
  const key={key:'Enter',ctrlKey:false,metaKey:false,shiftKey:false,isComposing:false,repeat:false}
  for(const touch of [touchComposer('Android',false),touchComposer('iPhone',false),touchComposer('Linux',true)]){
    assert.equal(touch,true)
    assert.equal(sendOnEnter(key,touch,true),false)
    assert.equal(sendOnEnter({...key,ctrlKey:true},touch,true),false)
  }
  const pc=touchComposer('Windows NT',false)
  assert.equal(pc,false)
  assert.equal(sendOnEnter(key,pc,true),true)
  assert.equal(sendOnEnter(key,pc,false),false)
  assert.equal(sendOnEnter({...key,ctrlKey:true},pc,false),true)
  for(const patch of [{shiftKey:true},{isComposing:true},{repeat:true},{key:'a'}])
    assert.equal(sendOnEnter({...key,...patch},pc,true),false)
})
