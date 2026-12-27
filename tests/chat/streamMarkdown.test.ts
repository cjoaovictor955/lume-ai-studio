import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
import {newAnswer} from '../../src/chat/chat.ts'
import {markdownParts} from '../../src/chat/streamActivity.ts'
import {compactFence,sampleMarkdown} from '../../src/chat/streamMarkdown.ts'

const dense='Linha 🚀 漢字\n\n'.repeat(800)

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
  assert.equal(blocked.mock.callCount(),1)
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

test('Código literal preserva texto, idioma, controles e escapes durante e após a resposta',async()=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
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
