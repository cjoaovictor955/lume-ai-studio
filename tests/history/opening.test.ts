import {test} from 'node:test'
import assert from 'node:assert/strict'
import {conversation,newAnswer,opening} from '../../src/chat/chat.ts'
import {empty,summarize} from '../../src/history/workspace.ts'
import {logic} from '../../src/platform/logic.ts'
import {getModel,withModel} from '../../shared/models.ts'

// The original order matters. Masking can pull later text into the preview,
// and whitespace is collapsed only after counting the first 80 UTF-16 units.
function reference(text:string){
  return text.trim().replace(/(?:sk-|gsk_)\S{12,}/gi,'•••').slice(0,80).replace(/\s+/g,' ')
}

test('Prévia Rust mascara a chave completa mesmo quando só a primeira letra caberia',()=>{
  const {opening_text}=logic()
  for(const key of ['sk-','Gsk_','sK-','gSK_']){
    for(const length of [11,12,13,300]){
      for(let start=0;start<=96;start++){
        const text='\uFEFF\t'+'x'.repeat(start)+key+'z'.repeat(length)+'\u00A0 fim '+'a'.repeat(128)
        assert.equal(opening_text(text),reference(text),JSON.stringify({key,length,start}))
      }
    }
  }
})

test('Prévia e resumo preservam UTF-16, nomes de arquivo e máscaras sucessivas',()=>{
  const chat=conversation(withModel(getModel()))
  assert.equal(opening(chat),'')
  chat.name='Teste'
  for(const text of [
    '', ' \n\uFEFF ', 'a'.repeat(79)+'🧩', 'a'.repeat(79)+'🧩'.repeat(8192),
    ' abc\t \n'+'a'.repeat(77)+'  fim ', '\ud800'+'\udc00\udc00 '.repeat(100),
    ('sk-'+'x'.repeat(16)+' ').repeat(30)+'fim',
    'gsk_'+'x'.repeat(1024*1024)+'   sk-'+'🧩'.repeat(6)+' outra frase',
    'a'.repeat(64)+' sK-'+'b'.repeat(15)+' GSK_'+'🧩'.repeat(12)+' pós',
    'texto '.repeat(1024*1024)
  ]){
    chat.turns=[{
      prompt:{role:'user',text,files:[{name:'teste.pdf',mime:'application/pdf',data:''}]},
      answer:newAnswer(chat.settings.model)
    }]
    const expected=reference(text)||'teste.pdf'
    assert.equal(opening(chat),expected)
    assert.equal(summarize(empty(chat))?.opening,expected)
  }
})
