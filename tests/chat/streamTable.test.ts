import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
import {streamTable,type DocumentViews} from '../../src/chat/prose.ts'
import {logic} from '../../src/platform/logic.ts'

const header='| Nome 🚀 | Descrição | Preço |\n| :--- | :---: | ---: |\n'
const row='| Café | **Ação** japonesa 日本語 | 5 |'
const views:DocumentViews={
  link:()=>assert.fail('Interactive links stay in GFM'),
  table:()=>assert.fail('Nested table'),
  code:()=>assert.fail('Unexpected fence')
}

test('Somente o trecho em aberto muda, inclusive quando a quebra chega no próximo evento',()=>{
  const prefix=header+(row+'\n').repeat(50)
  const first=streamTable(prefix+'| Chá | 🫖 | 1',views)
  assert.ok(first)
  const second=streamTable(first.text+'00 |',views,first)
  assert.ok(second)
  assert.equal(second.rows.length,51)
  for(let i=0;i<50;i++)assert.equal(second.rows[i],first.rows[i])
  assert.notEqual(second.rows[50],first.rows[50])
  assert.match(renderToStaticMarkup(second.rows[50]),/>100<\/td>/)
  const third=streamTable(second.text+'\n|',views,second)
  assert.ok(third)
  assert.equal(third.rows[50],second.rows[50])
  assert.equal(third.rows.length,52)
  for(const text of [third.text.replace('Café','Maçã'),third.text.replace('---: |\n',':--- |\n'),
    first.text,header,header+'| 🍃 | outro | 5 |',prefix+'| edição | 🚀']){
    const next=streamTable(text,views,third)
    assert.ok(next)
    assert.equal(renderToStaticMarkup(next.rows),renderToStaticMarkup(streamTable(text,views)?.rows))
  }
  assert.equal(renderToStaticMarkup(first.rows[50]).includes('100'),false)
})

test('O fluxo recusa estruturas ambíguas e limita a expansão das células vazias',()=>{
  const start=streamTable(header+row+'\n',views)
  assert.ok(start)
  assert.equal(streamTable(header.replace('Nome','[Nome](https://example.org)')+row,views),undefined)
  for(const suffix of ['\n[ref]: /origem','~~~ts\n| literal |','| a \\| b |','| a | b | c | extra |',
    '| [guia][ref] |','| [guia](https://example.org) |','| x | **aberto','| a | <script>',
    '| \t |','| a\r\n','| a\0','| a\ufeff','|'.repeat(131072)]){
    assert.equal(streamTable(start.text+suffix,views,start),undefined,suffix)
  }
  for(const columns of [[],[4],new Array(65).fill(0)])assert.equal(logic().stream_table_rows('|',columns),undefined)
  const full=streamTable(header+'|\n'.repeat(2000),views)
  assert.ok(full)
  assert.equal(streamTable(full.text+'|\n'.repeat(100),views,full),undefined)
})

test('Cada prefixo de tabela, com UTF-16, links tardios e código, equivale ao GFM',async()=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,ws:false,watch:null},
    optimizeDeps:{noDiscovery:true}})
  try{
    const {Formatted,Text}=await vite.ssrLoadModule('/src/chat/Transcript.tsx')
    const prefix=header+row+'\n'
    const tail='| 🧭 | *ação* e `a<b` | 100 |\n| | 🚀 | **42** |'
    let previous=streamTable(prefix,views)
    for(const suffix of [...Array.from({length:tail.length+1},(_,i)=>tail.slice(0,i)),
      '| [guia](https://example.org) |','| [manual][ref] |\n\n[ref]: https://example.org',
      '| [ruim](javascript:alert) |','| a \\| b |','| texto |\n\n~~~js\nconst n=1\n~~~',
      '| `a|b` |','| x | y | z | extra |','| x | y | z |  ','| \ud800 | B | C |\n| \udfff']){
      const text=prefix+suffix
      const expected=renderToStaticMarkup(createElement(Text,{text}))
      assert.equal(renderToStaticMarkup(createElement(Formatted,{text,stream:true,locale:'pt'})),expected,suffix)
      const table=streamTable(text,views,previous)
      if((tail.startsWith(suffix) && !suffix.includes('*')) || suffix===tail)assert.ok(table,suffix)
      if(table){
        assert.ok(expected.includes('<tbody>'+renderToStaticMarkup(table.rows)+'</tbody>'),suffix)
        previous=table
      }
    }
  }finally{await vite.close()}
})
