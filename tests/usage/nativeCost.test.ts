import assert from 'node:assert/strict'
import {test} from 'node:test'
import {cost} from '../../native/modules.ts'
import {measured,timed,type Expense,type Usage} from '../../shared/media.ts'
import {newAnswer,type Turn} from '../../src/chat/chat.ts'
import {changeLanguage,locale} from '../../src/ui/i18n.ts'
import {conversationCost,conversationCostTypeScript,dollars,nativeConversationCost,type Overrides} from '../../src/usage/pricing.ts'

const usage:Usage={type:'usage',input:272000,cached:314,output:700,reasoning:17,webCalls:2}
const mini='gpt-5.4-mini',peak='@deepseek:deepseek-flash'
const fixed={input:.7,cached:.2,output:.3,web:0}
function turn(model=mini,item=usage):Turn {
  return {prompt:{role:'user',text:''},answer:{...newAnswer(model),usage:item}}
}
const history=(size:number)=>Array.from({length:size},()=>turn())
function check(turns:Turn[],custom:Overrides={},expenses:Expense[]=[]){
  const expected=conversationCostTypeScript(turns,custom,expenses)
  const result=nativeConversationCost(turns,custom,expenses)
  assert.ok(result)
  assert.deepEqual(result,expected)
  assert.deepEqual([...result.models.keys()],[...expected.models.keys()])
  assert.deepEqual(conversationCost(turns,custom,expenses),expected)
  return result
}

test('Custos evitam compilar em históricos curtos, atravessam blocos e devolvem resultados independentes',t=>{
  const instances=t.mock.method(WebAssembly,'Instance')
  for(const n of [0,1,31]){
    const turns=history(n)
    assert.deepEqual(conversationCost(turns),conversationCostTypeScript(turns))
  }
  assert.equal(instances.mock.callCount(),0)
  const saved=check(history(32))
  for(const n of [1023,1024,1025,2049])assert.equal(check(history(n)).total.priced,n)
  assert.deepEqual(saved,conversationCostTypeScript(history(32)))
  assert.equal(instances.mock.callCount(),1)
})

test('Edições atravessam blocos com uso anterior, tarifa longa, pico UTC e mudanças de preço',()=>{
  const family='@openai:gpt-5.4-2026-01-01',last=turn('replaced')
  last.edited=true
  last.generations=[
    {model:family,usage,partialUsage:true,unpricedTools:true,
      priorUsage:Array.from({length:2100},(_,i)=>({...usage,input:272000+i%2,cached:i*9}))},
    {model:peak,usage,finishedAt:Date.parse('2026-12-23T06:00:00Z')},
    {model:peak,usage,finishedAt:Date.parse('2026-12-26T06:00:00Z')},
  ]
  const turns=[...history(31),last]
  const a=check(turns)
  assert.equal(a.last.missing,1)
  assert.equal(a.last.priced,2103)
  assert.equal(a.models.has('replaced'),false)
  const custom:Overrides={'gpt-5.4':fixed,[peak]:fixed}
  assert.notEqual(check(turns,custom).last.total,a.last.total)
  custom[family]={...fixed,input:0}
  check(turns,custom)
  custom[family].input=-1
  check(turns,custom)
  last.generations=JSON.parse('[{"model":false}]')
  assert.equal(check(turns).models.has('replaced'),true)
})

test('Cobrança informada prevalece sobre mídia e tarifas. Despesas externas ficam fora do último turno',()=>{
  const image=measured('image',{input_tokens:12,output_tokens:40})!
  const invalid=timed(1)
  invalid.media!.seconds=-1
  const router='@paint:openrouter:model'
  const last=turn('gpt-image-2',image)
  last.answer.partialUsage=true
  last.answer.expenses=[
    {model:router,usage:{...image,costUsd:0,byok:true},finishedAt:0},
    {model:'@openrouter:other',usage:{...usage,costUsd:.031},finishedAt:0},
    {model:'gpt-transcribe',usage:timed(30,true),finishedAt:0},
    {model:'gpt-transcribe',usage:invalid,finishedAt:0},
    {model:'unknown',usage:timed(1),finishedAt:0},
  ]
  const voice=turn('gpt-live-1.1')
  voice.voiceSession='v'
  delete voice.answer.usage
  const expense={model:'gpt-live-1.1',usage:timed(120),finishedAt:0}
  const result=check([...history(30),voice,last],{[router]:fixed},[expense])
  assert.equal(result.last.reportedCount,2)
  assert.equal(result.last.reported,.031)
  assert.ok(result.last.byok && result.last.image>0 && result.total.audio>result.last.audio)
  assert.equal(result.last.missing,3)
  assert.ok(result.models.get('gpt-transcribe')?.unknownRate)
  assert.equal(result.models.get(expense.model)?.missing,0)
  check([],{},Array.from({length:32},()=>expense))
})

test('Dados inválidos não viram preços, tokens ou contagens válidas por coerção',()=>{
  const last=turn()
  last.answer.queries=['q']
  last.answer.priorUsage=JSON.parse('[null,{"input":"2","output":4},{"input":2,"output":false},{"input":1,"output":1,"cached":"1","webCalls":true}]')
  last.answer.expenses=JSON.parse('[null,{},{"model":7}]')
  const turns=[...history(31),last]
  const a=check(turns)
  assert.equal(a.total.missing,6)
  assert.ok(a.last.unpricedTools && a.last.unknownCache)
  last.answer.model='@openrouter:m'
  for(const key of ['input','output','cached','webCalls','costUsd']){
    for(const value of [-1,-0,.5,NaN,Infinity,Number.MAX_SAFE_INTEGER,Number.MAX_SAFE_INTEGER+1]){
      last.answer.usage={...usage,[key]:value}
      check(turns,{'@openrouter:m':fixed})
    }
  }
  delete last.answer.usage
  check(turns)
})

test('Excesso de modelos retorna ao TypeScript sem perder informações nem contaminar a chamada seguinte',()=>{
  const turns=Array.from({length:128},(_,i)=>turn('m'+i))
  assert.equal(check(turns).models.size,128)
  turns.push(turn())
  assert.equal(nativeConversationCost(turns),null)
  assert.deepEqual(conversationCost(turns),conversationCostTypeScript(turns))
  check(history(32))
})

test('Índices e indicadores de grupo inválidos são rejeitados antes de acessar a saída',()=>{
  const {memory,INPUT,run}=new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(cost,'base64'))).exports
  assert.ok(memory instanceof WebAssembly.Memory && INPUT instanceof WebAssembly.Global && typeof run==='function')
  const row=new Float64Array(memory.buffer,Number(INPUT.value),10)
  for(const slot of [-1,1,2.1,130,NaN,Infinity]){
    row[0]=slot
    assert.equal(run(1),0)
  }
  row[0]=2
  for(const flags of [-1,.1,6,7,256,NaN,Infinity]){
    row[1]=flags
    assert.equal(run(1),0)
  }
})

test('Bloqueio do Wasm mantém os custos em TypeScript sem repetir a compilação',async t=>{
  const blocked=t.mock.method(WebAssembly,'Module',function(){throw new WebAssembly.CompileError('bloqueado')})
  const path='../../src/usage/pricing.ts?blocked'
  const fallback:typeof import('../../src/usage/pricing.ts')=await import(path)
  for(const n of [32,1025]){
    const turns=history(n)
    assert.deepEqual(fallback.conversationCost(turns),conversationCostTypeScript(turns))
  }
  assert.equal(blocked.mock.callCount(),1)
})

test('Formatação em cache acompanha o idioma e a precisão do valor',()=>{
  const initial=locale(),store={setItem(){}}
  try {
    for(const lang of ['pt-BR','es','en','pt-BR'] as const){
      changeLanguage(lang,store)
      for(const n of [0,.000001,.009999,.01,1234.567891]){
        assert.equal(dollars(n),new Intl.NumberFormat(lang,{style:'currency',currency:'USD',currencyDisplay:'narrowSymbol',
          minimumFractionDigits:2,maximumFractionDigits:n<.01?6:4}).format(n))
      }
    }
  } finally {changeLanguage(initial,store)}
})
