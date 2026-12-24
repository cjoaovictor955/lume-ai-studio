import { strict as assert } from 'node:assert'
import { test, type TestContext } from 'node:test'
import { anthropic } from '../../server/providers/anthropic.ts'
import { gemini } from '../../server/providers/gemini.ts'
import { PublicError } from '../../server/transport.ts'
import type { Adapter, ChatEvent, ChatRequest } from '../../shared/types.ts'

const request: ChatRequest = {
  provider: 'gemini', model: 'gemini-helium', effort: 'medium', system: 'Em português.',
  web: false, code: true, image: false, maxTokens: 8000,
  messages: [
    { role: 'user', text: 'Olá' },
    { role: 'assistant', text: 'Oi' },
    { role: 'user', text: 'Compare', files: [
      { name: 'foto.png', data: 'QQ==', mime: 'image/png' },
      { name: 'doc.pdf', data: 'Qg==', mime: 'application/pdf' },
      { name: 'dados.csv', data: 'a,b\n1,2', mime: 'text/plain' },
    ] },
  ],
}

function simulate(t: TestContext, adapter: Adapter, chunks: unknown[], options: Partial<ChatRequest> = {}) {
  const data = chunks.map(chunk => 'data: ' + JSON.stringify(chunk) + '\r\n\r\n').join('')
  const fetch = t.mock.method(globalThis, 'fetch', async (_url: string, _init: RequestInit) =>
    new Response(data, { headers: { 'Content-Type': 'text/event-stream' } }),
  )
  const signal = new AbortController().signal
  const provider = adapter === anthropic ? { provider: 'anthropic', model: 'claude-sonnet-5-6' } as const : {}
  async function collect() {
    const events: ChatEvent[] = []
    for await (const event of adapter({ ...request, ...provider, ...options }, 'test-key', signal)) events.push(event)
    return events
  }
  return { fetch, signal, events: collect() }
}

const part = (value: object) => ({ candidates: [{ content: { parts: [value] } }] })
const start = (index: number, content_block: object) => ({ type: 'content_block_start', index, content_block })
const change = (index: number, delta: object) => ({ type: 'content_block_delta', index, delta })
const stop = (index: number) => ({ type: 'content_block_stop', index })
const finish = (stop_reason: string, usage: object = {}) => [
  { type: 'message_delta', delta: { stop_reason }, usage }, { type: 'message_stop' },
]

test('Gemini reúne medições fragmentadas e usa o total para recuperar saída ausente',async t=>{
  for (const candidate of [42,undefined]) {
    const sim=simulate(t,gemini,[
      {...part({text:'OK'}),usageMetadata:{promptTokenCount:80,cachedContentTokenCount:20}},
      {candidates:[{finishReason:'STOP'}],usageMetadata:{candidatesTokenCount:candidate,thoughtsTokenCount:8}},
      {usageMetadata:{toolUsePromptTokenCount:5,totalTokenCount:135}},
    ])
    assert.deepEqual((await sim.events).filter(e=>e.type==='usage'),[
      {type:'usage',input:85,output:50,cached:20,reasoning:8}
    ])
  }
})

test('Gemini distingue a saída preliminar do total final e conserva o total entre fragmentos',async t=>{
  for(const [first,last] of [
    [{candidatesTokenCount:1},{totalTokenCount:135}],
    [{totalTokenCount:135},{}],
    [{totalTokenCount:81},{candidatesTokenCount:42}],
    [{totalTokenCount:155},{candidatesTokenCount:42}],
  ]){
    const sim=simulate(t,gemini,[
      {...part({text:'OK'}),usageMetadata:{promptTokenCount:80,...first}},
      {candidates:[{finishReason:'STOP'}],usageMetadata:{toolUsePromptTokenCount:5,thoughtsTokenCount:8,...last}},
    ])
    assert.deepEqual((await sim.events).filter(e=>e.type==='usage'),[
      {type:'usage',input:85,output:50,reasoning:8}
    ])
  }
})

test('Claude só substitui buscas e raciocínio por medições válidas, inclusive zero',async t=>{
  for(const updated of [undefined,null,0,3]){
    const sim=simulate(t,anthropic,[
      {type:'message_start',message:{usage:{input_tokens:12,output_tokens:2,
        server_tool_use:{web_search_requests:2},output_tokens_details:{thinking_tokens:1}}}},
      start(0,{type:'text'}),change(0,{type:'text_delta',text:'OK'}),stop(0),
      ...finish('end_turn',{output_tokens:4,server_tool_use:{web_fetch_requests:0,web_search_requests:updated},
        output_tokens_details:{thinking_tokens:updated}})
    ],{web:true})
    assert.deepEqual((await sim.events).filter(e=>e.type==='usage'),[
      {type:'usage',input:12,output:4,reasoning:updated??1,webCalls:updated??2}
    ])
  }
})

test('Claude preserva entrada e cache se o evento final omite medições e conta chamadas confirmadas',async t=>{
  const sim=simulate(t,anthropic,[
    {type:'message_start',message:{usage:{input_tokens:12,cache_read_input_tokens:2,output_tokens:1}}},
    start(0,{type:'text'}),change(0,{type:'text_delta',text:'OK'}),stop(0),
    ...finish('end_turn',{input_tokens:null,cache_read_input_tokens:null,output_tokens:4,
      output_tokens_details:{thinking_tokens:5},server_tool_use:{web_search_requests:2}})
  ],{web:true})
  assert.deepEqual((await sim.events).filter(e=>e.type==='usage'),[
    {type:'usage',input:14,output:4,cached:2,reasoning:undefined,webCalls:2}
  ])
})

test('Gemini transmite resumo, código e texto e contabiliza contexto sem duplicar o cache', async t => {
  const sim = simulate(t, gemini, [
    part({ thought: true, text: 'Comparei os dados.', thoughtSignature: 'privado' }),
    part({ executableCode: { language: 'PYTHON', code: 'print(2)' } }),
    part({ codeExecutionResult: { outcome: 'OUTCOME_OK', output: '2' } }),
    part({ text: 'Dois.' }),
    { candidates: [{ finishReason: 'STOP' }], usageMetadata: {
      promptTokenCount: 500, cachedContentTokenCount: 20, toolUsePromptTokenCount: 14,
      candidatesTokenCount: 32, thoughtsTokenCount: 68, totalTokenCount: 614,
    } },
  ])
  assert.deepEqual(await sim.events, [
    { type: 'status', stage: 'reasoning' }, { type: 'summary', delta: 'Comparei os dados.' },
    { type: 'status', stage: 'code' }, { type: 'code', code: 'print(2)', output: '2' },
    { type: 'status', stage: 'answer' }, { type: 'text', delta: 'Dois.' },
    { type: 'usage', input: 514, cached: 20, output: 100, reasoning: 68 }, { type: 'done' },
  ])
  const [url, init] = sim.fetch.mock.calls[0].arguments
  assert.ok(init)
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:streamGenerateContent?alt=sse')
  assert.equal(new Headers(init.headers).get('x-goog-api-key'), 'test-key')
  assert.equal(init.signal, sim.signal)
  const body = JSON.parse(String(init.body))
  assert.deepEqual(body.systemInstruction, { parts: [{ text: request.system }] })
  assert.deepEqual(body.tools, [{ codeExecution: {} }])
  assert.deepEqual(body.generationConfig, { maxOutputTokens: 8000, thinkingConfig: {
    includeThoughts: true, thinkingLevel: 'MEDIUM',
  } })
  assert.equal(body.contents[1].role, 'model')
  assert.deepEqual(body.contents[2].parts, [
    { inlineData: { mimeType: 'image/png', data: 'QQ==' } },
    { inlineData: { mimeType: 'application/pdf', data: 'Qg==' } },
    { text: 'Arquivo dados.csv\na,b\n1,2' }, { text: 'Compare' },
  ])
})

test('Claude reúne chamadas de ferramentas, distingue fontes citadas e usa o total final de tokens', async t => {
  const cited = { url: 'https://example.org', title: 'Fonte' }
  const sim = simulate(t, anthropic, [
    { type: 'message_start', message: { usage: { input_tokens: 10, output_tokens: 1 } } },
    start(0, { type: 'thinking' }),
    change(0, { type: 'thinking_delta', thinking: 'Consultei os dados.' }),
    change(0, { type: 'signature_delta', signature: 'privado' }), stop(0),
    start(1, { type: 'server_tool_use', name: 'web_search', id: 's' }),
    change(1, { type: 'input_json_delta', partial_json: '{"query":"um' }),
    change(1, { type: 'input_json_delta', partial_json: ' e dois"}' }), stop(1),
    start(2, { type: 'web_search_tool_result', content: [
      { ...cited, encrypted_content: 'privado' }, { url: 'javascript:void(0)' }, { url: 'https://example.net' },
    ] }), stop(2),
    start(3, { type: 'server_tool_use', name: 'bash_code_execution', id: 'x' }),
    change(3, { type: 'input_json_delta', partial_json: '{"command":"echo 2"}' }), stop(3),
    start(4, { type: 'bash_code_execution_tool_result', tool_use_id: 'x', content: { stdout: '2', return_code: 0 } }), stop(4),
    start(5, { type: 'text' }), change(5, { type: 'text_delta', text: 'Dois.' }),
    change(5, { type: 'citations_delta', citation: { ...cited, encrypted_index: 'privado' } }), stop(5),
    ...finish('end_turn', {
      input_tokens: 60, cache_read_input_tokens: 10, cache_creation_input_tokens: 30,
      output_tokens: 35, output_tokens_details: { thinking_tokens: 15 },
    }),
  ], { web: true })
  assert.deepEqual(await sim.events, [
    { type: 'status', stage: 'reasoning' }, { type: 'summary', delta: 'Consultei os dados.' },
    { type: 'status', stage: 'web' }, { type: 'search', query: 'um e dois' },
    { type: 'status', stage: 'code' }, { type: 'code', code: 'echo 2', output: '2' },
    { type: 'status', stage: 'answer' }, { type: 'text', delta: 'Dois.' },
    { type: 'source', ...cited, cited: true },
    { type: 'source', url: 'https://example.net', title: 'example.net', cited: false },
    { type: 'usage', input: 100, cached: 10, output: 35, reasoning: 15 }, { type: 'done' },
  ])
  const [url, init] = sim.fetch.mock.calls[0].arguments
  assert.ok(init)
  assert.equal(url, 'https://api.anthropic.com/v1/messages')
  assert.equal(init.signal, sim.signal)
  assert.equal(new Headers(init.headers).get('x-api-key'), 'test-key')
  assert.equal(new Headers(init.headers).get('anthropic-version'), '2026-10-21')
  const body = JSON.parse(String(init.body))
  assert.equal(body.stream, true)
  assert.equal(body.max_tokens, 8000)
  assert.equal(body.system, request.system)
  assert.deepEqual(body.output_config, { effort: 'medium' })
  assert.deepEqual(body.thinking, { type: 'adaptive', display: 'summarized' })
  assert.deepEqual(body.tools, [
    { type: 'web_search_20250305', name: 'web_search', max_uses: 5 },
    { type: 'code_execution_20250825', name: 'code_execution' },
  ])
  assert.deepEqual(body.messages[2].content, [
    { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QQ==' } },
    { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'Qg==' } },
    { type: 'text', text: 'Arquivo dados.csv\na,b\n1,2' }, { type: 'text', text: 'Compare' },
  ])
})

for (const [name, adapter] of [['Gemini', gemini], ['Claude', anthropic]] as const) {
  test(name + ' não conclui uma resposta só com espaços', async t => {
    const chunks = adapter === gemini
      ? [part({ text: ' \n' }), { candidates: [{ finishReason: 'STOP' }] }]
      : [change(0, { type: 'text_delta', text: ' \n' }), ...finish('end_turn')]
    const { events } = simulate(t, adapter, chunks)
    await assert.rejects(events, e => e instanceof PublicError && /não concluiu/.test(e.message))
  })

  test(name + ' não sinaliza sucesso se o fluxo for interrompido', async t => {
    const chunks = adapter === gemini ? [part({ text: 'Parcial' })] : [change(0, { type: 'text_delta', text: 'Parcial' })]
    const { events } = simulate(t, adapter, chunks)
    assert.ok(!(await events).some(event => event.type === 'done'))
  })

  test(name + ' oculta o erro bruto do provedor e não repete requisições', async t => {
    const sim = simulate(t, adapter, [{ type: 'error', error: { message: 'privado' } }])
    await assert.rejects(sim.events, e => e instanceof PublicError && !e.message.includes('privado'))
    assert.equal(sim.fetch.mock.callCount(), 1)
  })

  test(name + ' respeita ferramentas desativadas, esforço automático e avisa sobre truncamento', async t => {
    const chunks = adapter === gemini
      ? [part({ text: 'Início' }), { candidates: [{ finishReason: 'MAX_TOKENS' }] }]
      : [change(0, { type: 'text_delta', text: 'Início' }), ...finish('max_tokens')]
    const sim = simulate(t, adapter, chunks, { code: false, effort: 'auto' })
    const events = await sim.events
    assert.ok(events.some(event => event.type === 'warning' && /limite/.test(event.message)))
    assert.deepEqual(events.at(-1), { type: 'done' })
    const body = JSON.parse(String(sim.fetch.mock.calls[0].arguments[1]?.body))
    assert.equal(body.tools, undefined)
    assert.equal(body.generationConfig?.thinkingConfig?.thinkingLevel, undefined)
    assert.equal(body.output_config, undefined)
  })
}

test('Gemini de catálogo com raciocínio automático mantém o esforço e aceita resumo no último evento', async t => {
  const sim = simulate(t, gemini, [
    { candidates: [{ finishReason: 'STOP', content: { parts: [
      { thought: true, thoughtSignature: 'privado' }, { thought: true, text: 'Resumo' }, { text: 'Resposta' },
    ] } }] },
  ], { model: '@gemini:gemini-3.6-flash', effort: 'auto', code: false })
  assert.deepEqual(await sim.events, [
    { type: 'status', stage: 'reasoning' }, { type: 'summary', delta: 'Resumo' },
    { type: 'status', stage: 'answer' }, { type: 'text', delta: 'Resposta' }, { type: 'done' },
  ])
  const body = JSON.parse(String(sim.fetch.mock.calls[0].arguments[1]?.body))
  assert.deepEqual(body.generationConfig.thinkingConfig, { includeThoughts: true })
})

test('Claude preserva o resumo inicial do bloco e os complementos sem incluir blocos protegidos', async t => {
  const sim = simulate(t, anthropic, [
    start(0, { type:'redacted_thinking', data:'privado' }), stop(0),
    start(1, { type:'thinking', thinking:'Resumo', signature:'privado' }),
    change(1, { type:'thinking_delta', thinking:' completo.' }), stop(1),
    start(2, { type:'text' }), change(2, { type:'text_delta', text:'Resposta' }), stop(2),
    ...finish('end_turn'),
  ])
  assert.deepEqual(await sim.events, [
    {type:'status',stage:'reasoning'}, {type:'summary',delta:'Resumo'}, {type:'summary',delta:' completo.'},
    {type:'status',stage:'answer'}, {type:'text',delta:'Resposta'}, {type:'done'},
  ])
})

test('Claude com raciocínio adaptativo por padrão admite resumo tardio e ignora assinaturas', async t => {
  const sim = simulate(t, anthropic, [
    start(0, { type: 'thinking', thinking: '' }),
    change(0, { type: 'thinking_delta', thinking: '' }),
    change(0, { type: 'thinking_delta', thinking: 'Resumo' }),
    change(0, { type: 'signature_delta', signature: 'privado' }), stop(0),
    start(1, { type: 'text' }), change(1, { type: 'text_delta', text: 'Resposta' }), stop(1),
    ...finish('end_turn'),
  ], { model: '@anthropic:claude-haiku-5-5', effort: 'auto', code: false })
  assert.deepEqual(await sim.events, [
    { type: 'status', stage: 'reasoning' }, { type: 'summary', delta: 'Resumo' },
    { type: 'status', stage: 'answer' }, { type: 'text', delta: 'Resposta' }, { type: 'done' },
  ])
  const body = JSON.parse(String(sim.fetch.mock.calls[0].arguments[1]?.body))
  assert.deepEqual(body.thinking, { type: 'adaptive', display: 'summarized' })
  assert.equal(body.output_config, undefined)
})

for (const [model, adapter] of [
  ['@anthropic:claude-sonnet-4-6', anthropic], ['@gemini:custom-chat', gemini],
] as const) {
  test(model + ' preserva o modo automático sem ativar raciocínio', async t => {
    const chunks = adapter === gemini
      ? [part({ text: 'Oi' }), { candidates: [{ finishReason: 'STOP' }] }]
      : [start(0, { type: 'text' }), change(0, { type: 'text_delta', text: 'Oi' }), stop(0), ...finish('end_turn')]
    const sim = simulate(t, adapter, chunks, { model, effort: 'auto', code: false })
    assert.deepEqual(await sim.events, [
      { type: 'status', stage: 'answer' }, { type: 'text', delta: 'Oi' }, { type: 'done' },
    ])
    const body = JSON.parse(String(sim.fetch.mock.calls[0].arguments[1]?.body))
    assert.equal(body.generationConfig?.thinkingConfig, undefined)
    assert.equal(body.thinking, undefined)
  })
}

test('Claude não executa código implicitamente na busca nem cobra outra solicitação após pausa', async t => {
  const sim = simulate(t, anthropic, finish('pause_turn'), { code: false, web: true })
  await assert.rejects(sim.events, /pausou/)
  assert.equal(sim.fetch.mock.callCount(), 1)
  const body = JSON.parse(String(sim.fetch.mock.calls[0].arguments[1]?.body))
  assert.deepEqual(body.tools, [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5 }])
})

test('Gemini sinaliza bloqueio sem encaminhar dados brutos', async t => {
  const { events } = simulate(t, gemini, [{ promptFeedback: { blockReason: 'SAFETY' } }])
  await assert.rejects(events, /bloqueou/)
})
