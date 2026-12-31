import {test} from 'node:test'
import assert from 'node:assert/strict'
import {passageRanker} from '../../src/vcs/relevance.ts'
import {scanDocument} from '../../src/vcs/scan.ts'

const encoder=new TextEncoder()
const signal=new AbortController().signal

test('Trechos curtos de PDF e finais de arquivo mantêm palavras, partes e frases em Rust',()=>{
  const queries=['de da','café','café ação','ação taxa meta','aa aaaa','nota_2 a-b','pro pós']
  const samples=['de da', '“café” e ação', 'cafe\u0301 de ação 🚀', 'ßcafé', 'aa-aa aaaaa', 'ação taxa',
    'cafeteria ação', 'Aa AaAa', 'nota_2 a-b', 'pré-pro pós', 'ação metadados taxa','\u0301'.repeat(900)]
  for(const query of queries)for(const wholeOnly of [false,true]){
    const {rankBytes,rank}=passageRanker(query,wholeOnly)
    assert.ok(rankBytes)
    const reference=passageRanker(query,wholeOnly,false)
    for(const sample of samples)for(const size of [0,256,2149,2150,2151,2350,2400]){
      const text=sample.padStart(size)
      const bytes=encoder.encode(text)
      const expected=reference.rank(text)
      const prefix=text.slice(0,2150).replace(/[\uD800-\uDBFF]$/,'')
      assert.deepEqual(rankBytes(bytes),{score:expected,advance:encoder.encode(prefix).length},
        query+' / '+sample+' / '+size)
      assert.equal(rank(text),expected)
    }
    assert.equal(rankBytes(encoder.encode('東京')),undefined)
    assert.equal(rankBytes(Uint8Array.of(0xc3)),undefined)
  }
})

test('Não antecipa o resultado antes de completar parciais, desempatar frases ou passar por Unicode',()=>{
  for(const wholeOnly of [false,true]){
    const query='café ação meta'
    const rank=passageRanker(query,wholeOnly)
    const reference=passageRanker(query,wholeOnly,false)
    for(const text of [
      'café ação '.padEnd(2350),
      'café ação '.padEnd(2300)+'metadados',
      'café ação '.padEnd(2300)+'東京 meta',
      'café ação '.padEnd(2300)+'quebra meta café de ação meta',
      'café ação '.padEnd(2401)+'meta',
    ])assert.equal(rank.rank(text),reference.rank(text))
  }
})

test('A janela UTF-8 conserva os pontos, o avanço e o desempate por expressão',()=>{
  const pieces=['AÇÃO de café', 'transações café', 'co\u0301digo — nota “útil” 🎨', 'de da',
    'a- foo_bar --b', 'az zar', 'termo12 termo4 termo3', 'café ação', 'ação beta café']
  const many=Array.from({length:24},(_,i)=>'termo'+i).join(' ')
  for(const query of ['ação café','ações','código nota','de da','foo_bar --b','azar',many]){
    for(const wholeOnly of [false,true]){
      const {rankBytes}=passageRanker(query,wholeOnly)
      assert.ok(rankBytes)
      const reference=passageRanker(query,wholeOnly,false)
      for(const piece of pieces){
        const left=piece.padEnd(2149)
        const window=left+'🎨'+' '.repeat(248)
        const result=rankBytes(encoder.encode(window+'🚀 '+query))
        assert.deepEqual(result,{advance:encoder.encode(left).length,score:reference.rank(window)},piece+' / '+query)
      }
    }
  }
})

test('A leitura preserva sobreposição, empates e o recuo Unicode em blocos UTF-8 partidos',async()=>{
  const text=Array.from({length:8},(_,i)=>('ação '+i+(i===6?' 東京':' 🎨 nota')).padEnd(2150)).join('')+'ação de café'
  const expected=[text.slice(2150*7),text.slice(0,2400),text.slice(2150,4550),text.slice(4300,6700)]
  for(const bom of ['','\ufeff']){
    const input=encoder.encode(bom+text)
    for(const width of [13,2157,65536]){
      const file=new Blob()
      file.stream=()=>new ReadableStream({start(controller){
        for(let at=0;at<input.length;at+=width)controller.enqueue(input.subarray(at,at+width))
        controller.close()
      }})
      assert.deepEqual(await scanDocument({file,query:'ação café',wholeOnly:true},signal),expected)
    }
  }
})

test('Uma janela com prefixo retido preserva os dois pares UTF-16 mesmo entre leituras',async()=>{
  const prefix='a'.repeat(2149)+'🦋'+'z'.repeat(248)+'🦋'
  const text=prefix+' procura única '+'b'.repeat(68000)
  const data=encoder.encode(text)
  for(const seam of [1,2149,2150,2152,2153,2401,2402,2404,2405]){
    const file=new Blob()
    file.stream=()=>new ReadableStream({start(c){
      c.enqueue(data.subarray(0,seam))
      c.enqueue(data.subarray(seam))
      c.close()
    }})
    const hits=await scanDocument({file,query:'procura única',wholeOnly:true},signal)
    assert.deepEqual(hits,[text.slice(2149,4549)])
  }
})
