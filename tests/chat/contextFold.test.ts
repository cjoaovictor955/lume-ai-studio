import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getModel, withModel } from '../../shared/models.ts'
import { newAnswer, type Turn } from '../../src/chat/chat.ts'
import { prepare, previewContext } from '../../src/chat/context.ts'
import { foldChat } from '../../src/history/foldChat.ts'
import { foldLatin } from '../../src/platform/native.ts'
import { logic } from '../../src/platform/logic.ts'

const unicode = (text:string) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')

test('A busca direta aceita a mesma grafia latina que a chave normalizada e trata ponto como texto',()=>{
  for(const letter of 'abcdefghijklmnopqrstuvwxyz'){
    const term='x'+letter+'.z'
    const pattern=logic().context_literal(term)!
    assert.equal(pattern.test('x'+letter+'az'),false)
    for(let i=0;i<=255;i++){
      const sample='X'+String.fromCharCode(i)+'.Z'
      assert.equal(pattern.test(sample),unicode(sample).includes(term))
    }
  }
  assert.equal(logic().context_literal('東京大学'),undefined)
  assert.equal(logic().context_literal('a'.repeat(65)),undefined)
})

test('Termos do contexto mantêm a ordem, os limites e a normalização Unicode',()=>{
  const words=Array.from({length:29},(_,i)=>'item'+i)
  assert.deepEqual(logic().context_terms('AÇÃO acao 東京大学 v1.2 '+words.join(' ')),
    ['acao','東京大学','v1.2',...words.slice(0,17)])
  assert.deepEqual(logic().context_terms(' '.repeat(1997)+'final'),[])
})

test('Uma busca inicial ampla conserva recortes, índices de anexo e permissões da pesquisa',()=>{
  const settings={...withModel(getModel('gpt-5.6-sol')),compact:true}
  const turns:Turn[]=Array.from({length:180},(_,i)=>({
    prompt:{role:'user',text:'Pergunta '+i},
    answer:{...newAnswer(settings.model),text:'texto '+i+' '+'z'.repeat(1600)}
  }))
  turns[2].prompt.text='AC\u0327A\u0303O em decomposição'
  turns[3].answer.text='ÁÇÃO! '+turns[3].answer.text
  turns[4].prompt.files=[{name:'ação.txt',mime:'text/plain',data:'origem'}]
  turns[5].answer.queries=['ação']
  turns[6].prompt.text='x'.repeat(600)+'ação'
  turns[7].answer.text='x'.repeat(900)+'ação'
  for(const recallWeb of [true,false,true]){
    const {messages}=prepare(turns,{...settings,recallWeb},{role:'user',text:'acao'},8500)
    const kept=(i:number)=>messages.some(m=>m.role==='user' && m.text===turns[i].prompt.text)
    for(const i of [2,3,4])assert.ok(kept(i))
    assert.equal(kept(5),recallWeb)
    assert.ok(!kept(6) && !kept(7))
  }
})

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
