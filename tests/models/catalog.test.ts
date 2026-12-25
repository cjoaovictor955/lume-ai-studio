import { test } from 'node:test'
import assert from 'node:assert/strict'
import { catalog } from '../../shared/catalog.ts'
import { getModel, rememberModels, withModel, resolveModel } from '../../shared/models.ts'
import { direct, session } from '../../src/models/direct.ts'
import { restoreSettings, textMeter } from '../../src/chat/chat.ts'
import { previewContext } from '../../src/chat/context.ts'

test('Ao reabrir chats antigos a reserva de saída deixa espaço para a pergunta',()=>{
  const target=getModel('llama-3.1-8b-instant')
  const saved={...withModel(target),maxTokens:target.context}
  const restored=restoreSettings(saved)
  assert.equal(restored.maxTokens,undefined)
  assert.equal(previewContext([],restored,{role:'user',text:'x'}).tooLarge,false)
  assert.equal(restoreSettings({...saved,maxTokens:16384}).maxTokens,16384)
  assert.equal(saved.maxTokens,target.context)
})

test('Trocar de modelo libera a reserva de saída que impediria qualquer mensagem',()=>{
  const from={...withModel(getModel('@deepseek:deepseek-flash')),maxTokens:131072}
  const target=getModel('llama-3.1-8b-instant')
  const next=withModel(target,from)
  assert.equal(next.maxTokens,undefined)
  assert.equal(previewContext([],next,{role:'user',text:'x'}).tooLarge,false)
  assert.equal(withModel(target,{...from,maxTokens:target.context-4}).maxTokens,undefined)
  assert.equal(withModel(target,{...from,maxTokens:target.context-5}).maxTokens,target.context-5)
  assert.equal(from.maxTokens,131072)
})

for (const [p, cursor] of [['openai','after'],['anthropic','after_id'],['gemini','pageToken'],['groq',''],
  ['openrouter',''],['deepseek','']] as const) {
  test('Catálogo e paginação de ' + p, async () => {
    let pages = 0
    const models = await catalog(p,'fixture',new AbortController().signal,async (input,init) => {
      const url = new URL(String(input))
      assert.equal(url.protocol,'https:')
      assert.equal(init?.redirect,'error')
      assert.ok(!url.href.includes('fixture'))
      if (p === 'openrouter' || p === 'deepseek') {
        assert.equal(url.href, p === 'openrouter' ? 'https://openrouter.ai/api/v1/models/user' : 'https://api.deepseek.com/models')
        assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer fixture')
        assert.equal(init?.credentials, 'omit')
        assert.equal(init?.cache, 'no-store')
      }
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
test('OpenRouter distingue o mesmo ID da Groq e prioriza as capacidades da conta', async t => {
  const id = 'openai/gpt-oss-20b'
  const preset = getModel('@openrouter:' + id)
  assert.equal(preset.provider, 'openrouter')
  assert.equal(preset.apiId, id)
  const list = await catalog('openrouter', 'fixture', new AbortController().signal, async () => Response.json({data:[
    { id, context_length: 64_000, top_provider: {max_completion_tokens: 4096},
      architecture: { input_modalities: ['text','image'], output_modalities: ['text'] },
      endpoints: ['/api/v1/chat/completions'], reasoning: { supported_efforts: ['high','low','minimal'], mandatory: true } },
    { id: '~example/latest', top_provider: {context_length: 96_000}, reasoning: { supported_efforts: null, mandatory: false } },
    { id: 'example/media', architecture: { output_modalities: ['image'] } },
    { id: 'example/speech', architecture: { input_modalities: ['audio'] } },
    { id: 'example/responses', endpoints: ['/api/v1/responses'] },
    { id: 'example/chat:batch' }, { id: 'example/chat:free:online' },
  ]}))
  assert.equal(list.length, 7)
  assert.deepEqual(list.filter(m => !m.unavailable).map(m => m.apiId), [id, '~example/latest'])
  assert.equal(resolveModel(list[1].id)?.apiId, '~example/latest')
  assert.equal(list[1].context, 96_000)
  assert.deepEqual(list[1].efforts, ['auto','none','low','medium','high','xhigh','max'])
  assert.ok(resolveModel('@openrouter:example/chat:free:online')?.unavailable)
  assert.equal(resolveModel('@openrouter:example/chat?token=unexpected'), undefined)
  assert.equal(list[0].id, preset.id)
  rememberModels([list[0]])
  t.after(() => rememberModels([preset]))
  assert.equal(getModel(id).provider, 'groq')
  const selected = getModel(preset.id)
  assert.equal(selected.context, 64_000)
  assert.equal(selected.maxOutput, 4096)
  assert.deepEqual(selected.efforts, ['auto','low','high'])
  const settings = withModel(selected, {...withModel(getModel()), web:true, code:true, image:true, maxTokens:8000})
  assert.equal(settings.maxTokens, 4096)
  assert.deepEqual([settings.web, settings.code, settings.image], [false, false, false])
})
test('DeepSeek aplica os limites e os níveis de raciocínio informados e preserva os modelos locais', async () => {
  const list = await catalog('deepseek', 'fixture', new AbortController().signal, async () => Response.json({data:[
    { id: 'deepseek-flash', context_window: 98_304, max_output_tokens: 32_768, effort: { supported_levels: ['low','max'] } },
    { id: 'deepseek-v4-pro' },
    { id: 'deepseek-other', context_window: -1, max_output_tokens: '5000' },
    { id: 'deepseek-speech', output_modalities: ['audio'] },
  ]}))
  assert.equal(list[0].id, '@deepseek:deepseek-flash')
  assert.equal(list[0].context, 98_304)
  assert.equal(list[0].maxOutput, 32_768)
  assert.deepEqual(list[0].efforts, ['auto','none','low','max'])
  assert.equal(list[1].context, 1_048_576)
  assert.equal(list[1].maxOutput, 393_216)
  assert.deepEqual(list[1].efforts, ['auto','none','low','high','max'])
  assert.ok(list[2].estimated)
  assert.equal(list[2].maxOutput, 8192)
  assert.ok(list[3].unavailable)
  const settings = {...withModel(list[0]), temperature: 0.3}
  assert.equal(withModel(list[0], {...settings, effort:'none'}).temperature, 0.3)
  assert.equal(withModel(list[0], {...settings, effort:'high'}).temperature, undefined)
})
test('Falhas e paginação repetida não retornam um catálogo parcial', async () => {
  const signal = new AbortController().signal
  await assert.rejects(catalog('openai','fixture',signal,async () => new Response('',{status:401})))
  await assert.rejects(catalog('anthropic','fixture',signal,async () => Response.json({data:[],has_more:true,last_id:'a'})))
  assert.equal(resolveModel('@invalid:custom'),undefined)
})
test('Credenciais ecoadas pelo catálogo não viram modelos, URLs ou mensagens de erro', async () => {
  const signal = new AbortController().signal
  const key = 'fixture-private'
  const list = await catalog('openrouter', key, signal, async () => Response.json({data:[{ id:'modelo/' + key }]}))
  assert.deepEqual(list, [])
  await assert.rejects(catalog('openrouter', key, signal, async () =>
    Response.json({ data:[], has_more:true, last_id:key })), {message: 'Paginação inválida.'})
  for (const status of [401, 429, 503]) {
    await assert.rejects(catalog('deepseek', key, signal, async () =>
      new Response(key, {status})), {message: 'Catálogo indisponível.'})
  }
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
