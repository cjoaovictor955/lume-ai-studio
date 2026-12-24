import test from 'node:test'
import assert from 'node:assert/strict'
import {contrast,normalizeHex,readableText} from '../../src/ui/palette.ts'

test('O seletor aceita cores abreviadas do tema claro e preserva os valores personalizados',()=>{
  assert.equal(normalizeHex(' #fff '),'#ffffff')
  assert.equal(normalizeHex('#1b9'),'#11bb99')
  assert.equal(normalizeHex('#85e5cc'),'#85e5cc')
})

test('O ajuste de contraste oferece texto legível para temas claros, escuros e intermediários',()=>{
  assert.equal(contrast('#fff','#000'),21)
  assert.equal(contrast('#123','#112233'),1)
  for(const color of ['#000','#fff','#777','#101c20','#85e5cc','#fcfcfe']) {
    assert.ok(contrast(color,readableText(color))>=4.5)
  }
})
