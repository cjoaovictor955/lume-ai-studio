import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { getModel, withModel } from '../../shared/models.ts'
import type { Attachment, ChatEvent, ChatRequest, Message } from '../../shared/types.ts'
import {
  applyEvent, contextCount, conversation, estimate, forApi, keys, newAnswer, readDefaults, readFile, reply, short, title, usageTable,
} from '../../src/chat/chat.ts'

import { duration } from '../../src/chat/timing.ts'

test('Contador compacto muda de milhar para milhão ao arredondar a fronteira', () => {
  assert.equal(short(999), '999')
  assert.equal(short(1000), '1k')
  assert.equal(short(999949), '999,9k')
  assert.equal(short(999950), '1M')
  assert.equal(short(999999), '1M')
  assert.equal(short(1000000), '1M')
  assert.equal(short(1050000), '1,05M')
})

test('O relógio muda entre eventos e mantém a precisão na troca de minuto', () => {
  assert.equal(duration(-1), '0,00 s')
  assert.equal(duration(17), '0,01 s')
  assert.equal(duration(59999), '59,99 s')
  assert.equal(duration(60000), '1:00,00')
  assert.equal(duration(1123790), '18:43,79')
  assert.equal(new Set(Array.from({length:60}, (_,i)=>duration(i*1000/60))).size, 60)
})

test('Resumo sem evento de estado abre o raciocínio e um complemento tardio não reinicia o relógio', () => {
  const thinking = applyEvent(newAnswer('local'), {type:'summary', delta:'Plano'}, 200)
  assert.equal(thinking.stage, 'reasoning')
  const reply = applyEvent(thinking, {type:'text', delta:'Texto'}, 830)
  const final = applyEvent(reply, {type:'summary', delta:' final'}, 900)
  assert.equal(final.reasoningMs, 630)
  assert.equal(final.stage, 'answer')
  assert.equal(final.summary, 'Plano final')
  assert.equal(final.text, 'Texto')
})

test('Qwen da Groq aceita esforço explícito no seletor', () => {
  const model = getModel('qwen/qwen3.8-27b')
  assert.equal(withModel(model, {...settings, effort:'high'}).effort, 'high')
})

const settings = withModel(getModel())
const prompt: Message = { role: 'user', text: 'Olá' }
const request: ChatRequest = { ...settings, messages: [prompt] }
const image: Attachment = { mime: 'image/png', name: 'foto.png', data: 'QUJD' }

test('Histórico ignora contagens inválidas e parcelas impossíveis sem perder a parte válida', () => {
  const answer = newAnswer(settings.model)
  answer.usage = { type: 'usage', input: 15, output: 4, cached: 16, reasoning: 5 }
  answer.priorUsage = [-2, 1.2, NaN, Infinity].map(output => ({ type: 'usage', input: 1, output }))
  assert.deepEqual(usageTable([{prompt, answer}]).last, { input: '15*', output: '4*', cached: '—', reasoning: '—' })
})

test('Atividade soma apenas intervalos de raciocínio, inclusive ao retomar depois da busca', () => {
  const initial = newAnswer(settings.model)
  const steps: [number, ChatEvent][] = [
    [150, { type: 'status', stage: 'reasoning' }],
    [250, { type: 'summary', delta: 'Análise' }],
    [500, { type: 'status', stage: 'web' }],
    [650, { type: 'search', query: 'notícias' }],
    [1200, { type: 'status', stage: 'code' }],
    [1800, { type: 'status', stage: 'reasoning' }],
    [1850, { type: 'summary', delta: ' final' }],
    [2200, { type: 'text', delta: 'Pronto' }],
    [2300, { type: 'text', delta: '!' }],
    [2700, { type: 'usage', input: 99, output: 42, reasoning: 35 }],
    [2800, { type: 'done' }],
  ]
  const answer = steps.reduce((a, [ms, event]) => applyEvent(a, event, ms), initial)
  assert.equal(answer.elapsed, 2800)
  assert.equal(answer.reasoningMs, 350 + 400)
  assert.equal(answer.usage?.reasoning, 35)
  assert.equal(answer.stage, undefined)
  assert.equal(answer.text, 'Pronto!')
  assert.equal(answer.summary, 'Análise final')
  assert.deepEqual(answer.queries, ['notícias'])
  assert.deepEqual(initial, newAnswer(settings.model))
})

test('A próxima rodada só reenvia o texto e os anexos da conversa, sem atividade nem metadados locais', () => {
  const extra = { key: 'fixture-private', localOnly: true }
  const events: ChatEvent[] = [
    { type: 'summary', delta: 'Resumo' }, { type: 'search', query: 'Busca' },
    { type: 'source', url: 'https://example.org', title: 'Fonte' },
    { type: 'code', code: 'print(5)', output: '5' }, { type: 'warning', message: 'Aviso' },
    { type: 'text', delta: 'Tome' }, { type: 'image', file: image },
  ]
  const answer = events.reduce((a, event) => applyEvent(a, event, 0), newAnswer(settings.model))
  const messages = forApi([{
    prompt: { ...prompt, files: [image], ...extra }, answer: { ...answer, ...extra },
  }])
  assert.deepEqual(messages, [
    { ...prompt, files: [image] }, { role: 'assistant', text: 'Tome', files: [image] },
  ])
})

test('Janela local conta o sistema uma vez e não acumula os totais anteriores do provedor', () => {
  const chat = conversation({ ...settings, system: 'sistema' })
  assert.equal(contextCount(chat), 2)
  const answer = {
    ...newAnswer(settings.model), text: 'pronto!', summary: 'x'.repeat(2000),
    usage: { type: 'usage' as const, input: 999, output: 888, reasoning: 222 },
  }
  const file: Attachment = { name: 'nota.txt', mime: 'text/plain', data: 'abcde' }
  chat.turns.push({ prompt: { ...prompt, text: 'oi', files: [file] }, answer })
  // Dois textos de sete caracteres, com quatro tokens de estrutura por mensagem.
  assert.equal(contextCount(chat), 2 + 2 * (2 + 4))
  chat.turns.push({ prompt: { ...prompt, text: 'oi', files: [image] }, answer })
  assert.equal(contextCount(chat), 14 + 1 + 1024 + 2 + 8)
  assert.equal(estimate('', [{ name: 'doc.pdf', mime: 'application/pdf', data: 'QUJD' }]), 1000)
})

test('Troca de modelo respeita limites, remove opções incompatíveis e preserva o sistema', () => {
  const defaults = withModel(getModel('gpt-5.4-mini'), {
    ...settings, system: 'Teste', code: true, image: true, web: true, effort: 'none',
    maxTokens: 100_000, temperature: 0.5,
  })
  assert.equal(defaults.temperature, 0.5)
  const target = withModel(getModel('gemini-4-neon'), defaults)
  assert.deepEqual(target, {
    model: 'gemini-4-neon', provider: 'gemini', effort: 'auto', system: 'Teste', code: true,
    image: false, web: false, maxTokens: 65_536, temperature: undefined,
  })
  assert.equal(defaults.web, true)
  assert.equal(defaults.maxTokens, 100_000)
  assert.equal(getModel('removido').id, getModel().id)
})

test('Novas conversas respeitam o modelo escolhido e recuperam os padrões se o armazenamento falhar', t => {
  const saved = withModel(getModel('claude-sonnet-5-6'), { ...settings, system: 'Instruções', effort: 'high' })
  let stored = JSON.stringify({ ...saved, key: 'fixture-only' })
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true, value: { getItem: () => stored },
  })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  })
  // Older profiles included the active chat's instructions and VCS in the defaults.
  assert.deepEqual(conversation(readDefaults()).settings, {...saved,system:''})
  stored=JSON.stringify({...saved,vcs:{id:'a',name:'Privado',locked:true}})
  assert.deepEqual(readDefaults(),{...saved,system:''})
  stored = '{'
  assert.deepEqual(readDefaults(), settings)
})

test('Anexos de texto aceitam UTF-8 e rejeitam dados vazios, inválidos ou sem suporte', async () => {
  for (const name of ['nota.txt', 'exemplo.TS', 'dados.csv']) {
    assert.deepEqual(await readFile(new File(['ação'], name)), { name, mime: 'text/plain', data: 'ação' })
  }
  await assert.rejects(readFile(new File([], 'vazio.csv')), /vazio/)
  await assert.rejects(readFile(new File([Uint8Array.of(0xff)], 'ruim.csv')), /ruim\.csv.*UTF-8/)
  await assert.rejects(readFile(new File(['a\0b'], 'binário.txt')), /binário\.txt/)
  await assert.rejects(readFile(new File(['   \n'], 'espaços.txt')), /vazio/)
  assert.equal((await readFile(new File(['let a = 1'], 'modulo.mjs'))).data, 'let a = 1')
  await assert.rejects(readFile(new File(['arquivo'], 'dados.zip', { type: 'application/zip' })), /PNG/)
  const chat = conversation(settings)
  chat.turns.push({ prompt: { role: 'user', text: '', files: [image] }, answer: newAnswer(settings.model) })
  assert.equal(title(chat), image.name)
  chat.turns[0].prompt.files = []
  assert.equal(title(chat), 'Nova conversa')
})

test('Anexos binários conservam os bytes em base64 sem o prefixo de URL do navegador', async t => {
  // Node 24 tem File, mas não implementa o FileReader do navegador.
  class Reader {
    result = ''
    onload?: () => void
    async readAsDataURL(file: File) {
      this.result = 'data:' + file.type + ';base64,' + Buffer.from(await file.arrayBuffer()).toString('base64')
      this.onload?.()
    }
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, 'FileReader')
  Object.defineProperty(globalThis, 'FileReader', { configurable: true, value: Reader })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'FileReader', original)
    else Reflect.deleteProperty(globalThis, 'FileReader')
  })
  for (const mime of ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']) {
    const file = new File([Uint8Array.of(0, 255, 128)], 'anexo', { type: mime })
    assert.deepEqual(await readFile(file), { mime, data: 'AP+A', name: 'anexo' })
  }
})

async function receive(signal: AbortSignal = new AbortController().signal) {
  const result: ChatEvent[] = []
  for await (const event of reply(request, signal)) result.push(event)
  return result
}

test('A chave vai só para o cadastro e a resposta NDJSON aceita fragmentos dentro de um caractere', async t => {
  const key = 'fixture-only-12345'
  const sent: RequestInit[] = []
  const expected = [{ type: 'text', delta: 'Olá!' }, { type: 'done' }]
  const bytes = new TextEncoder().encode(expected.map(e => JSON.stringify(e) + '\n').join(''))
  const split = bytes.indexOf(0xc3) + 1
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    sent.push(init)
    if (url === '/api/keys') return Response.json({ openai: true, gemini: false, anthropic: false })
    assert.equal(url, '/api/chat')
    return new Response(new ReadableStream({
      start(stream) {
        stream.enqueue(bytes.slice(0, split))
        stream.enqueue(bytes.slice(split))
        stream.close()
      },
    }))
  })
  assert.ok((await keys('openai', key)).openai)
  assert.deepEqual(await receive(), expected)
  assert.equal(sent.length, 2)
  assert.equal(sent[0].method, 'PUT')
  assert.deepEqual(JSON.parse(String(sent[0].body)), { provider: 'openai', key })
  assert.equal(sent[1].method, 'POST')
  assert.ok(!JSON.stringify(sent[1]).includes(key))
  assert.deepEqual(JSON.parse(String(sent[1].body)), JSON.parse(JSON.stringify(request)))
})

test('NDJSON propaga falhas de autenticação, erros do fluxo e interrupção sem conclusão', async t => {
  const responses = [
    Response.json({ message: 'Chave ausente' }, { status: 401 }),
    new Response('{"type":"text","delta":"parcial"}\n'),
    new Response('{"type":"error","message":"Tempo excedido"}\n'),
  ]
  t.mock.method(globalThis, 'fetch', async () => responses.shift())
  await assert.rejects(receive(), /Chave ausente/)
  await assert.rejects(receive(), /interrompida/)
  await assert.rejects(async () => {
    for await (const event of reply(request, new AbortController().signal)) {
      applyEvent(newAnswer(settings.model), event, 0)
    }
  }, /Tempo excedido/)
})

test('Cancelar uma resposta repassa o sinal ao fetch e encerra a leitura', async t => {
  const controller = new AbortController()
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    const signal = init.signal
    assert.equal(signal, controller.signal)
    return new Response(new ReadableStream({
      start(stream) {
        stream.enqueue(new TextEncoder().encode('{"type":"text","delta":"oi"}\n'))
        signal.addEventListener('abort', () => stream.error(signal.reason), { once: true })
      },
    }))
  })
  const stream = reply(request, controller.signal)
  assert.deepEqual((await stream.next()).value, { type: 'text', delta: 'oi' })
  controller.abort()
  await assert.rejects(stream.next(), { name: 'AbortError' })
})

test('Uma resposta local pode terminar sem quebra de linha e uma falha não expõe a carga', async t => {
  const responses = [
    new Response('{"type":"text","delta":"ok"}\r\n{"type":"done"}'),
    new Response('{"type":"text","delta":"privado"\n'),
    new Response('<h1>privado</h1>', {status:502}),
  ]
  t.mock.method(globalThis, 'fetch', async () => responses.shift())
  assert.deepEqual(await receive(), [{type:'text', delta:'ok'}, {type:'done'}])
  await assert.rejects(receive(), {message:'O servidor enviou uma resposta inválida ou incompleta.'})
  await assert.rejects(receive(), {message:'Falha no servidor local (HTTP 502).'})
})

test('Cancelar entre eventos do mesmo bloco impede a entrega do restante', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('{"type":"text","delta":"uma"}\n{"type":"done"}\n'))
  const controller = new AbortController()
  const stream = reply(request,controller.signal)
  assert.equal((await stream.next()).value?.type, 'text')
  controller.abort()
  await assert.rejects(stream.next(), {name:'AbortError'})
})
