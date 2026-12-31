import {test} from 'node:test'
import assert from 'node:assert/strict'
import {getModel,withModel} from '../../shared/models.ts'
import {newAnswer,textMeter,visibleOutput,type Turn} from '../../src/chat/chat.ts'
import {inputBasis,prepare,previewContext} from '../../src/chat/context.ts'
import {textSizeTypeScript} from '../../src/chat/textSize.ts'

const settings={...withModel(getModel('gpt-5.4-mini')),system:'Faça A',web:false,code:false,image:false}
const prompt={role:'user' as const,text:'Pergunta'}
const usage={type:'usage' as const,input:800,output:110,cached:700,reasoning:90}
const next={role:'user' as const,text:'Testar'}
function measured():Turn {
  const answer={...newAnswer(settings.model),usage,text:'a'.repeat(70)}
  const plan=prepare([],settings,prompt)
  return {prompt,answer:{...answer,inputBasis:inputBasis(plan,settings,prompt,answer)}}
}

test('Contexto usa só o prefixo reaproveitado e inclui cache uma vez',()=>{
  const turns=[measured()]
  const view=previewContext(turns,settings,next)
  assert.ok(view.calibrated)
  assert.equal(view.tokens,800+20+4+6)
  assert.equal(view.tokens,view.historyTokens+view.systemTokens+view.draftTokens+view.extraTokens)
  assert.equal(prepare(turns,settings,next).tokens,view.tokens)
  const more={...measured().answer,usage:{...usage,input:830}}
  const basis=inputBasis(prepare(turns,settings,next),settings,next,more)
  assert.equal(prepare([...turns,{prompt:next,answer:{...more,inputBasis:basis}}],settings,next).tokens,830+20+4+6)
})

test('Prévia calibrada reutiliza a medição da resposta imutável, inclusive ao mudar o rascunho',()=>{
  const original=measured()
  const body='Ação, 漢字 e 🧭. '.repeat(16000)
  let reads=0
  const turn={...original,answer:{...original.answer,get text(){reads++;return body}}}
  const history=[turn]
  const first=previewContext(history,settings,next)
  assert.equal(first.calibrated,true)
  assert.equal(first.tokens,830)
  assert.equal(reads,1)
  for(let i=1;i<=40;i++){
    const view=previewContext(history,settings,{...next,text:'a'.repeat(i)})
    assert.equal(view.tokens,824+4+Math.ceil(i/3.5))
  }
  assert.equal(reads,1)
  const edited={...turn,edited:true,answer:{...original.answer,text:'Nova resposta'}}
  const fresh=previewContext([edited],settings,next)
  assert.equal(fresh.calibrated,false)
  assert.ok(fresh.tokens<first.tokens)
})

test('Calibração respeita margem, rolagem, mudanças de sistema e rodadas de ferramentas',()=>{
  const turn=measured()
  assert.ok(prepare([turn],settings,next,700).needsChoice)
  const rolled=prepare([turn],{...settings,rolling:true},next,700)
  assert.equal(rolled.omitted,1)
  assert.equal(rolled.calibrated,false)
  assert.equal(rolled.tokens,rolled.historyTokens+rolled.systemTokens+rolled.draftTokens+rolled.extraTokens)
  for(const config of [{system:'Faça B'},{web:true},{model:'gpt-5.6-sol'}]){
    assert.equal(prepare([turn],{...settings,...config},next).calibrated,false)
  }
  for(const change of [{priorUsage:[usage]},{partialUsage:true},{queries:['Busca']}]){
    const answer={...turn.answer,...change}
    assert.equal(visibleOutput(answer),undefined)
    assert.equal(prepare([{...turn,answer}],settings,next).calibrated,false)
  }
})

test('Taxa de entrega exclui espera inicial, primeiro lote, raciocínio e espera após o texto',()=>{
  const meter=textMeter()
  meter.add('a'.repeat(35),5000)
  meter.add('b'.repeat(35),5500)
  assert.equal(meter.average(5500),20)
  assert.equal(meter.average(6000),10)
  const answer=measured().answer
  const result=meter.finish({...answer,usage:{...usage,output:130},elapsed:12000})
  assert.equal(result.firstTextMs,5000)
  assert.deepEqual(result.delivery,{average:40,duration:500,measured:true})
  assert.equal(result.speed?.peak,40)
  assert.equal(meter.finish({...answer,usage:{...usage,reasoning:undefined}}).delivery?.measured,false)
  assert.equal(meter.finish({...answer,usage:{...usage,reasoning:500}}).delivery?.average,20)
})

test('Leituras em rajada ou sem intervalo suficiente não fabricam uma velocidade',()=>{
  const meter=textMeter()
  meter.add('primeiro',100)
  meter.add('segundo',100)
  assert.equal(meter.average(500),undefined)
  meter.add('terceiro',240)
  assert.equal(meter.finish().speed,undefined)
  meter.add('último',640)
  assert.ok(meter.finish().delivery)
})

test('Medidor tolera relógio regressivo, pausas e callbacks tardios após encerrar',()=>{
  const meter=textMeter()
  meter.add('a'.repeat(35),400)
  meter.add('b'.repeat(70),1400)
  meter.add('fora de ordem',1350)
  meter.add('só tempo real',Infinity)
  meter.add('c'.repeat(105),3400)
  assert.equal(meter.tokens(),60)
  assert.deepEqual(meter.finish().speed,{median:15,peak:30})
  const read=meter.average
  assert.equal(read(5400),10)
  meter.dispose()
  meter.dispose()
  assert.equal(read(6400),undefined)
})

test('Rajadas longas preservam a primeira entrega e as leituras intermediárias',()=>{
  const meter=textMeter()
  for(let i=0;i<130;i++)meter.add('a'.repeat(35),i*100)
  assert.equal(meter.tokens(),1300)
  assert.equal(meter.average(12900),100)
  meter.add('atrasado',100)
  meter.add('a'.repeat(35),13000)
  assert.deepEqual(meter.finish().delivery,{average:100,duration:13000,measured:false})
  assert.deepEqual(meter.finish().speed,{median:100,peak:100})
  meter.dispose()
})

test('Os pesos do streaming seguem o estimador para todas as unidades UTF-16',()=>{
  const meter=textMeter()
  let chars=0
  try {
    for(let i=0;i<65536;i++){
      const unit=String.fromCharCode(i)
      meter.add(unit,i)
      chars+=textSizeTypeScript(unit).chars
      assert.equal(meter.tokens(),Math.ceil(chars/3.5))
    }
  } finally {meter.dispose()}
})

test('Após uma hora, a velocidade continua sendo por segundo e inclui pausas',()=>{
  const meter=textMeter()
  const chunk='a'.repeat(35)
  try {
    for(let i=0;i<=3601;i++)meter.add(chunk,i*1000)
    assert.deepEqual(meter.finish().speed,{median:10,peak:10})
    meter.add(chunk,3601500)
    meter.add(chunk,3602000)
    assert.deepEqual(meter.finish().speed,{median:10,peak:20})
    meter.add(chunk,8000000)
    assert.deepEqual(meter.finish().speed,{median:0,peak:20})
    assert.equal(meter.tokens(),36050)
  } finally {meter.dispose()}
})

test('A média ao vivo ignora instantes inválidos ou anteriores ao último trecho',()=>{
  const meter=textMeter()
  try {
    meter.add('a'.repeat(35),0)
    meter.add('b'.repeat(35),1000)
    for(const ms of [Number.NaN,Infinity,700])assert.equal(meter.average(ms),undefined)
    assert.equal(meter.average(1000),10)
  } finally {meter.dispose()}
})
