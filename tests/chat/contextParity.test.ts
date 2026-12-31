import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getModel, withModel } from '../../shared/models.ts'
import type { Message, Settings } from '../../shared/types.ts'
import { newAnswer, type Turn } from '../../src/chat/chat.ts'
import { inputBasis, maxBytes, prepare, previewContext } from '../../src/chat/context.ts'

const settings = withModel(getModel('gpt-5.6-sol'))
const draft: Message = { role: 'user', text: 'Continuar' }
function turn(text: string, length = 70): Turn {
  return {
    prompt: { role: 'user', text },
    answer: { ...newAnswer(settings.model), text: 'a'.repeat(length), summary: 'privado' },
  }
}

function check(turns: Turn[], config: Settings, prompt: Message, ceiling?: number) {
  const preview = previewContext(turns, config, prompt, ceiling)
  const plan = prepare(turns, config, prompt, ceiling)
  assert.deepEqual(preview, { ...plan, messages: [] })
  assert.equal(plan.tokens, plan.systemTokens + plan.draftTokens + plan.historyTokens + plan.extraTokens)
  return plan
}

test('Reserva automática respeita provedor, zero explícito e teto de entrada independente', () => {
  const anthropic = withModel(getModel('claude-sonnet-5-6'))
  const automatic = check([], anthropic, draft)
  assert.equal(automatic.reserved, 16_384)
  assert.equal(check([], settings, draft).reserved, 0)
  assert.equal(check([], { ...anthropic, maxTokens: 0 }, draft).reserved, 0)
  const exact = check([], { ...anthropic, maxTokens: 2048 }, draft, automatic.tokens)
  assert.equal(exact.reserved, 2048)
  assert.equal(exact.budget, automatic.tokens)
  assert.equal(exact.inputRoom, 0)
  assert.equal(exact.tooLarge, false)
  assert.equal(check([], anthropic, draft, exact.tokens - 1).tooLarge, true)
})

test('Reuso da seleção respeita o rascunho, orçamento, fixados e alternância com rolagem',()=>{
  const turns=Array.from({length:1200},(_,i)=>turn('Registro '+i+(i===17?' termoalfa':'')))
  const compact={...settings,compact:true}
  const rolling={...settings,rolling:true,compact:false}
  function verify(config:Settings,text:string,ceiling=1300){
    const prompt={...draft,text}
    const result=check(turns,config,prompt,ceiling)
    const fresh=turns.map(t=>({...t}))
    assert.deepEqual(result,prepare(fresh,config,prompt,ceiling))
    return result.messages.map(m=>m.text)
  }
  verify(compact,'termoalfa 1')
  assert.ok(verify(compact,'termoalfa 2').includes('Registro 17 termoalfa'))
  turns[111].pinned=true
  assert.ok(verify(compact,'termoalfa 3').includes('Registro 111'))
  turns[111].pinned=false
  verify(rolling,'termoalfa 4')
  assert.ok(!verify(compact,'termoalfa 5').includes('Registro 111'))
  verify(compact,'termoalfa 6',900)
  verify(compact,'termobeta 7',900)
  verify(compact,'termobeta 8'+' '.repeat(2400),900)
})

test('Prévia sem reuso adia fontes, preservando a relevância quando a compactação é ativada', () => {
  const turns = Array.from({ length: 12 }, (_, i) => turn(String(i), 3500))
  let reads = 0
  turns[2].answer.sources.push({
    type: 'source', url: 'https://example.org',
    get title() { reads++; return 'Licitação pública' },
  })
  const prompt = { ...draft, text: 'licitacao' }
  const rolling = check(turns, { ...settings, rolling: true, recallWeb: false }, prompt, 9400)
  assert.equal(rolling.webNotes, 0)
  assert.equal(reads, 0)
  const compact = check(turns, { ...settings, compact: true }, prompt, 9400)
  assert.equal(compact.messages[2].text, '2')
  assert.match(compact.messages[3].text, /Licitação pública/)
  assert.equal(compact.webNotes, 1)
  assert.equal(check(turns, { ...settings, compact: true, recallWeb: false }, prompt, 9400).webNotes, 0)
})

test('Fixar e desafixar recalcula a janela mesmo se o chamador reaproveitar o histórico',()=>{
  const config={...settings,rolling:true}
  const turns=Array.from({length:5},(_,i)=>turn(String(i),1000))
  const selected=()=>check(turns,config,draft,680).messages.filter(m=>m.role==='user').map(m=>m.text)
  assert.deepEqual(selected(),['3','4'])
  turns[0].pinned=true
  assert.deepEqual(selected(),['0','4'])
  turns[0].pinned=false
  assert.deepEqual(selected(),['3','4'])
})

test('Rolagem para no primeiro par que não cabe e conta uma só vez os fixados dentro da cauda', () => {
  const config = { ...settings, rolling: true, system: '  literal\n', vcs: { id: 'v', name: 'V', locked: true } }
  const turns = [turn('0'), turn('1', 1), turn('2', 3500), turn('3'), turn('4'), turn('5')]
  turns[0].pinned = turns[4].pinned = true
  turns[0].prompt.files = [{ name: 'ação.txt', mime: 'text/plain', data: '東京' }]
  turns[4].answer.files = [{ name: 'fig.png', mime: 'image/png', data: 'YQ==' }]
  const original = structuredClone(turns)
  const kept = [turns[0], ...turns.slice(3)]
  const limit = prepare(kept, config, draft).tokens
  const exact = check(turns, config, draft, limit)
  assert.equal(exact.inputRoom, 0)
  assert.equal(exact.omitted, 2)
  assert.equal(exact.tooLarge, false)
  assert.equal(exact.prompt, draft)
  assert.equal(exact.system, config.system)
  assert.deepEqual(exact.messages, kept.flatMap(({ prompt, answer }) => [
    { role: 'user', text: prompt.text, files: prompt.files },
    { role: 'assistant', text: answer.text, files: answer.files },
  ]))
  assert.equal(exact.messages[0].files, turns[0].prompt.files)
  assert.equal(exact.messages[5].files, turns[4].answer.files)
  for (const plan of [check(turns, config, draft, limit - 1), check(turns, { ...config, vcs: undefined }, draft, limit)]) {
    assert.deepEqual(plan.messages.filter(m => m.role === 'user').map(m => m.text), ['0', '4', '5'])
  }
  assert.deepEqual(turns, original)
})

test('Compactação desempata por recência e só usa pesquisas do provedor selecionado', () => {
  const turns = Array.from({ length: 12 }, (_, i) => turn(i >= 1 && i <= 4 ? 'farol ' + i : String(i), 3500))
  turns[2].answer.queries.push('pedreira')
  turns[3].answer.queries.push('pedreira estrangeira')
  turns[3].answer.model = getModel('gemini-helium').id
  const prompt: Message = { ...draft, text: 'farol pedreira', files: [{ name: 'x.txt', mime: 'text/plain', data: '📎' }] }
  const config = { ...settings, compact: true }
  const original = structuredClone({ turns, prompt, config })
  // Cabem o início, os seis mais recentes e um único par por relevância.
  const plan = check(turns, config, prompt, 9400)
  assert.deepEqual(plan.messages.filter(m => m.role === 'user').map(m => m.text),
    ['0', 'farol 2', '6', '7', '8', '9', '10', '11'])
  assert.equal(plan.webNotes, 1)
  assert.match(plan.messages[3].text, /Busca: pedreira/)
  assert.equal(plan.prompt.files, prompt.files)
  assert.match(plan.prompt.text, /"pergunta":"farol 4".*"pergunta":"farol 3".*"pergunta":"farol 1"/s)
  assert.doesNotMatch(JSON.stringify(plan), /estrangeira|privado/)
  const off = check(turns, { ...config, recallWeb: false }, prompt, 9400)
  assert.equal(off.messages[2].text, 'farol 4')
  assert.equal(off.webNotes, 0)
  assert.deepEqual(check(turns, config, prompt, 9400), plan)
  assert.deepEqual({ turns, prompt, config }, original)
})

test('Compactação com filtros reutiliza termos sem confundir colisões, pesquisas e alterações de rascunho',()=>{
  const turns=Array.from({length:150},(_,i)=>turn(String(i),3500))
  turns[3].prompt.text='Ação identificação cadastro'
  turns[5].prompt.text='ação cadastro'
  turns[5].answer.queries=['pedreira engenharia']
  turns[6].prompt.text='reação cadastro 中文项目 abc𐐨final'
  turns[7].prompt.text='ação cadastro prefidentificação'
  const prompt={...draft,text:'ação cadastro identificação pedreira engenharia paralelepípedo esteira caminho final'}
  const config={...settings,compact:true}
  const best=(text:string,recallWeb=true)=>check(turns,{...config,recallWeb},{...prompt,text},9400).messages[2].text
  assert.equal(best(prompt.text),turns[5].prompt.text)
  assert.equal(best(prompt.text,false),turns[7].prompt.text)
  assert.equal(best(prompt.text.replace('identificação','中文项目'),false),turns[6].prompt.text)
  assert.equal(best(prompt.text.replace('identificação','abc𐐨final'),false),turns[6].prompt.text)
  assert.equal(best(prompt.text),turns[5].prompt.text)
})

test('Índice de turnos preserva trechos curtos, pesquisas reativadas e edições do histórico',()=>{
  const turns=Array.from({length:160},(_,i)=>turn(String(i),3500))
  turns[4].answer.queries=['pedreira']
  turns[5].answer.model='gemini-helium'
  turns[5].answer.queries=['pedreira']
  turns[6]=turn('orquídea',10)
  const config={...settings,compact:true}
  check(turns,{...config,recallWeb:false},{...draft,text:'ação cadastro caminho tijolo banco planta quatro cinco'},9400)
  for(const [text,recallWeb] of [['pedreira',false],['pedreira',true],['orquídea pedreira',true],
    ['orquídea',true],['pedreira',false]] as const){
    const plan=check(turns,{...config,recallWeb},{...draft,text},9400)
    const exact=prepare(structuredClone(turns),{...config,recallWeb},{...draft,text},9400)
    assert.deepEqual(plan,exact)
    if(text==='pedreira' && recallWeb)assert.equal(plan.messages[2].text,'4')
  }
  const edited=turns.with(4,turn('nova versão',3500))
  const after=check(edited,config,{...draft,text:'pedreira'},9400)
  assert(!after.messages.some(m=>m.text==='nova versão'))
})

test('Estender um termo pode trocar um acerto literal por pesquisa e apagar restaura os outros pares',()=>{
  const turns=Array.from({length:12},(_,i)=>turn(String(i),3500))
  turns[2].prompt.text='linha'
  turns[2].answer.queries=['linhagem']
  turns[3].prompt.text='alinhado'
  turns[4].answer.queries=['linhagem']
  turns[4].answer.model='gemini-helium'
  const config={...settings,compact:true}
  const best=(text:string,recallWeb=true)=>check(turns,{...config,recallWeb},{...draft,text},9400).messages[2].text
  assert.equal(best('linha'),'alinhado')
  assert.equal(best('linhagem',false),'5')
  assert.equal(best('linhagem'),'linha')
  assert.equal(best('linhagens'),'5')
  assert.equal(best('linha'),'alinhado')
})

test('Trechos densos recusados reaproveitam o peso JSON e voltam a caber com outra reserva',()=>{
  const turns=Array.from({length:150},(_,i)=>turn('pergunta '+i))
  for(const t of turns)t.answer.text='東京"\\\n\ud800'.repeat(250)
  const plain=structuredClone(turns)
  const config={...settings,compact:true}
  const prompt={...draft,text:'?'}
  let reads=0
  const text=turns[1].answer.text
  Object.defineProperty(turns[1].answer,'text',{get(){reads++;return text}})
  const small=previewContext(turns,config,prompt,2500)
  assert.doesNotMatch(small.prompt.text,/Trechos parciais/)
  assert.ok(reads>0)
  reads=0
  assert.deepEqual(previewContext(turns,config,prompt,2500),small)
  assert.equal(reads,0)
  const large=check(turns,config,prompt,31000)
  assert.match(large.prompt.text,/Trechos parciais/)
  assert.deepEqual(large,prepare(plain,config,prompt,31000))
})

test('Links já usados ou grandes demais dispensam o título sem excluir uma fonte menor',()=>{
  let reads=0
  const first=turn('antigo'),last=turn('recente')
  const url='https://example.org/repetido'
  first.answer.sources=[
    {type:'source',url,get title(){reads++;return 'mesmo link'}},
    {type:'source',url:url+'x'.repeat(500),get title(){reads++;return 'longo'}},
    {type:'source',url:'https://example.org/curto',title:'curto'},
  ]
  last.answer.sources=[{type:'source',url,title:'mais recente'}]
  const turns=[first,last]
  const base=prepare(turns,{...settings,recallWeb:false},draft).tokens
  const small=check(turns,settings,draft,base+100)
  assert.match(small.messages[3].text,/mais recente/)
  assert.match(small.messages[1].text,/curto/)
  assert.doesNotMatch(small.messages[1].text,/mesmo link|longo/)
  assert.equal(reads,0)
  assert.match(check(turns,settings,draft).messages[1].text,/longo/)
})

test('Sem espaço para um par vazio, compactação dispensa a busca e preserva os fixados',()=>{
  let reads=0
  const turns=[turn('fixado'),turn('opcional')]
  turns[0].pinned=true
  turns[1].answer.sources=[{type:'source',url:'https://example.org',get title(){reads++;return 'continuar'}}]
  const plan=check(turns,{...settings,compact:true},draft,4)
  assert.equal(plan.tooLarge,true)
  assert.equal(plan.omitted,1)
  assert.equal(plan.messages[0].text,'fixado')
  assert.equal(reads,0)
})

test('Calibração acima do custo local impede reinserir o último par opcional e sinaliza excesso se obrigatório', () => {
  const first = turn('primeiro')
  const last = turn('último')
  last.answer.usage = { type: 'usage', input: 800, output: 30, reasoning: 10 }
  last.answer.inputBasis = inputBasis(prepare([first], settings, last.prompt), settings, last.prompt, last.answer)
  const turns = [first, last]
  const full = check(turns, settings, draft)
  assert.equal(full.tokens, 800 + 20 + 4 + full.draftTokens)
  const limit = full.tokens - 1
  assert.ok(full.rawInput < limit)
  for (const mode of [{ compact: true }, { rolling: true }]) {
    const config = { ...settings, ...mode }
    const reduced = check(turns, config, draft, limit)
    assert.equal(reduced.omitted, 1)
    assert.equal(reduced.messages[0].text, 'último')
    assert.equal(reduced.calibrated, false)
    assert.equal(reduced.tooLarge, false)
    const pinned = check(turns.map(t => ({ ...t, pinned: true })), config, draft, limit)
    assert.equal(pinned.calibrated, true)
    assert.equal(pinned.tooLarge, true)
    assert.equal(pinned.inputRoom, 0)
    assert.equal(pinned.tokens, full.tokens)
    assert.deepEqual(pinned.messages, full.messages)
  }
})

test('Um byte além do limite exige escolha ou bloqueia o envio quando o anexo está fixado', () => {
  const item = turn('a', 1)
  const prompt: Message = { role: 'user', text: 'b' }
  // A estimativa reserva dois bytes por letra ASCII, inclusive no nome do arquivo.
  const file = { name: 'x.png', mime: 'image/png' as const, data: 'A'.repeat(maxBytes - 16) }
  item.prompt.files = [file]
  const exact = check([item], settings, prompt)
  assert.equal(exact.remainingBytes, 0)
  assert.equal(exact.inputRoom, 0)
  assert.equal(exact.tooLarge, false)
  const larger = { ...prompt, text: '東' }
  const choice = check([item], settings, larger)
  assert.equal(choice.needsChoice, true)
  assert.deepEqual(choice.messages, [])
  const pinned = check([{ ...item, pinned: true }], { ...settings, rolling: true }, larger)
  assert.equal(pinned.remainingBytes, -1)
  assert.equal(pinned.tooLarge, true)
  assert.equal(pinned.omitted, 0)
  assert.equal(pinned.messages[0].files?.[0], file)
})
