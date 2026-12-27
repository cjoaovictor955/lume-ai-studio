import {test} from 'node:test'
import assert from 'node:assert/strict'
import {passageRanker} from '../../src/vcs/relevance.ts'
import {scanDocument} from '../../src/vcs/scan.ts'

const encoder=new TextEncoder()
const signal=new AbortController().signal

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
