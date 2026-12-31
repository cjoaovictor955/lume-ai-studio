import assert from 'node:assert/strict'
import test from 'node:test'
import {differenceContext} from '../../src/vcs/vcsDifference.ts'

test('Comparação local preserva acentos, emojis, fim de texto e espaços',()=>{
  assert.equal(differenceContext('á\r\n😀','á\n😀'),undefined)
  const diff=differenceContext('á\r\n😀','á\n😀 ')
  assert.equal(diff?.line,2)
  assert.equal(diff?.column,2)
  assert.deepEqual(diff?.actual,{prefix:'á\n😀',char:'',suffix:''})
  assert.equal(diff?.expected.char,' ')
  const long='😀'.repeat(10000)+'a'
  const excerpt=differenceContext(long+'😇'+long,long+'😁'+long)
  assert.equal(excerpt?.actual.char,'😇')
  assert.equal(excerpt?.expected.char,'😁')
  assert.ok(excerpt && excerpt.actual.prefix.length<=33 && excerpt.actual.suffix.length<=41)
  assert.doesNotMatch(excerpt.actual.prefix+excerpt.actual.suffix,/[\uD800-\uDFFF]/u)
})

test('A diferença mantém pares na fronteira do bloco e distingue unidades UTF-16 isoladas',()=>{
  const prefix='x'.repeat(32767)+'🎯'+'a'.repeat(5000)
  const result=differenceContext(prefix+'\ud801',prefix+'\ud801\udc00')
  assert.equal(result?.column,37769)
  assert.equal(result?.actual.char,'\ud801')
  assert.equal(result?.expected.char,'\ud801\udc00')
  const mixed=differenceContext('a\r\n\ud800\ud802','a\n\ud800\ud803')
  assert.equal(mixed?.line,2)
  assert.equal(mixed?.column,2)
  assert.equal(mixed?.actual.char,'\ud802')
  assert.equal(mixed?.expected.char,'\ud803')
})
