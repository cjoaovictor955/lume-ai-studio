import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chatSwitcher } from '../../src/history/switcher.ts'
import type { Recent } from '../../src/history/workspace.ts'

function row(id: string, label = 'Título'): Recent {
  return { id, label, updated: 1, branch: false, draft: false, pending: false }
}

function fixture() {
  const sent: string[] = []
  const actions: string[] = []
  const listeners = new Set<(event: MessageEvent) => void>()
  const webview = {
    postMessage(message: string) { sent.push(message) },
    addEventListener(_: string, listener: (event: MessageEvent) => void) { listeners.add(listener) },
    removeEventListener(_: string, listener: (event: MessageEvent) => void) { listeners.delete(listener) }
  }
  const host = { location: { origin: 'https://lume.invalid' }, lumeSwitcher: true, chrome: { webview } }
  const client = chatSwitcher(host)!
  const state = {
    account: 'profile', active: 'a', language: 'pt-BR' as const, blocked: false,
    recent: [row('a'), row('b')], available: () => true, metadata: () => undefined,
    visit: (item: Recent) => actions.push(item.id), fallback: () => actions.push('history')
  }
  client.update(state)
  function reply(result: string, request = sent.at(-1)!) {
    const data = request.slice(0, request.indexOf('{')) + result
    for (const listener of listeners) listener(new MessageEvent('message', { data }))
  }
  return { client, state, host, listeners, sent, actions, reply }
}

test('O seletor exige a origem do aplicativo, o sinalizador e a ponte do Windows', () => {
  const { host } = fixture()
  assert.equal(chatSwitcher({ ...host, location: { origin: 'https://example.org' } }), undefined)
  assert.equal(chatSwitcher({ ...host, chrome: undefined }), undefined)
  assert.equal(chatSwitcher({ ...host, lumeSwitcher: false }), undefined)
})

test('A ponte envia somente títulos públicos e indicadores na ordem da barra lateral', t => {
  const { client, state, sent } = fixture()
  t.after(client.dispose)
  const recent = [
    { ...row('a', 'Assunto'), opening: 'pergunta privada', draft: true, starred: true },
    { ...row('b', 'texto ainda não enviado'), draft: true, branch: true },
    row('c', 'rascunho de uma versão'),
    row('d', 'A'.repeat(158) + '😀' + 'fim'),
    row('e', 'B\n' + 'C'.repeat(157) + '😀'),
    { ...row('f', 'Configuração privada'), draft: true, configuredOnly: true },
    { ...row('g', 'Só recuperação'), draft: true, pending: true, draftVisible: false }
  ]
  client.update({ ...state, recent, metadata: id => id === 'c' ? { ...recent[2], draft: true } : undefined })
  client.open()
  assert.match(sent[0], /^switcher:[\da-f-]{36}:\{/)
  assert.deepEqual(JSON.parse(sent[0].slice(sent[0].indexOf('{'))), {
    language: 'pt', rows: [
      { title: 'Assunto', active: true, draft: true, starred: true, branch: false },
      { title: '', active: false, draft: true, starred: false, branch: true },
      { title: '', active: false, draft: false, starred: false, branch: false },
      { title: 'A'.repeat(158) + '😀', active: false, draft: false, starred: false, branch: false },
      { title: 'B ' + 'C'.repeat(157), active: false, draft: false, starred: false, branch: false },
      { title: '', active: false, draft: false, starred: false, branch: false },
      { title: '', active: false, draft: false, starred: false, branch: false }
    ]
  })
})

test('Uma saudação favoritada não esconde o assunto de uma versão no Windows',t=>{
  const {client,state,sent}=fixture()
  t.after(client.dispose)
  const entry={...row('b','Pesquisa em Rust'),named:false,opening:'Como funciona a pesquisa em Rust?'}
  client.update({...state,recent:[entry],metadata:()=>({...row('a','Nova conversa'),named:false,opening:'Olá'})})
  client.open()
  assert.equal(JSON.parse(sent[0].slice(sent[0].indexOf('{'))).rows[0].title,entry.label)
})

test('Uma resposta só vale uma vez e usa o id original mesmo após reordenação', t => {
  const { client, state, sent, actions, reply, listeners } = fixture()
  t.after(client.dispose)
  client.open()
  client.open()
  assert.equal(sent.length, 1)
  client.update({ ...state, recent: state.recent.toReversed() })
  reply('1')
  reply('0')
  assert.equal(listeners.size, 0)
  client.open()
  reply('0', sent[0])
  reply('cancel')
  assert.deepEqual(actions, ['b'])
})

test('Mudanças de perfil, conversa ou disponibilidade invalidam seleções em trânsito', () => {
  const { client, state, actions, reply, listeners } = fixture()
  for (const change of [{ active: 'c' }, { account: 'other' }, { blocked: true }]) {
    client.open()
    client.update({ ...state, ...change })
    client.update(state)
    reply('1')
  }
  client.open()
  client.update({ ...state, available: () => false })
  reply('1')
  client.update(state)
  client.open()
  client.dispose()
  reply('1')
  assert.equal(listeners.size, 0)
  assert.deepEqual(actions, [])
})

test('Falha, índice inválido, exclusão e timeout voltam ao histórico, sem reaproveitar mensagens antigas', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { client, state, sent, actions, reply, listeners, host } = fixture()
  t.after(client.dispose)
  for (const result of ['failed', '-1', '01', '1.0', '2']) {
    client.open()
    reply(result)
  }
  client.open()
  client.update({ ...state, recent: [row('a')] })
  reply('1')
  client.open()
  t.mock.timers.tick(180000)
  reply('0')
  host.chrome.webview.postMessage = () => { throw Error('disconnected') }
  client.open()
  assert.equal(listeners.size, 0)
  assert.equal(sent.length, 7)
  assert.deepEqual(actions, Array(8).fill('history'))
})

test('O seletor limita o envio a vinte mil itens e valida a posição contra a lista enviada', t => {
  const { client, state, sent, actions, reply } = fixture()
  t.after(client.dispose)
  const recent = Array.from({ length: 20001 }, (_, i) => row(String(i)))
  client.update({ ...state, recent, language: 'es' })
  client.open()
  const message = JSON.parse(sent[0].slice(sent[0].indexOf('{')))
  assert.equal(message.language, 'es')
  assert.equal(message.rows.length, 20000)
  reply('20000')
  assert.deepEqual(actions, ['history'])
})

test('A busca de conteúdo do seletor nativo exige um pedido atual e uma janela disponível', t => {
  const { client, state, sent, actions, reply, listeners } = fixture()
  t.after(client.dispose)
  client.open()
  client.update({ ...state, available: () => false })
  reply('search')
  client.update(state)
  client.open()
  reply('search', sent[0])
  assert.deepEqual(actions, [])
  reply('search')
  reply('search')
  assert.deepEqual(actions, ['history'])
  assert.equal(listeners.size, 0)
})
