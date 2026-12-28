import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getModel, withModel } from '../../shared/models.ts'
import { conversation, estimate, exportParts, newAnswer, visibleTurns, type Turn } from '../../src/chat/chat.ts'
import { inputByModel, messageBytes, prepare, previewContext } from '../../src/chat/context.ts'

const config = withModel(getModel('gpt-5.6-sol'))
test('O seletor estima a faixa de preço com a janela do candidato, inclusive ao recuperar histórico',()=>{
  const small=getModel('llama-3.1-8b-instant')
  const large=getModel('gpt-5.6-sol')
  const settings={...withModel(small),rolling:true}
  const turns=Array.from({length:10},()=>({
    prompt:{role:'user' as const,text:'abc'.repeat(35000)},answer:{...newAnswer(small.id),text:'ok'}
  }))
  const prompt={role:'user' as const,text:'oi'}
  const input=inputByModel({turns,prompt,rejected:{model:small.id,ceiling:70000}},settings)
  assert.ok(input(small)<70000)
  assert.ok(input(large)>272000)
  assert.equal(input(large),prepare(turns,withModel(large,settings),prompt).tokens)
  assert.ok(inputByModel({turns,prompt},{...settings,compact:true,rolling:false})(large)<32001)
})
test('A previsão preserva o texto latino e considera a densidade de outros alfabetos e emojis',()=>{
  assert.equal(estimate('á'.repeat(35)),10)
  assert.equal(estimate('a'.repeat(350)),100)
  for (const text of ['東京'.repeat(40),'🦋'.repeat(40)]) {
    const request={role:'user' as const,text}
    assert.ok(estimate(text)>=80)
    assert.equal(estimate('',[{name:'dados.txt',data:text,mime:'text/plain'}]),estimate(text))
    assert.equal(prepare([],config,request,60).tooLarge,true)
  }
})

test('O custo da pergunta inclui a estrutura e o nome de arquivo enviado com o texto',()=>{
  const request={role:'user' as const,text:'teste'}
  assert.equal(prepare([],config,{...request,text:''}).tokens,0)
  assert.equal(prepare([],config,request).tokens,estimate(request.text)+4)
  const data='ola'
  const file={mime:'text/plain' as const,name:'x'.repeat(330)+'.txt',data}
  const attached={...request,files:[file]}
  const current=prepare([],config,attached,60)
  assert.equal(current.tooLarge,true)
  assert.equal(previewContext([],config,attached,60).tokens,current.tokens)
  const [turn]=sample(1)
  turn.prompt=attached
  turn.answer.text='ok'
  assert.equal(prepare([turn],config,request,60).needsChoice,true)
})

test('O cálculo de bytes cobre escapes JSON, caracteres de três bytes e nomes de arquivo',()=>{
  for(const text of ['\u0001'.repeat(50),'東京'.repeat(80),'🦋'.repeat(80),'\udc00'.repeat(24)]) {
    const encoded=new TextEncoder().encode(JSON.stringify(text)).length-2
    assert.ok(messageBytes({role:'user',text})>=encoded)
    assert.ok(messageBytes({role:'user',text:'',files:[{mime:'text/plain',name:text,data:text}]})>=encoded*2)
  }
})

test('Uma referência citada depois das primeiras 40 fontes entra antes de links auxiliares',()=>{
  const turns=sample(1)
  for(let i=0;i<45;i++)turns[0].answer.sources.push({type:'source',url:'https://example.org/'+i,title:'Sem citação'})
  turns[0].answer.sources.push({type:'source',url:'https://example.org/pesquisa',title:'Fonte citada',cited:true})
  const plan=prepare(turns,config,prompt)
  assert.match(plan.messages[1].text,/Fonte citada/)
  assert.equal(plan.webNotes,1)
  assert.equal(previewContext(turns,config,prompt).tokens,plan.tokens)
})

test('A compactação mantém trechos em CJK dentro da margem sem perder todos por exceder o orçamento',()=>{
  const turns=Array.from({length:40},()=>({
    prompt:{role:'user' as const,text:'東京'.repeat(120)},
    answer:{...newAnswer(config.model),text:'新'.repeat(3400)},
  }))
  const plan=prepare(turns,{...config,compact:true},{role:'user',text:'東京'})
  assert.match(plan.prompt.text,/Trechos parciais/)
  assert.ok(plan.tokens<=plan.budget)
})

test('A previsão invalida medidas antigas de sistema e arquivo ao editar o rascunho',()=>{
  const s={...config,system:'curto'}
  const file={mime:'text/plain' as const,name:'a.txt',data:'Curto'}
  const request={...prompt,files:[file]}
  const a=previewContext([],s,request)
  s.system='東京'.repeat(200)
  const b=previewContext([],s,request)
  file.data='東京'.repeat(200)
  const c=previewContext([],s,request)
  assert.ok(a.tokens < b.tokens && b.tokens < c.tokens)
  assert.ok(a.remainingBytes > b.remainingBytes && b.remainingBytes > c.remainingBytes)
})

test('Pesquisa de texto denso não elimina os links menores que cabem na margem',()=>{
  const turns=sample(1)
  turns[0].answer.queries.push('資料'.repeat(70),'x')
  turns[0].answer.sources.push({type:'source',url:'https://ex.org/a',title:'Site'})
  const ceiling=prepare(turns,{...config,recallWeb:false},prompt).tokens+50
  const plan=prepare(turns,config,prompt,ceiling)
  assert.match(plan.messages[1].text,/https:\/\/ex.org\/a/)
  assert.ok(plan.tokens<=ceiling)
})
test('A margem de entrada desconta histórico, teto, compactação e saída reservada sem números negativos',()=>{
  const s=withModel(getModel('llama-3.1-8b-instant'))
  const preview=previewContext(sample(1),{...s,compact:true},prompt)
  assert.equal(preview.inputRoom,32000-preview.tokens)
  const exact=prepare([],s,prompt,50)
  assert.equal(exact.inputRoom,50-exact.tokens)
  const small=prepare([],{...s,maxTokens:getModel(s.model).context-100},prompt)
  assert.equal(small.inputRoom,100-small.tokens)
  const full=prepare([],{...s,maxTokens:getModel(s.model).context+1},prompt)
  assert.equal(full.budget,0)
  assert.equal(full.inputRoom,0)
  assert.equal(full.tooLarge,true)
})
const prompt = { role: 'user' as const, text: 'Onde definimos o banco SQLite?' }
function sample(n: number): Turn[] {
  return Array.from({ length: n }, (_, i) => ({
    prompt: { role: 'user', text: i === 2 ? 'SQLite' : String(i) },
    answer: { ...newAnswer(config.model), text: 'x'.repeat(10000) },
  }))
}

test('Trechos reaproveitados respeitam o teto, a nova pergunta, os fixados e o histórico editado',()=>{
  const settings={...config,compact:true}
  const turns=sample(120)
  for(const [i,turn] of turns.entries())turn.prompt.text+=' 東京 linha '+i+' "\n'
  for(const [i,ceiling] of [31000,31000,7000,61000,31000].entries()){
    const draft={role:'user' as const,text:i<2?'linha':'SQLite '+i}
    turns[9].pinned=i===2
    const plan=previewContext(turns,settings,draft,ceiling)
    assert.deepEqual(plan,previewContext(structuredClone(turns),settings,draft,ceiling))
    assert.equal(prepare(turns,settings,draft,ceiling).prompt.text,plan.prompt.text)
    if(i===0)assert.match(plan.prompt.text,/Trechos parciais/)
  }
  const edited=turns.map(turn=>({...turn,prompt:{...turn.prompt,text:'Outra pergunta'}}))
  assert.doesNotMatch(prepare(edited,settings,prompt,31000).prompt.text,/東京 linha/)
})

test('Paginação não altera o contexto nem perde interações nas bordas', () => {
  const all = sample(25)
  const pages = [2, 1, 0].flatMap(p => visibleTurns(all, p))
  assert.deepEqual(pages, all)
  assert.equal(visibleTurns(all, 0).length, 12)
  assert.equal(prepare(all, config, prompt).messages.length, 50)
})

test('Seleção compacta mantém pares, início, referências, termos relevantes e ordem', () => {
  const turns = sample(240)
  turns[18].pinned = true
  const plan = prepare(turns, { ...config, compact: true }, prompt)
  const ids = plan.messages.filter(m => m.role === 'user').map(m => m.text)
  assert.equal(ids[0], '0')
  assert.ok(ids.includes('SQLite') && ids.includes('18'))
  assert.equal(ids.at(-1), '239')
  assert.ok(plan.omitted > 0 && plan.tokens < 32000)
  assert.equal(plan.system, '')
  assert.match(plan.prompt.text, /^\[Histórico parcial/)
  assert.equal(plan.messages.length, (turns.length - plan.omitted) * 2)
  assert.ok(plan.messages.every((m,i) => m.role === (i % 2 ? 'assistant' : 'user')))
  assert.equal(turns.length, 240)
})

test('Ao exceder a janela, avisa em vez de descartar itens obrigatórios', () => {
  const turns = sample(160).map(t => ({ ...t, pinned: true }))
  const plan = prepare(turns, withModel(getModel()), prompt)
  assert.equal(plan.tooLarge, true)
  assert.equal(plan.omitted, 0)
})

test('Reuso de logs é opcional, limitado e isolado por provedor', () => {
  const turns = sample(1)
  turns[0].answer.scripts.push({type:'code',code:'print(42)',output:'a'.repeat(9000)+'42'})
  const s = { ...config, code: true, reuseCode: true }
  const text = prepare(turns, s, prompt).messages[1].text
  assert.ok(text.endsWith('42') && text.includes('print(42)') && text.length < 14000)
  for (const settings of [config, {...s, code:false}, withModel(getModel('gemini-helium'), s)]) {
    assert.equal(prepare(turns, settings, prompt).messages[1].text, 'x'.repeat(10000))
  }
})

test('Pergunta antes de cortar e mantém rascunho, anexos e histórico intactos', () => {
  const turns = sample(45)
  const settings = withModel(getModel('openai/gpt-oss-20b'))
  const plan = prepare(turns, settings, prompt)
  assert.equal(plan.needsChoice, true)
  assert.equal(plan.omitted, 0)
  assert.equal(plan.prompt, prompt)
  assert.equal(prepare(turns.slice(0, 2), settings, prompt).needsChoice, false)
  assert.equal(prepare(turns.slice(0, 24), { ...settings, maxTokens: 65536 }, prompt).needsChoice, true)
  assert.equal(previewContext(turns, settings, prompt).tokens, plan.tokens)
})

test('Rolagem infinita só transmite a cauda e os fixados, sem recuperar fontes esquecidas', () => {
  const turns = sample(75)
  turns[6].pinned = true
  turns[0].answer.queries.push('antiga')
  const s = { ...withModel(getModel('openai/gpt-oss-20b')), rolling: true }
  const plan = prepare(turns, s, prompt)
  assert.ok(plan.omitted > 0 && !plan.needsChoice && plan.tokens <= plan.budget)
  const kept = plan.messages.filter(m => m.role === 'user').map(m => m.text)
  assert.equal(kept[0], '6')
  assert.deepEqual(kept.slice(1), turns.slice(1-kept.length).map(t => t.prompt.text))
  assert.equal(plan.system, '')
  assert.equal(plan.prompt.text, '[Histórico parcial · turnos fora do contexto integral: '+plan.omitted+']\n\n'+prompt.text)
  assert.ok(!JSON.stringify(plan.messages).includes('antiga'))
  assert.equal(turns.length, 75)
  assert.equal(withModel(getModel(), s).rolling, true)
})

test('Compactação adiciona trechos locais sem resumos privados nem alteração da pergunta salva', () => {
  const turns = sample(75)
  for (const turn of turns) turn.answer.summary = 'não incluir'
  const settings = { ...config, compact: true }
  const plan = prepare(turns, settings, prompt)
  assert.match(plan.prompt.text, /Trechos parciais/)
  assert.ok(plan.prompt.text.endsWith(prompt.text))
  assert.ok(!plan.prompt.text.includes('não incluir'))
  assert.equal(prompt.text, 'Onde definimos o banco SQLite?')
  assert.ok(plan.tokens <= 32000)
  assert.equal(plan.tokens, previewContext(turns, settings, prompt).tokens)
})

test('Referências web recentes são limitadas, deduplicadas, opcionais e isoladas por provedor', () => {
  const turns = sample(10)
  for (const [i,t] of turns.entries()) {
    t.answer.queries.push('consulta ' + i)
    t.answer.sources.push({type:'source',url:'https://exemplo.org/doc',title:'Referência',cited:true},
      {type:'source',url:'javascript:alert(1)',title:'inválido'})
    t.answer.summary = 'privado'
  }
  const plan = prepare(turns,config,prompt)
  const text = plan.messages.map(m => m.text).join('')
  assert.ok(text.includes('consulta 9') && text.includes('Referência'))
  assert.equal(text.split('https://exemplo.org/doc').length, 2)
  assert.ok(!text.includes('javascript:') && !text.includes('privado'))
  assert.ok(plan.webNotes > 0)
  const off = prepare(turns,{...config,recallWeb:false},prompt)
  assert.ok(plan.tokens > off.tokens && plan.tokens - off.tokens < 1400)
  assert.equal(off.webNotes,0)
  assert.equal(prepare(turns,withModel(getModel('gemini-helium')),prompt).webNotes,0)
  assert.equal(turns.at(-1)?.answer.text,'x'.repeat(10000))
})

test('Exportação padrão inclui só mensagens e cada campo extra pode ser exportado isoladamente', () => {
  const chat = conversation({...config,system:'instrução única'})
  const [turn] = sample(1)
  chat.turns.push(turn)
  turn.prompt.text = 'pergunta única'
  turn.prompt.files = [{ name: 'anexo.txt', mime: 'text/plain', data: 'não vazar' }]
  Object.assign(turn.answer, { text:'resposta única', summary:'pensamento único', queries:['busca única'],
    sources:[{url:'https://exemplo.org',title:'fonte única'}], scripts:[{code:'script único',output:'resultado único'}] })
  assert.equal(exportParts(chat).join(''), 'Você: pergunta única\n\nAssistente: resposta única')
  const fields = { prompts:'pergunta única',replies:'resposta única',queries:'busca única',thinking:'pensamento único',
    sources:'fonte única',scripts:'script único',outputs:'resultado único',system:'instrução única',attachments:'anexo.txt' }
  for (const [name,phrase] of Object.entries(fields)) {
    for (const md of [false,true]) {
      const text = exportParts(chat,{[name]:true},md).join('')
      assert.deepEqual(Object.values(fields).filter(x => text.includes(x)), [phrase])
      assert.ok(!text.includes('não vazar'))
    }
  }
  assert.deepEqual(exportParts(chat,{}),[])
})

test('Após recusa do provedor, a meta menor força nova seleção mesmo abaixo da estimativa local', () => {
  const turns = sample(8)
  const plan = prepare(turns, config, prompt, 12000)
  assert.equal(plan.needsChoice,true)
  assert.deepEqual(plan.messages,[])
  for (const mode of [{compact:true}, {rolling:true}]) {
    const reduced = prepare(turns,{...config,...mode},prompt,12000)
    assert.ok(reduced.omitted > 0 && reduced.tokens <= 12000)
  }
})

test('Um par recente que cabe com o aviso de histórico tem prioridade sobre trechos opcionais', () => {
  const turns = sample(40)
  for (const mode of [{compact:true}, {rolling:true}]) {
    const plan = prepare(turns, {...config,...mode}, prompt, 2930)
    assert.equal(plan.omitted,39)
    assert.equal(plan.messages[0].text,'39')
    assert.equal(plan.messages[1].text,turns[39].answer.text)
    assert.equal(plan.system,'')
    assert.match(plan.prompt.text,/^\[Histórico parcial/)
    assert.ok(plan.tokens <= plan.budget && !plan.tooLarge)
  }
})

test('Aviso opcional não bloqueia instruções e pergunta quando só elas cabem', () => {
  const settings = {...config,rolling:true,system:'Responda em português.'}
  const limit = prepare([],settings,prompt).tokens
  const plan = prepare(sample(1),settings,prompt,limit)
  assert.equal(plan.omitted,1)
  assert.equal(plan.tooLarge,false)
  assert.equal(plan.system,settings.system)
  assert.equal(plan.prompt,prompt)
  assert.equal(prepare([],settings,prompt,limit-1).tooLarge,true)
})

test('Compactação encontra anexo antigo por nome e acentos mesmo sem reutilizar a web', () => {
  const turns = sample(40)
  turns[3].prompt.files = [{name:'Orçamento.csv',mime:'text/plain',data:'total,42'}]
  const request = {...prompt,text:'Confirme o orcamento.csv.'}
  const plan = prepare(turns, {...config,compact:true,recallWeb:false}, request)
  assert.ok(plan.messages.some(message => message.files?.[0].data === 'total,42'))
})

test('Registros de um modelo desconhecido não são atribuídos ao provedor padrão', () => {
  const turns = sample(1)
  const answer = turns[0].answer
  answer.model = 'modelo-removido'
  answer.queries.push('consulta antiga')
  answer.scripts.push({type:'code',code:'print(42)'})
  const plan = prepare(turns, {...config,code:true,reuseCode:true}, prompt)
  assert.equal(plan.webNotes,0)
  assert.equal(plan.messages[1].text,answer.text)
})

test('Pouco espaço para pesquisa preserva a consulta curta e deixa de fora o link grande', () => {
  const turns = sample(1)
  turns[0].answer.queries.push('orçamento')
  turns[0].answer.sources.push({type:'source',title:'Arquivo',url:'https://example.org/'+'a'.repeat(500)})
  const ceiling = prepare(turns,{...config,recallWeb:false},prompt).tokens + 50
  const plan = prepare(turns,config,prompt,ceiling)
  assert.equal(plan.webNotes,1)
  assert.match(plan.messages[1].text,/orçamento/)
  assert.ok(!plan.messages[1].text.includes('example.org'))
  assert.ok(plan.tokens <= ceiling)
  assert.equal(previewContext(turns,config,prompt,ceiling).tokens,plan.tokens)
})

test('O limite do pedido inclui máscaras de edição do histórico e do anexo atual', () => {
  const turns = sample(1)
  const data = 'A'.repeat(12 * 1024 * 1024)
  const file = {name:'foto.png',mime:'image/png' as const,data}
  turns[0].prompt.files = [{...file,mask:data}]
  const request = {...prompt,files:[file]}
  assert.equal(prepare(turns,config,request).needsChoice,true)
  const plan = prepare(turns,{...config,rolling:true},request)
  assert.equal(plan.omitted,1)
  assert.equal(plan.tooLarge,false)
  assert.equal(plan.prompt.files,request.files)
  assert.equal(plan.prompt.text,'[Histórico parcial · turnos fora do contexto integral: 1]\n\n'+request.text)
  const image = withModel(getModel('@paint:openai:gpt-image-2.5-sunburst'))
  const large = 'A'.repeat(14 * 1024 * 1024)
  assert.equal(prepare([],image,{...prompt,files:[{...file,data:large,mask:large}]}).tooLarge,true)
})
