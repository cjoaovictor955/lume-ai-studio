import assert from 'node:assert/strict'
import {test} from 'node:test'
import {bestPassages,passageRanker,termsFor} from '../../src/vcs/relevance.ts'
import {logic} from '../../src/platform/logic.ts'

test('A pontuação combina ocorrências parciais, palavras e frase nos dois classificadores',()=>{
  const query='casa milho flor chao'
  const partial='casa milho floresta'.padEnd(2400)
  for(const accelerate of [false,true]){
    const whole=passageRanker(query,true,accelerate)
    assert.equal(whole.rank(partial),2.25)
    assert.equal(passageRanker(query,false,accelerate).rank(partial),3.25)
    assert.equal(whole.rank(query.padEnd(2400)),4.75)
  }
})

test('Termos comuns só substituem as palavras-chave quando toda a consulta é comum',()=>{
  const common='de da do das dos os as um em na no nas nos para por que qual quais como com el la los las del'
  assert.deepEqual(termsFor(common+' αβ ΑΒ __'),['αβ'])
  assert.deepEqual(termsFor(common),common.split(' ').slice(0,24))
  assert.deepEqual(termsFor(' '.repeat(1997)+'𐐀𐐁'),[])
})

test('O desempate Unicode reinicia a frase e ignora somente separadores e termos comuns externos',()=>{
  const {rank,rankBytes}=passageRanker('αβ 日本',true)
  assert.equal(rankBytes,undefined)
  assert.equal(rank('αβ αβ de -- ___ a 日本'),2.75)
  assert.equal(rank('αβ 𐐀𐐁 日本'),2.5)
  assert.equal(rank('αβγ 日本語'),0)
  const common=passageRanker('de da do',false,false)
  assert.equal(common.rank('de da da do'),3.5)
  assert.equal(common.rank('de da das do'),3.75)
})

test('A seleção estável aceita páginas sem acertos só na busca não estrita',()=>{
  const top=bestPassages('abc',false)
  top.offer('sem termo')
  top.offer('sem termo',1)
  assert.deepEqual(top.results(),['Página 1\nsem termo'])
  for(const i of [1,2,3,4,5])top.offer('abc 🦋 '+i)
  assert.equal(top.complete,true)
  assert.deepEqual(top.results(),[1,2,3,4].map(i=>'abc 🦋 '+i))
  const strict=bestPassages('abc',true)
  strict.offer('sem termo',1)
  assert.deepEqual(strict.results(),[])
})

test('A primeira página explícita do PDF vale mesmo após o fim da consulta de relevância',()=>{
  const page=logic().document_pdf_page
  assert.equal(page('x'.repeat(2000)+' PÁG.\u00a0003 e página 4',4),3)
  assert.equal(page('homepage 2, page 0',4),0)
  assert.equal(page('página ٣',4),0)
  assert.throws(()=>page('Page '+'9'.repeat(350),4),{message:'PDF com 4 páginas. Escolha outra página.'})
})
