import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
import {streamItems} from '../../src/chat/prose.ts'

test('Listas e citações reusam só itens completos com o mesmo prefixo',()=>{
  for(const mark of ['-','+','*','1.','1)','>']){
    const gap=mark==='>'?'\n\n':'\n'
    const prefix=(mark+' Texto com 🐈 e **ação**.'+gap).repeat(24)
    const first=streamItems(prefix+mark+' Texto')
    assert.ok(first)
    assert.equal(first.units,prefix.length)
    const second=streamItems(first.text+' alterado'+gap+mark+' fim',first)
    assert.ok(second)
    assert.equal(second.items[46],first.items[46])
    assert.notEqual(second.items[48],first.items[48])
    for(const text of [prefix,first.text,second.text.replace('Texto','Outra'),prefix+mark+' 🧭']){
      const edited=streamItems(text,second)
      assert.ok(edited)
      assert.equal(renderToStaticMarkup(edited.content),renderToStaticMarkup(streamItems(text)?.content))
    }
    const closed=streamItems(prefix,first)
    assert.ok(closed)
    assert.equal(closed.items[46],first.items[46])
    for(const suffix of ['[manual][doc]\n\n[doc]: /ref','[a](https://example.org)','**aberto',
      '<script>', '~~~js','- filho','> outra','\t','T\r','x\0','\ufeff']){
      assert.equal(streamItems(prefix+mark+' '+suffix,first),undefined,suffix)
    }
  }
  const full=streamItems('- x\n'.repeat(4096))
  assert.ok(full)
  assert.equal(streamItems(full.text+'- y',full),undefined)
  assert.equal(streamItems('- '+'x'.repeat(131071)),undefined)
})

test('Cada atualização, inclusive código parcial e referências tardias, equivale ao GFM',async()=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,ws:false,watch:null},
    optimizeDeps:{noDiscovery:true}})
  try{
    const {Formatted,Text}=await vite.ssrLoadModule('/src/chat/Transcript.tsx')
    for(const [mark,next,gap] of [['-','-','\n'],['1.','10.','\n'],['>','>','\n\n']]){
      const prefix=(mark+' Ação 🧭 '+ 'única. '.repeat(20).trim()+gap).repeat(4)
      const tail=next+' 🐈 *sim* e `a<b`  '+gap+next+' **já**'
      let previous=streamItems(prefix)
      assert.ok(previous)
      for(const suffix of [...Array.from({length:tail.length+1},(_,i)=>tail.slice(0,i)),
        next+' [ver][ref]\n\n[ref]: https://example.org',next+' [x] feito',next+' _ação_',
        next+' www.exemplo.org',next+' ~~~js\nalert(1)\n~~~',next+' <b>ação</b>',
        next+' \ud800ação\udfff',next+' item\n  - filho',next+' a\n\n'+next+' b']){
        const text=prefix+suffix
        const expected=renderToStaticMarkup(createElement(Text,{text}))
        assert.equal(renderToStaticMarkup(createElement(Formatted,{text,stream:true})),expected,suffix)
        const result=streamItems(text,previous)
        if(suffix===tail)assert.ok(result)
        if(result){
          assert.equal(renderToStaticMarkup(result.content),expected,suffix)
          previous=result
        }
      }
    }
  }finally{await vite.close()}
})
