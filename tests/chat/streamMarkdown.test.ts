import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import Markdown from 'react-markdown'
import gfm from 'remark-gfm'
import {createServer} from 'vite'
import {newAnswer} from '../../src/chat/chat.ts'
import {ensureLogic} from '../../src/platform/logic.ts'
import {markdownParts} from '../../src/chat/streamActivity.ts'
import {compactFence,sampleMarkdown,sampleReply,streamBlocks} from '../../src/chat/streamMarkdown.ts'

const dense='Linha 🚀 漢字\n\n'.repeat(800)

// Only the separate dense scanner is optional and lazy. Initialize the
// shared runtime before instrumenting its WebAssembly constructors.
ensureLogic()

test('Rust e TypeScript mantêm as mesmas fronteiras UTF-16 em linhas densas',t=>{
  const instances=t.mock.method(WebAssembly,'Instance')
  for(const text of ['oi',dense.slice(0,8191),dense.repeat(15),'x'.repeat(10000)+'\n\nFim'])
    assert.deepEqual(sampleMarkdown(text).blocks,markdownParts(text))
  assert.equal(instances.mock.callCount(),0)
  const first=sampleMarkdown(dense)
  for(const line of ['> a','-','+ x','*\tx','12345. x','1)','1)xx','\t','    x','a<b',
    '~~~ts','```js`','````','~~~foo\n```\n~~~','ĊļŠž','\ud800','\udfff']){
    for(const close of ['','   ~~~~ \t','  `````\t','    `````']){
      const text=dense+line+'\n\n'+dense+close+'\n\n'+dense
      assert.deepEqual(sampleMarkdown(text).blocks,markdownParts(text))
    }
  }
  for(const n of [8192,131072,131073]){
    const text=dense.repeat(14).slice(0,n)
    assert.deepEqual(sampleMarkdown(text).blocks,markdownParts(text))
  }
  assert.deepEqual(first.blocks,markdownParts(dense))
  assert.equal(instances.mock.callCount(),1)
})

test('Sem WebAssembly o mesmo fluxo mantém os cortes sem repetir a compilação',async t=>{
  const blocked=t.mock.method(WebAssembly,'Module',function(){throw new WebAssembly.CompileError('blocked')})
  const path='../../src/chat/streamMarkdown.ts?blocked'
  const fallback:typeof import('../../src/chat/streamMarkdown.ts')=await import(path)
  for(const text of [dense,dense+'~~~\n'+dense,dense.repeat(2)])
    assert.deepEqual(fallback.sampleMarkdown(text).blocks,markdownParts(text))
  let sample=fallback.sampleMarkdown('linha\n'.repeat(1600))
  for(const extra of ['\n~~~\n',dense,'~~~\n\nFim','\n> [id]: /ref']){
    const text=sample.text+extra
    sample=fallback.sampleMarkdown(text,sample)
    assert.deepEqual(sample.blocks,markdownParts(text))
  }
  assert.equal(blocked.mock.callCount(),1)
})

test('A continuação envia somente linhas novas ou incompletas ao mesmo módulo Rust',async t=>{
  const calls:number[]=[]
  const Instance=WebAssembly.Instance
  t.mock.method(WebAssembly,'Instance',class {
    exports:WebAssembly.Exports
    constructor(module:WebAssembly.Module){
      const wasm=new Instance(module).exports
      const run=wasm.run
      if(typeof run!=='function')assert.fail('Missing Markdown scanner')
      this.exports={...wasm,run:(count:number,...args:number[])=>{
        calls.push(count)
        return run(count,...args)
      }}
    }
  })
  const path='../../src/chat/streamMarkdown.ts?stream'
  const {sampleMarkdown}:typeof import('../../src/chat/streamMarkdown.ts')=await import(path)
  const first='Exemplo\n\nCódigo\n\n~~~~md\n'+dense
  let sample=sampleMarkdown(first)
  for(const extra of ['~~~~','\n','\n','🚀','\n'+dense]){
    sample=sampleMarkdown(sample.text+extra,sample)
    assert.deepEqual(sample.blocks,markdownParts(sample.text))
  }
  assert.equal(calls[0],first.length)
  assert.ok(calls.slice(1).reduce((sum,n)=>sum+n,0)<dense.length+128)
  const long='| 🚀 | b |\n'.repeat(1000)
  const head='Tabela\n\n'
  sample=sampleMarkdown(head+long)
  const start=calls.length
  for(let i=0;i<15;i++){
    sample=sampleMarkdown(sample.text+long,sample)
    assert.deepEqual(sample.blocks,markdownParts(sample.text))
  }
  const end=sample.text+'\nFim'
  assert.deepEqual(sampleMarkdown(end,sample).blocks,markdownParts(end))
  assert.equal(calls.length-start,16)
  assert.ok(calls.slice(start).every(n=>n<=long.length+32))
  const before=calls.length
  for(let i=0;i<5;i++)sample=sampleMarkdown(sample.text+'x'.repeat(4096),sample)
  assert.ok(calls.slice(before).reduce((sum,n)=>sum+n,0)<128)
  const final=sample.text+'\n\nFim'
  assert.deepEqual(sampleMarkdown(final,sample).blocks,markdownParts(final))
})

test('O primeiro corte de uma continuação pode preceder um buffer cheio de blocos',()=>{
  const row='| preço | 🌱 |\n'
  const first=sampleMarkdown('Tabela\n\n'+row.repeat(800))
  const body=('x'.repeat(1800)+'\n\n').repeat(74)
  for(const size of [131071,131072,131073]){
    // The last row was pending. Its blank line immediately seals the table.
    const text=first.text+'\n'+body.slice(0,size-row.length-4)+'\n\nF'
    const next=sampleMarkdown(text,first)
    assert.deepEqual(next.blocks,markdownParts(text))
    assert.equal(next.blocks.join('\n\n'),text)
  }
})

test('A primeira linha em branco e referências globais invalidam o atalho de bloco único',()=>{
  const line='⛵ Veja [manual][id] e o guia.\n'.repeat(320)
  for(const head of ['', '[id]: /inicio\n']){
    let sample=sampleMarkdown(head+line)
    for(const extra of ['x','\n','\n','Fim',line,'\n','> - ','[','id]: /ref']){
      const text=sample.text+extra
      sample=sampleMarkdown(text,sample)
      assert.deepEqual(sample.blocks,markdownParts(text))
    }
    const edit=line+'\nParágrafo novo.\n\n'+line
    assert.deepEqual(sampleMarkdown(edit,sample).blocks,markdownParts(edit))
  }
})

test('Cursores independentes mantêm cercas, tabelas, contêineres e links tardios',()=>{
  const table='| nome | preço |\n'.repeat(540)
  const lines=['~~~~ts\n'+dense,'````txt\n'+dense,table,'> '+dense,'<p>\n'+dense]
  const prefix='Veja [aqui][doc].\n\n'+dense
  const samples=lines.map(line=>sampleMarkdown(prefix+line))
  for(const extra of ['\n','   ~~~','~~ \t','\n','\n','`````','\n\n','\ud83d','\ude80',dense,'\n1) ','[doc',']: /a']){
    for(const [i,prev] of samples.entries()){
      const text=prev.text+extra
      samples[i]=sampleMarkdown(text,prev)
      assert.deepEqual(samples[i].blocks,markdownParts(text))
      const edited=text.replace(lines[i],'Um parágrafo\n\n'+dense)
      assert.deepEqual(sampleMarkdown(edited,prev).blocks,markdownParts(edited))
    }
  }
})

test('Novos trechos, trocas de versão e referências tardias equivalem à leitura integral',()=>{
  const prefix='Veja [manual][ref].\n\n'+dense
  const middle='~~~~md\n~~~js\n'+dense+'~~~\n~~~~~\n\n'
  for(const step of [37,1811,8192]){
    let sample=sampleMarkdown('')
    const full=prefix+middle+dense+'Fim'
    for(let end=step;end<full.length;end+=step){
      const text=full.slice(0,end)
      sample=sampleMarkdown(text,sample)
      assert.deepEqual(sample.blocks,markdownParts(text))
    }
    for(const next of [full,full.slice(0,-2),'!'+full,full,'',prefix]){
      sample=sampleMarkdown(next,sample)
      assert.deepEqual(sample.blocks,markdownParts(next))
    }
    for(const extra of ['\r','[','[^','> - [ref]: https://example.org','1) [ref]: /ref']){
      const text=prefix+extra
      assert.deepEqual(sampleMarkdown(text,sample).blocks,[text])
    }
  }
})

test('O BOM inicial não solta o corpo da cerca e um BOM interno continua literal após editar',()=>{
  const line='🌎'.repeat(900)
  const render=(text:string)=>renderToStaticMarkup(createElement(Markdown,{remarkPlugins:[gfm],children:text}))
  const code='\ufeff~~~js\n'+line+'\n\n**literal**\n~~~'
  const heading=line+'\n\n### título'
  const literal=line+'\n\n\ufeff### título'
  let frame=sampleReply('')
  for(const text of [code,heading,literal,heading,code.slice(0,-3),code]){
    frame=sampleReply(text,frame)
    const html=frame.display.map(render).join('\n')
    assert.equal(html.includes('<strong>'),false)
    assert.equal(html.includes('<h3>'),text===heading)
    assert.equal(html,render(text))
    assert.deepEqual(frame.sample.blocks,markdownParts(text))
  }
})

test('Código literal preserva texto, idioma, controles e escapes durante e após a resposta',async()=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,ws:false,watch:null},optimizeDeps:{noDiscovery:true}})
  try {
    const {default:Exchange,Text}=await vite.ssrLoadModule('/src/chat/Transcript.tsx')
    const body='\tconst label = "<script>ação 🚀</script>"\n\n'.repeat(110)
    const simple=['```ts\n'+body,'Exemplo **novo**\n\n~~~html\n'+body+'fim',
      '````md\n'+body+'```\n````\n','~~~\n'+body+'~~~ \t','~~~js meta\n'+body+'~~~\n']
    const ambiguous=['  ~~~\n'+body,'~~~\n'+body+'   ~~~','~~~\n'+body+'~~~\n\n- item',
      '~~~\n'+body+'\r\n','~~~\n'+body+'\0','~~~\n'+body+'~~~\n```\nmais\n```']
    for(const text of [...simple,...ambiguous]){
      assert.equal(!!compactFence(text),simple.includes(text))
      const expected=renderToStaticMarkup(createElement(Text,{text}))
      const turn={answer:{...newAnswer('gpt-5.4-mini'),text},prompt:{role:'user',text:'Pergunta'}}
      for(const start of [0,undefined]){
        const html=renderToStaticMarkup(createElement(Exchange,{turn,start,preview:()=>{}}))
        assert.ok(html.includes(expected))
        assert.ok(html.includes('aria-busy="'+(start!==undefined)+'"'))
        assert.match(html,/aria-label="Copiar código"/)
        assert.doesNotMatch(html,/<script>/)
      }
    }
  } finally {await vite.close()}
})

test('A cerca compacta preserva unidades UTF-16, inclusive em delimitadores parciais',()=>{
  const header='A'+'🐈'.repeat(256)+'\n\n~~~~js\n'
  const code='x\ud800\n\n'.repeat(1100)+'~~~\n\udfff'
  const fence=compactFence(header+code+'\n~~~~ \t\n')
  assert.ok(fence)
  assert.equal(fence.source,header)
  const node={type:'code' as const,value:''}
  fence.restore()({type:'root',children:[node]})
  assert.equal(node.value,code)
  assert.throws(()=>fence.restore()({type:'root',children:[]}),/Expected fenced code/)
  assert.equal(compactFence('A'+header+code),undefined)
  assert.equal(compactFence(header+code+'\n~~~~~'),undefined)
})

test('Seções validadas mantêm os mesmos cortes após cada trecho, edição e referência tardia',()=>{
  const section='## Seção 🐈\n\n'+('> Nota com **destaque** e ação.\n\n').repeat(65)
  const body=section.repeat(9)+'## Última\n\n[ref][id]'
  let last=sampleReply('')
  function check(text:string){
    last=sampleReply(text,last)
    assert.deepEqual(last.display,streamBlocks(sampleMarkdown(text).blocks))
    assert.equal(last.display.join('\n\n'),text)
  }
  for(let i=0;i<body.length;i+=137)check(body.slice(0,i))
  check(body)
  assert.ok(last.display.length>4)
  check(body+'\n\n[id]: /guia')
  check(body.replace('Nota','[item][id]')+'\n\n[id]: /guia')
  assert.equal(last.display.length,1)
  check(section+'## A')
  check(section+'## A\n\n'+dense.repeat(14))
  check(dense+'\n\n[ref]: /nova')
})

test('Seções gigantes preservam limites, edições e referências entre janelas Rust',()=>{
  const first='Introdução. '.repeat(178).trim()+'\n\n'
  const section='## Parte 🐈\n\n> '+ 'ação e **itens**. '.repeat(110).trim()+'\n\n'
  const text=first+section.repeat(146)+'Fim.'
  let sample=sampleReply('')
  for(const at of [8191,32768,131071,131072,131073,245689,text.length]){
    const next=text.slice(0,at)
    sample=sampleReply(next,sample)
    assert.equal(sample.display.join('\n\n'),next)
    assert.deepEqual(sample.display,streamBlocks(sampleMarkdown(next).blocks))
  }
  assert.ok(sample.display.length>80)
  assert.ok(sample.display.every(part=>part.length<8192))
  const changed=text.replace('ação','[ação][ref]')+'\n\n[ref]: /guia'
  const updated=sampleReply(changed,sample)
  // The independent introduction remains valid. The edited quote and
  // the remote definition must be passed to the same GFM invocation.
  assert.deepEqual(updated.display,[first.slice(0,-2),changed.slice(first.length)])
  const leading='[início][ref]\n\n'+changed
  assert.deepEqual(sampleReply(leading,updated).display,[leading])
  assert.deepEqual(sampleReply('> Novo\n\ntexto',updated).display,['> Novo\n\ntexto'])
  const loose='- começa\n\n'+('- continua\n\n').repeat(12200)+'- termina'
  for(const input of [loose,'~~~md\n'+text,'<div>\n'+text]){
    assert.deepEqual(streamBlocks([input]),[input])
  }
})

test('Retomar seções mantém o novo prefixo e limita os cortes ao trecho aberto',()=>{
  const section='## Seção 🧭\n\n> '+'ação e **texto**. '.repeat(120).trim()+'\n\n'
  const text=section.repeat(35)+'## Última\n\n> final'
  const previous=sampleReply(text)
  assert.ok(previous.display.length>25)
  for(const next of [text,text+' 🌱',text+'\n\n'+section+'Fim',text.replace('ação','nova')]){
    const current=sampleReply(next,previous)
    assert.deepEqual(current,sampleReply(next))
    assert.equal(current.display.join('\n\n'),next)
  }
  assert.equal(previous.display.join('\n\n'),text)
})
