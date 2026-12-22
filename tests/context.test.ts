import { test } from 'node:test'
import assert from 'node:assert/strict'
import { getModel, withModel } from '../shared/models.ts'
import { newAnswer, visibleTurns, type Turn } from '../src/chat.ts'
import { prepare } from '../src/context.ts'

const config = withModel(getModel('gpt-5.6-sol'))
const prompt = { role: 'user' as const, text: 'Onde definimos o banco SQLite?' }
function sample(n: number): Turn[] {
  return Array.from({ length: n }, (_, i) => ({
    prompt: { role: 'user', text: i === 2 ? 'SQLite' : String(i) },
    answer: { ...newAnswer(config.model), text: 'x'.repeat(10000) },
  }))
}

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
  assert.match(plan.system, /Histórico parcial/)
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
