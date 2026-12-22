import { test } from 'node:test'
import assert from 'node:assert/strict'
import { catalog } from '../shared/catalog.ts'
import { getModel, withModel, resolveModel } from '../shared/models.ts'
import { direct, session } from '../src/direct.ts'
import { textMeter } from '../src/chat.ts'

for (const [p, cursor] of [['openai','after'],['anthropic','after_id'],['gemini','pageToken'],['groq','']] as const) {
  test('Catálogo e paginação de ' + p, async () => {
    let pages = 0
    const models = await catalog(p,'fixture',new AbortController().signal,async (input,init) => {
      const url = new URL(String(input))
      assert.equal(url.protocol,'https:')
      assert.equal(init?.redirect,'error')
      assert.ok(!url.href.includes('fixture'))
      if (pages++) assert.equal(url.searchParams.get(cursor),'fim +')
      const next = pages === 1 && !!cursor
      const id = pages === 1 ? 'custom-chat' : 'second'
      return Response.json(p === 'gemini' ?
        { models:[{name:'models/' + id, inputTokenLimit:99000}], nextPageToken: next ? 'fim +' : undefined } :
        { data:[{id},{id:'whisper-large-v3'}],has_more:next,last_id:'fim +' })
    })
    assert.equal(pages,cursor ? 2 : 1)
    assert.equal(models[0].label,'custom-chat')
    assert.equal(getModel(withModel(models[0]).model).provider,p)
    assert.equal(resolveModel(models[0].id)?.apiId,'custom-chat')
    if (cursor) assert.equal(models[1].label,'second')
    if (p === 'gemini') assert.equal(models[0].context,99000)
    else assert.ok(models.at(-1)?.unavailable)
  })
}
test('Falhas e paginação repetida não retornam um catálogo parcial', async () => {
  const signal = new AbortController().signal
  await assert.rejects(catalog('openai','fixture',signal,async () => new Response('',{status:401})))
  await assert.rejects(catalog('anthropic','fixture',signal,async () => Response.json({data:[],has_more:true,last_id:'a'})))
  assert.equal(resolveModel('@invalid:custom'),undefined)
})
test('Mediana, pico e pausas no texto recebido', () => {
  const meter = textMeter()
  meter.add('a'.repeat(35),1300)
  meter.add('b'.repeat(70),2400)
  meter.add('c'.repeat(105),4450)
  const stats = meter.finish()
  assert.equal(stats.firstTextMs,1300)
  assert.deepEqual(stats.speed,{median:15,peak:30})
  const once = textMeter()
  once.add('único bloco',1100)
  assert.ok(!('speed' in once.finish()))
})

test('O envio no Pages usa o ID original do catálogo e recusa trocar a empresa', async t => {
  const mock = t.mock.method(globalThis,'fetch',async () =>
    new Response('data: {"type":"response.output_text.delta","delta":"OK"}\n\ndata: {"type":"response.completed","response":{"output":[]}}\n\n'))
  const signal = new AbortController().signal
  const settings = withModel(getModel('@openai:ft:custom-chat'))
  const messages = [{ role:'user' as const, text:'teste' }]
  session('openai','fixture-catalog')
  session('groq','fixture-catalog')
  try {
    await direct({...settings,messages},signal).next()
    const init = mock.mock.calls[0].arguments[1]
    assert.ok(init && typeof init.body === 'string')
    assert.equal(JSON.parse(init.body).model,'ft:custom-chat')
    await assert.rejects(direct({...settings,messages,provider:'groq'},signal).next())
    assert.equal(mock.mock.callCount(),1)
  } finally { session('openai'); session('groq') }
})
