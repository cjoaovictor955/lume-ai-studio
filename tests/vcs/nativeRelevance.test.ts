import {test} from 'node:test'
import assert from 'node:assert/strict'
import {passageRanker} from '../../src/vcs/relevance.ts'
import {rank} from '../../native/modules.ts'
import {foldLatin,rankByScore} from '../../src/platform/native.ts'
import {fold} from '../../src/history/versions.ts'
import {passages} from '../../src/vcs/extensions.ts'

test('Normalização rápida respeita a regra Unicode nas 256 entradas latinas e recua sem truncar',()=>{
  for(let i=0;i<256;i++){
    const sample='Projeto '+String.fromCharCode(i)+' AVALIAÇÃO'
    const expected=fold(sample)
    assert.equal(foldLatin(sample),/^[\x00-\x7f]+$/.test(expected)?expected:undefined)
  }
  for(const text of ['a\u0301','Æ','Ø','Alfa — β','🚀','á'.repeat(32769),'A'.repeat(65537)])
    assert.equal(foldLatin(text),undefined)
  assert.equal(foldLatin('É'.repeat(32768)),'e'.repeat(32768))
  assert.equal(foldLatin('AÇÃO'),'acao')
})

test('O VCS encontra a frase completa no fim do arquivo e preserva o texto original',async()=>{
  const filler='Cadastro de clientes, consulta de endereços e segurança operacional. '
  const ending='REVISÃO de SEGURANÇA do projeto 東京'
  const input=new Blob([filler.repeat(17000),ending])
  const signal=new AbortController().signal
  const hits=await passages(input,'revisão segurança',signal,true)
  assert.equal(hits.length,4)
  assert.ok(hits[0].endsWith(ending))
  assert.deepEqual(await passages(input,'devolução',signal,true),[])
})

test('Rust rejeita contagens, tamanhos e tabelas de termos inválidos sem tocar no próximo ranking',()=>{
  const wasm=new WebAssembly.Instance(new WebAssembly.Module(Buffer.from(rank,'base64'))).exports
  const {passage,capacity,INPUT,memory,fold_latin}=wasm
  assert.ok(typeof passage==='function' && typeof capacity==='function' && typeof fold_latin==='function')
  assert.ok(INPUT instanceof WebAssembly.Global && memory instanceof WebAssembly.Memory)
  const input=new Uint8Array(memory.buffer,Number(INPUT.value),capacity())
  input.set([0xc3,0x80])
  assert.equal(fold_latin(1),0)
  assert.equal(fold_latin(capacity()+1),0)
  assert.equal(fold_latin(-1),0)
  input.set(new TextEncoder().encode('aa bb de aa de bb'))
  assert.equal(passage(9,17,2),2.25)
  assert.equal(passage(9,17,0),-1)
  assert.equal(passage(9,17,25),-1)
  assert.equal(passage(9,17,4),-1)
  assert.equal(passage(8,17,2),-1)
  assert.equal(passage(9,8,2),-1)
  assert.equal(passage(9,capacity()+1,2),-1)
  assert.equal(passage(-1,-1,2),-1)
  assert.equal(passage(9,17,2),2.25)
})

test('VCS conserva as pontuações com frases, colisões, hífens, unicode e mudança de consulta',()=>{
  for(const exact of [true,false]){
    const terms=['o de','de da','áudio de vídeo','ai ia','foo_bar a- --b','别的 文字','ab cb aa ba',
      Array.from({length:24},(_,i)=>'term'+i).join(' ')]
    const pieces=['', 'áudio de vídeo','ÁUDIO ÁUDIO -__ a vídeo','áudio os de uma boa vídeo','áudio-1 vídeo_',
      'ai_ ia ia', 'de para da','__ -a --b foo_bar a- --b','ab ac cb aa ba','😍 áudio de vídeo','é別 日本 文字']
    for(const query of terms){
      const fast=passageRanker(query,exact)
      const slow=passageRanker(query,exact,false)
      for(const piece of [...pieces,query,query.padEnd(66000)]){
        const text=piece.padStart(580,' ')
        assert.equal(fast.rank(text),slow.rank(text))
        assert.deepEqual([...rankByScore(Uint8Array.of(2,5,3))],[1,2,0])
      }
    }
  }
})
