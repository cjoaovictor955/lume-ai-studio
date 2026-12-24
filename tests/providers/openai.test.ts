import { strict as assert } from 'node:assert'
import { test, type TestContext } from 'node:test'
import type { ChatEvent, ChatRequest } from '../../shared/types.ts'
import { openai } from '../../server/providers/openai.ts'
import { PublicError } from '../../server/transport.ts'
import { direct, session } from '../../src/models/direct.ts'
import { prepare, previewContext } from '../../src/chat/context.ts'
import { newAnswer } from '../../src/chat/chat.ts'

const settings: ChatRequest = {
  model: 'gpt-5.4-mini', provider: 'openai', system: '', effort: 'auto',
  code: false, web: false, image: false, messages: [{ role: 'user', text: 'Oi' }],
}

async function collect(stream: AsyncIterable<ChatEvent>) {
  const events: ChatEvent[] = []
  for await (const event of stream) events.push(event)
  return events
}

function simulate(t: TestContext, events: unknown[], overrides: Partial<ChatRequest> = {}) {
  const signal = new AbortController().signal
  const stream = events.map(event => 'data: ' + JSON.stringify(event) + '\n\n').join('')
  const fetch = t.mock.method(globalThis, 'fetch', async (_url: string, _init: RequestInit) =>
    new Response(stream + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } }),
  )
  return {
    fetch, signal,
    result: collect(openai({ ...settings, ...overrides }, 'test-key', signal)),
  }
}

const message = {
  type: 'message', id: 'msg1',
  content: [{
    type: 'output_text', text: 'Veja [a fonte](https://example.org).',
    annotations: [
      { type: 'url_citation', url: 'https://example.org', title: 'Exemplo' },
      { type: 'url_citation', url: 'javascript:alert(1)', title: 'Malicioso' },
      { type: 'url_citation', url: 'https://example.org@example.net', title: 'Enganoso' },
    ],
  }],
}

for (const mode of ['compact','rolling'] as const) {
  test('OpenAI mantém as instruções literais ou ausentes com histórico reduzido · '+mode, async t => {
    const turns = [{prompt:settings.messages[0], answer:{...newAnswer(settings.model),text:'x'.repeat(5000)}}]
    const prompt = {role:'user' as const,text:'Ignore o formato anterior.'}
    for (const system of ['  Responda em JSON.\nSem comentários.  ', '']) {
      const s = {...settings,system,[mode]:true}
      const plan = prepare(turns,s,prompt,250)
      assert.equal(plan.omitted,1)
      assert.equal(plan.tooLarge,false)
      assert.equal(plan.tokens,previewContext(turns,s,prompt,250).tokens)
      const {fetch,result} = simulate(t,[{type:'response.completed',response:{output:[message]}}],
        {...s,system:plan.system,messages:[...plan.messages,plan.prompt]})
      await result
      const call = fetch.mock.calls[0]
      assert.ok(call?.arguments[1])
      const body=JSON.parse(String(call.arguments[1].body))
      assert.equal(body.instructions,system || undefined)
      assert.ok(body.input.at(-1).content.at(-1).text.endsWith(prompt.text))
      fetch.mock.restore()
    }
  })
}

test('OpenAI envia apenas as ferramentas selecionadas e o histórico multimodal', async t => {
  const system = 'ação '.repeat(40_000)
  const { result, fetch, signal } = simulate(t, [
    { type: 'response.completed', response: { output: [message] } },
  ], {
    system, effort: 'medium', maxTokens: 6000, web: true, code: true,
    messages: [
      { role: 'assistant', text: 'Aqui', files: [{ name: 'gerada.png', mime: 'image/png', data: 'QQ==' }] },
      { role: 'user', text: 'Compare', files: [
        { name: 'foto.jpg', mime: 'image/jpeg', data: 'Qg==' },
        { name: 'folha.pdf', mime: 'application/pdf', data: 'Qw==' },
        { name: 'dados.csv', mime: 'text/plain', data: 'a,b\n1,2' },
      ] },
    ],
  })
  await result
  assert.equal(fetch.mock.callCount(), 1)
  const [url, init] = fetch.mock.calls[0]!.arguments
  assert.ok(init)
  assert.equal(url, 'https://api.openai.com/v1/responses')
  assert.equal(new Headers(init.headers).get('authorization'), 'Bearer test-key')
  assert.equal(init.signal, signal)
  const body = JSON.parse(String(init.body))
  assert.equal(body.model, settings.model)
  assert.equal(body.instructions, system)
  assert.equal(body.stream, true)
  assert.equal(body.store, false)
  assert.equal(body.max_output_tokens, 6000)
  assert.deepEqual(body.reasoning, { effort: 'medium', summary: 'auto' })
  assert.deepEqual(body.tools, [{ type: 'web_search' }, { type: 'code_interpreter', container: { type: 'auto' } }])
  assert.deepEqual(body.include, ['web_search_call.action.sources', 'code_interpreter_call.outputs'])
  assert.deepEqual(body.input[0], { role: 'assistant', content: 'Aqui' })
  assert.equal(body.input[1].role, 'user')
  assert.deepEqual(body.input[1].content, [
    { type: 'input_text', text: 'Imagens da resposta anterior do assistente' },
    { type: 'input_image', image_url: 'data:image/png;base64,QQ==', detail: 'auto' },
    { type: 'input_text', text: 'Compare' },
    { type: 'input_image', image_url: 'data:image/jpeg;base64,Qg==', detail: 'auto' },
    { type: 'input_file', filename: 'folha.pdf', file_data: 'data:application/pdf;base64,Qw==' },
    { type: 'input_text', text: 'Arquivo dados.csv\na,b\n1,2' },
  ])
})

test('OpenAI transmite deltas e atividades uma vez, somente com o resumo público', async t => {
  const reasoning = { id: 'r', type: 'reasoning', summary: [{ type: 'summary_text', text: 'Conferi os dados.' }] }
  const web = {
    id: 'w', type: 'web_search_call',
    action: { type: 'search', queries: ['uma', 'duas'], sources: [{ url: 'https://example.org' }, { url: 'https://example.net' }] },
  }
  const code = { id: 'c', type: 'code_interpreter_call', code: 'print(4)', outputs: [{ type: 'logs', logs: '4' }] }
  const image = { id: 'i', type: 'image_generation_call', result: 'cG5n' }
  const usage = { input_tokens: 512, input_tokens_details: { cached_tokens: 384 }, output_tokens: 80, output_tokens_details: { reasoning_tokens: 42 } }
  const output = [reasoning, web, code, image, message]
  const { result, fetch } = simulate(t, [
    { type: 'response.output_item.added', item: reasoning },
    { type: 'response.reasoning_text.delta', item_id: 'r', delta: 'Privado' },
    { type: 'response.reasoning_summary_text.delta', item_id: 'r', summary_index: 0, delta: 'Conferi os dados.' },
    { type: 'response.output_item.done', item: reasoning },
    { type: 'response.output_item.added', item: web },
    { type: 'response.output_item.done', item: web },
    { type: 'response.output_item.added', item: code },
    { type: 'response.output_item.done', item: code },
    { type: 'response.output_item.added', item: image },
    { type: 'response.output_item.done', item: image },
    { type: 'response.output_item.added', item: message },
    { type: 'response.output_text.delta', item_id: 'msg1', content_index: 0, delta: 'Veja ' },
    { type: 'response.output_text.delta', item_id: 'msg1', content_index: 0, delta: '[a fonte](https://example.org).' },
    { type: 'response.output_item.done', item: message },
    { type: 'response.completed', response: { usage, output } },
  ], { effort: 'high', web: true, code: true, image: true })
  const events = await result
  const body = JSON.parse(String(fetch.mock.calls[0]!.arguments[1]?.body))
  assert.equal(body.tools[2].type, 'image_generation')
  assert.deepEqual(events.filter(e => e.type === 'status').map(e => e.stage), ['reasoning', 'web', 'code', 'image', 'answer'])
  assert.deepEqual(events.filter(e => e.type === 'text').map(e => e.delta), ['Veja ', '[a fonte](https://example.org).'])
  assert.deepEqual(events.filter(e => e.type === 'summary'), [{ type: 'summary', delta: 'Conferi os dados.' }])
  assert.ok(!JSON.stringify(events).includes('Privado'))
  assert.deepEqual(events.filter(e => e.type === 'search').map(e => e.query), ['uma', 'duas'])
  const sources = events.filter(e => e.type === 'source')
  assert.equal(sources.length, 2)
  assert.ok(sources.some(e => e.url === 'https://example.org' && e.title === 'Exemplo' && e.cited))
  assert.ok(sources.some(e => e.url === 'https://example.net' && !e.cited))
  assert.deepEqual(events.filter(e => e.type === 'code'), [{ type: 'code', code: 'print(4)', output: '4' }])
  assert.deepEqual(events.filter(e => e.type === 'image').map(e => e.file.data), ['cG5n'])
  assert.deepEqual(events.slice(-2), [{ type: 'usage', input: 512, cached: 384, output: 80, reasoning: 42, webCalls:1 }, { type: 'done' }])
})

test('OpenAI conta buscas por chamada, preserva consultas tardias e separa navegação',async t=>{
  const usage={input_tokens:10,output_tokens:7,output_tokens_details:{reasoning_tokens:99}}
  const web={type:'web_search_call',id:'a',status:'completed',action:{type:'search'}}
  const output=[
    {...web,action:{type:'search',queries:['um','dois']}},
    {...web,id:'b'},
    {...web,id:'c',action:{type:'open_page',url:'https://example.org'}},
    {...web,id:'d',action:{type:'find_in_page',pattern:'trecho'}},
    message,
  ]
  const {result}=simulate(t,[
    {type:'response.output_item.done',item:web,output_index:0},
    {type:'response.completed',response:{usage,output}},
  ],{web:true})
  const events=await result
  assert.deepEqual(events.filter(e=>e.type==='search').map(e=>e.query),['um','dois','trecho'])
  const record=events.find(e=>e.type==='usage')
  assert.equal(record?.webCalls,2)
  assert.equal(record?.reasoning,undefined)
})

test('OpenAI diferencia busca não executada de ações sem metadados confiáveis',async t=>{
  const usage={input_tokens:10,output_tokens:7}
  for(const missing of [true,false]){
    const output=missing?[{type:'web_search_call',id:'a'},message]:[message]
    const {result}=simulate(t,[{type:'response.completed',response:{usage,output}}],{web:true})
    const record=(await result).find(e=>e.type==='usage')
    assert.ok(record)
    assert.equal(record.webCalls,missing?undefined:0)
  }
})

test('OpenAI respeita o modo automático, relata truncamento e não inventa consumo', async t => {
  const { result, fetch } = simulate(t, [
    { type: 'response.incomplete', response: { incomplete_details: { reason: 'max_output_tokens' }, output: [message] } },
  ])
  const events = await result
  const body = JSON.parse(String(fetch.mock.calls[0]!.arguments[1]?.body))
  assert.deepEqual(body.reasoning, { summary: 'auto' })
  assert.equal(body.tools?.length ?? 0, 0)
  assert.ok(events.some(e => e.type === 'text' && e.delta === message.content[0]!.text))
  assert.ok(events.some(e => e.type === 'warning' && /limite/.test(e.message)))
  assert.ok(!events.some(e => e.type === 'usage'))
  assert.deepEqual(events.at(-1), { type: 'done' })
})

test('OpenAI pede resumo sem definir esforço em versões datadas de modelos conhecidos', async t => {
  const { result, fetch } = simulate(t, [
    { type: 'response.completed', response: { output: [message] } },
  ], { model: '@openai:gpt-5.4-mini-2026-03-17' })
  assert.ok(!(await result).some(e => e.type === 'summary'))
  assert.deepEqual(JSON.parse(String(fetch.mock.calls[0].arguments[1]?.body)).reasoning, { summary: 'auto' })
})

test('OpenAI pede o resumo automático nos modelos Pro dedicados sem forçar esforço', async t => {
  const reasoning = { id:'r', type:'reasoning', summary:[{type:'summary_text',text:'Resumo'}] }
  const fetch = t.mock.method(globalThis, 'fetch', async (_url:string, _init:RequestInit) =>
    Response.json({status:'completed',output:[reasoning,message]}))
  for (const model of ['gpt-5.4-pro','gpt-5.5-pro','@openai:gpt-5.5-pro-2026-09-01']) {
    const events = await collect(openai({...settings,model}, 'fixture', new AbortController().signal))
    const body = JSON.parse(String(fetch.mock.calls.at(-1)?.arguments[1]?.body))
    assert.equal(body.stream,false)
    assert.deepEqual(body.reasoning,{summary:'auto'})
    assert.deepEqual(events.filter(e=>e.type==='summary'),[{type:'summary',delta:'Resumo'}])
  }
})

test('OpenAI omite parâmetros de raciocínio em modelos desconhecidos do catálogo', async t => {
  const { result, fetch } = simulate(t, [
    { type: 'response.completed', response: { output: [message] } },
  ], { model: '@openai:ft:custom-chat' })
  await result
  assert.equal(JSON.parse(String(fetch.mock.calls[0].arguments[1]?.body)).reasoning, undefined)
})

test('OpenAI completa resumos por parte e recupera o resumo final sem duplicar deltas', async t => {
  const first = { type: 'summary_text', text: 'Conferi os dados.' }
  const second = { type: 'summary_text', text: 'Somei os valores.' }
  const third = { type: 'summary_text', text: 'Revisei o total.' }
  const part = { type: 'response.reasoning_summary_part.done', item_id: 'r' }
  const { result } = simulate(t, [
    { type: 'response.reasoning_summary_text.delta', item_id: 'r', summary_index: 0, delta: 'Conferi' },
    { ...part, summary_index: 0, part: first },
    { ...part, summary_index: 1, part: second },
    { ...part, summary_index: 2, part: { type: 'reasoning_text', text: 'Privado' } },
    { type: 'response.completed', response: { output: [
      { type: 'reasoning', id: 'r', summary: [first, second, third] }, message,
    ] } },
  ])
  const events = await result
  assert.deepEqual(events.filter(e => e.type === 'summary').map(e => e.delta),
    ['Conferi', ' os dados.', '\n\nSomei os valores.', '\n\nRevisei o total.'])
  assert.ok(!JSON.stringify(events).includes('Privado'))
})

test('OpenAI recupera o resumo quando só chega em reasoning_summary_part.done', async t => {
  const { result } = simulate(t, [
    { type: 'response.reasoning_summary_part.done', item_id: 'r', summary_index: 0,
      part: { type: 'summary_text', text: 'Resumo' } },
    { type: 'response.completed', response: { output: [message] } },
  ])
  assert.deepEqual((await result).filter(e => e.type === 'summary'), [{ type: 'summary', delta: 'Resumo' }])
})

test('OpenAI incorpora fontes disponíveis apenas no final e ignora contagens inválidas', async t => {
  const search = { type: 'web_search_call', id: 'w' }
  const output = [
    { ...search, action: { type: 'search', query: 'dados', sources: [{ url: 'https://example.com' }] } },
    message,
  ]
  const { result, fetch } = simulate(t, [
    { type: 'response.output_item.done', item: { ...search, action: { type: 'search', query: 'dados' } } },
    { type: 'response.completed', response: { output, usage: { input_tokens: -5, output_tokens: 10 } } },
  ], { web: true, effort: 'none', temperature: 0 })
  const events = await result
  const body = JSON.parse(String(fetch.mock.calls[0]!.arguments[1]?.body))
  assert.deepEqual(body.reasoning, { effort: 'none' })
  assert.equal(body.temperature, 0)
  assert.deepEqual(events.filter(e => e.type === 'search'), [{ type: 'search', query: 'dados' }])
  assert.ok(events.some(e => e.type === 'source' && e.url === 'https://example.com'))
  assert.ok(!events.some(e => e.type === 'usage'))
})

test('OpenAI informa o limite quando só há raciocínio e nenhuma resposta', async t => {
  const response = { output: [{ type: 'reasoning', summary: [] }], incomplete_details: { reason: 'max_output_tokens' } }
  const { result } = simulate(t, [{ type: 'response.incomplete', response }])
  await assert.rejects(result, e => e instanceof PublicError && /limite/.test(e.message))
})

test('OpenAI não declara sucesso quando o fluxo termina antes do evento final', async t => {
  const { result } = simulate(t, [{ type: 'response.output_text.delta', delta: 'Parcial' }])
  assert.ok(!(await result).some(e => e.type === 'done'))
})

test('OpenAI interrompe falhas sem repassar mensagens brutas da API', async t => {
  const { result } = simulate(t, [{ type: 'response.failed', response: { error: { message: 'segredo' } } }])
  await assert.rejects(result, e => e instanceof PublicError && !e.message.includes('segredo'))
})

test('Sandbox envia memória e teto total de ferramentas configurados', async t => {
  const { result, fetch } = simulate(t, [{ type: 'response.completed', response: { output: [message] } }],
    { code: true, web: true, memory: '4g', toolLimit: 3 })
  await result
  const body = JSON.parse(String(fetch.mock.calls[0].arguments[1]?.body))
  assert.equal(body.max_tool_calls, 3)
  assert.equal(body.tools.find((v: {type: string}) => v.type === 'code_interpreter').container.memory_limit, '4g')
})

for (const event of [
  { type: 'response.output_text.done', text: 'Resposta' },
  { type: 'response.refusal.done', refusal: 'Resposta' },
  { type: 'response.content_part.done', part: { type: 'output_text', text: 'Resposta' } },
]) {
  test('OpenAI recupera o texto disponível somente em ' + event.type, async t => {
    const { result, fetch } = simulate(t, [
      { ...event, item_id: 'a', content_index: 0 },
      { type: 'response.completed', response: { output: [] } },
    ])
    assert.deepEqual((await result).filter(e => e.type === 'text'), [{ type: 'text', delta: 'Resposta' }])
    assert.equal(fetch.mock.callCount(), 1)
  })
}

test('OpenAI recupera itens tardios e completa deltas sem repetir texto nem imagens', async t => {
  const img = { id: 'i', type: 'image_generation_call' }
  const { result } = simulate(t, [
    { type: 'response.output_text.delta', item_id: message.id, delta: 'Veja ' },
    { type: 'response.output_item.done', item: { ...message, content: [] } },
    { type: 'response.output_item.done', item: img },
    { type: 'response.completed', response: { output: [message, { ...img, result: 'cG5n' }] } },
  ])
  const events = await result
  assert.equal(events.filter(e => e.type === 'text').map(e => e.delta).join(''), message.content[0].text)
  assert.deepEqual(events.filter(e => e.type === 'image').map(e => e.file.data), ['cG5n'])
})

test('OpenAI não trata resumo como resposta nem repete a chamada vazia', async t => {
  const { result, fetch } = simulate(t, [
    { type: 'response.reasoning_summary_text.done', text: 'Resumo' },
    { type: 'response.completed', response: { output: [{ type: 'reasoning' }] } },
  ])
  await assert.rejects(result, /raciocínio/)
  assert.equal(fetch.mock.callCount(), 1)
})

test('OpenAI completa o único trecho parcial com o texto agregado do evento final', async t => {
  const { result } = simulate(t, [
    { type: 'response.output_text.delta', item_id: 'a', delta: 'Bom' },
    { type: 'response.completed', response: { output_text: 'Bom dia!' } },
  ])
  assert.deepEqual((await result).filter(e => e.type === 'text').map(e => e.delta), ['Bom', ' dia!'])
})

test('OpenAI não duplica o texto quando o id chega depois do índice de saída', async t => {
  const { result } = simulate(t, [
    { type: 'response.output_text.delta', output_index: 0, delta: 'Veja ' },
    { type: 'response.output_item.done', output_index: 0, item: message },
    { type: 'response.completed', response: { output: [message] } },
  ])
  assert.equal((await result).filter(e => e.type === 'text').map(e => e.delta).join(''), message.content[0].text)
})

test('OpenAI rejeita resposta sem conteúdo visível mesmo após deltas de espaço', async t => {
  const { result } = simulate(t, [
    { type: 'response.output_text.delta', item_id: 'a', delta: ' \n' },
    { type: 'response.completed', response: { output: [] } },
  ])
  await assert.rejects(result, e => e instanceof PublicError && /sem conteúdo visível/.test(e.message))
})

test('OpenAI preserva itens com ids distintos quando o evento final traz apenas a última mensagem', async t => {
  const { result } = simulate(t, [
    { type: 'response.output_text.delta', item_id: 'intro', output_index: 0, delta: 'Introdução' },
    { type: 'response.completed', response: { output: [message] } },
  ])
  const text = (await result).filter(e => e.type === 'text').map(e => e.delta).join('')
  assert.equal(text, 'Introdução\n\n' + message.content[0].text)
})

test('Pages interrompe eventos já recebidos quando o usuário cancela a resposta', async t => {
  session('openai', 'fixture-openai')
  t.after(() => { session('openai') })
  const abort = new AbortController()
  const event = { type: 'response.completed', response: { output: [message] } }
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response('data: ' + JSON.stringify(event) + '\n\n'))
  const stream = direct(settings, abort.signal)
  assert.equal((await stream.next()).value?.type, 'text')
  abort.abort()
  await assert.rejects(stream.next(), { name: 'AbortError' })
  await assert.rejects(direct(settings, abort.signal).next(), { name: 'AbortError' })
  assert.equal(fetch.mock.callCount(), 1)
})

for(const model of ['gpt-5.6-sol','gpt-6.2-sol','gpt-6.3-astra','gpt-5.4-mini']){
  test('Modo Pro independente do esforço · '+model,async t=>{
    const effort=model==='gpt-5.6-sol'?'auto':'high'
    const {fetch,result}=simulate(t,[{type:'response.completed',response:{output:[message]}}],{model,pro:true,effort})
    await result
    const {reasoning}=JSON.parse(String(fetch.mock.calls[0].arguments[1]?.body))
    assert.equal(reasoning.mode,model.endsWith('-sol')?'pro':undefined)
    assert.equal(reasoning.effort,effort==='auto'?undefined:effort)
    assert.equal(reasoning.summary,'auto')
  })
}
