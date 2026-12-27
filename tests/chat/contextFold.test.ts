import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getModel, withModel } from '../../shared/models.ts'
import { newAnswer, type Turn } from '../../src/chat/chat.ts'
import { prepare, previewContext } from '../../src/chat/context.ts'
import { foldChat } from '../../src/history/foldChat.ts'
import { foldLatin } from '../../src/platform/native.ts'

const unicode = (text:string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')

test('Chaves latinas preservam aspas, travessões e reticências ao remover acentos', () => {
  for (const sign of '“”‘’–—…') {
    const text = 'ÓRGÃO' + sign + 'Ações de São Luís' + sign
    assert.equal(foldLatin(text, 'punctuated'), unicode(text))
    assert.equal(foldChat(text), unicode(text))
  }
  // Include unsupported Latin-1 letters and canonical decompositions next
  // to supported punctuation, after the converter has already written bytes.
  for (const [first, last] of [[0, 255], [0x2000, 0x206f]]) {
    for (let i = first; i <= last; i++) {
      const text = '“AÇÃO” — ' + String.fromCharCode(i) + '… ÚLTIMA'
      assert.equal(foldChat(text), unicode(text))
    }
  }
})

test('Chave completa sobrevive a texto misto, substituto isolado e limite de bytes', () => {
  for (const tail of ['A\u0301', 'ΟΣ', '東京', '👩‍💻', '\ud800', '\udc00', 'É'.repeat(32768)]) {
    const text = '“AÇÃO” — ' + tail + ' FIM'
    assert.equal(foldLatin(text, 'punctuated'), undefined)
    assert.equal(foldChat(text), unicode(text))
  }
})

test('Primeiro termo recupera resposta pontuada e preserva a grafia original no envio', () => {
  const settings = { ...withModel(getModel('gpt-5.6-sol')), compact:true }
  const turns:Turn[] = Array.from({ length:40 }, (_, i) => ({
    prompt:{ role:'user', text:String(i) },
    answer:{ ...newAnswer(settings.model), text:'x'.repeat(1000) },
  }))
  const answer = turns[5].answer
  answer.text = '“LICITAÇÃO” — ação… ' + answer.text
  const draft = { role:'user' as const, text:'lici' }
  const before = prepare(turns, settings, { ...draft, text:'' }, 3600)
  assert.ok(!before.messages.some(m => m.text === answer.text))
  const preview = previewContext(turns, settings, draft, 3600)
  const plan = prepare(turns, settings, draft, 3600)
  assert.deepEqual(preview, { ...plan, messages:[] })
  assert.ok(plan.messages.some(m => m.text === answer.text))
})
