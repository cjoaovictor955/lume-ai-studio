import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newAnswer, type Turn } from '../../src/chat/chat.ts'
import { outlineRows } from '../../src/chat/outlineRows.ts'
import { fold } from '../../src/history/fold.ts'
import { foldChat } from '../../src/history/foldChat.ts'

function turn(text: string): Turn {
  return { prompt: { role: 'user', text }, answer: newAnswer('local') }
}

test('Refinar, paginar e apagar mantém a busca Unicode igual à varredura completa',()=>{
  const names=Array.from({length:256},(_,i)=>'início '+String.fromCharCode(i)+' fim')
  names.push('açÃO','ação','東京','\udfff fim','🦊','史'.repeat(2100)+' café')
  const find=outlineRows(names.map(turn),'Anexo')
  const keys=names.map(fold)
  const queries=['','i','in','ini','inicio ',...names.map(fold),'','a','ac','aca','acao','a','東京','cafe','fim','']
  for(const [step,q] of queries.entries()){
    const limit=[2,1,50,300,0][step%5]
    const expected=keys.flatMap((key,i)=>key.includes(q)?[i]:[]).reverse()
    const page=find(q,'Tudo',limit)
    assert.deepEqual(page.rows.map(r=>r.index),expected.slice(0,limit))
    assert.equal(page.hasMore,expected.length>limit)
  }
})

test('Índice lê só até o resultado extra e preserva as posições a cada página', () => {
  const turns = Array.from({ length: 120 }, (_, i) => turn('Pergunta ' + i))
  const oldest = turns[0]
  let reads = 0
  Object.defineProperty(turns, 0, { get() { reads++; return oldest } })
  const find = outlineRows(turns, 'Anexo')
  const page = find('', 'Tudo', 60)
  assert.equal(reads, 0)
  assert.equal(page.hasMore, true)
  assert.deepEqual(page.rows.map(row => row.index), Array.from({ length: 60 }, (_, i) => 119 - i))
  const all = find('', 'Tudo', 120)
  assert.equal(all.hasMore, false)
  assert.equal(all.rows.length, 120)
  assert.deepEqual(all.rows.slice(0, 60), page.rows)
  assert.equal(all.rows.at(-1)?.index, 0)
})

test('Índice combina filtros e texto completo, incluindo anexos e resultados antigos', () => {
  const turns = [turn('  ' + 'x'.repeat(300) + ' Ação  '), turn(' '), turn(''), turn('AÇÃO'), turn('Outro')]
  turns[0].favoriteAnswer = true
  turns[0].answer.text = '```ts\nconst a = 1\n```'
  turns[1].prompt.files = [{ name: 'Ação.txt', mime: 'text/plain', data: 'texto' }]
  turns[1].answer.sources.push({ type: 'source', title: 'Fonte', url: 'https://example.org' })
  turns[2].answer.queries.push('consulta')
  turns[3].favoritePrompt = true
  turns[3].answer.summary = 'Resumo'
  turns[3].answer.scripts.push({ type: 'code', code: 'x = 1' })
  const find = outlineRows(turns, 'Anexo')
  const hits = find('acao', 'Tudo', 2)
  assert.equal(hits.hasMore, true)
  assert.deepEqual(hits.rows.map(r => r.name), ['AÇÃO', 'Ação.txt'])
  assert.deepEqual(find('acao', 'Tudo', 60).rows.map(r => r.index), [3, 1, 0])
  assert.deepEqual(find('acao', 'Favoritos', 60).rows.map(r => r.index), [3, 0])
  assert.deepEqual(find('acao', 'Raciocínio', 60).rows.map(r => r.index), [3])
  assert.deepEqual(find('', 'Web', 60).rows.map(r => r.index), [2, 1])
  assert.deepEqual(find('acao', 'Código', 60).rows.map(r => r.index), [3, 0])
  assert.deepEqual(find('anexo', 'Web', 60).rows.map(r => r.index), [2])
  assert.deepEqual(find('outro', 'Código', 60), { rows: [], hasMore: false })
  assert.deepEqual(outlineRows(turns, 'Attachment')('anexo', 'Tudo', 60), { rows: [], hasMore: false })
})

test('A chave de busca permanece idêntica à normalização Unicode, inclusive além da memória nativa', () => {
  // Check every scalar admitted by the short path and its immediate neighbours.
  for(const [first,last] of [[0,127],[0x3000,0x3029],[0x3400,0x9fff],[0xff01,0xff60]]){
    const block=Array.from({length:last-first+1},(_,i)=>String.fromCharCode(first+i)).join('')
    assert.equal(foldChat(block),fold(block))
    for(const extra of [first-1,last+1,0x130,0x301,0x3099,0xac01,0xf900,0x1e000]){
      if(extra<0)continue
      const mixed='A漢'+String.fromCodePoint(extra)+'資料Ｖ。'
      assert.equal(foldChat(mixed),fold(mixed))
    }
  }
  for(const [a,b] of [[0,255],[0x300,0x36f],[0x2000,0x206f]]){
    const block=Array.from({length:b-a+1},(_,i)=>String.fromCharCode(a+i)).join('')
    for(const extra of ['', '— “Orçamento” – AÇÃO', 'ΣΙΓΜΑ', 'हिन्दी', '️', '👩‍💻']){
      const text='A'+block+extra
      assert.equal(foldChat(text),fold(text))
    }
  }
  for (let i = 0; i < 256; i++) {
    const text = 'ORÇAMENTO ' + String.fromCharCode(i) + ' e AÇÃO'
    assert.equal(foldChat(text), fold(text))
  }
  for (const text of ['', 'ascii', 'Saúde e ação', 'Ångström e 東京', 'Café\u0301 🦊', 'É'.repeat(32769) + 'fim'])
    assert.equal(foldChat(text), fold(text))
})
