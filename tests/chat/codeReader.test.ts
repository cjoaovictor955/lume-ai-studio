import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
import {logic} from '../../src/platform/logic.ts'

test('O índice do leitor preserva linhas vazias, CRLF, UTF-16 e o LF final do Markdown',()=>{
  const {code_pages,code_matches,code_match_index,code_match_at}=logic()
  for(const text of ['', '\n', '\n\n', 'a\nb\n\nc', '🚀\r\n\r\n', 'İΣ\nAção\nİx\nX\n', '\ud800\n\udfff\n�',
    'const 🚀 = "ΔΣ";\n\nxXx\nAÇÃO\n'.repeat(121)+'fim\n\n']){
    const lines=text.replace(/\n$/,'').split('\n')
    for(const size of [1,2,3,120,128]){
      const pages=code_pages(text,size)
      assert.equal(pages[0],lines.length)
      assert.equal(pages.length,1+Math.ceil(lines.length/size))
      const restored=[]
      for(let page=1;page<pages.length;page++){
        const chunk=text.slice(pages[page],pages[page+1])
        restored.push(...chunk.replace(/\n$/,'').split('\n'))
      }
      assert.deepEqual(restored,lines)
      for(const query of ['','  ',' ação ', 'x','XX','x\nX','🚀','δς','i\u0307','\ud800','\udfff','�','fim']){
        const term=query.trim().toLowerCase()
        const matches=lines.flatMap((line,i)=>term&&line.toLowerCase().includes(term)?[i]:[])
        assert.deepEqual([...code_matches(text,size,pages,query)],matches)
        const index=code_match_index(text,size,pages,query)
        assert.equal(index[0],matches.length)
        assert.deepEqual(matches.map((_,i)=>code_match_at(index,i)),matches)
        assert.equal(code_match_at(index,matches.length),undefined)
      }
    }
  }
})

test('A navegação salta entre blocos, preserva resultados esparsos e compacta buscas densas',()=>{
  const {code_pages,code_match_index,code_match_at}=logic()
  const lines:string[]=Array.from({length:40001},(_,i)=>i%3===2||i>=128&&i<4096?'':'let x = "let"')
  lines[0]='let início'
  lines[40000]='let fim'
  const text=lines.join('\r\n')+'\n'
  const expected=lines.flatMap((line,i)=>line?[i]:[])
  for(const size of [127,128,40001]){
    const pages=code_pages(text,size)
    const sparse=code_match_index(text,size,pages,'fim')
    assert.equal(sparse[0],1)
    assert.equal(code_match_at(sparse,0),40000)
    assert.ok(sparse.byteLength<=8)
    const index=code_match_index(text,size,pages,'let')
    assert.equal(index[0],expected.length)
    assert.ok(index.byteLength<expected.length*4/10)
    for(let i=expected.length-1;i>=0;i--)assert.equal(code_match_at(index,i),expected[i])
  }
})

test('A busca encontra a última linha e não duplica linhas com várias ocorrências',()=>{
  const text='let a=1\n'.repeat(40000)+'AÇãO e ação\n'
  const {code_pages,code_matches}=logic()
  const pages=code_pages(text,128)
  assert.equal(pages[0],40001)
  assert.deepEqual([...code_matches(text,128,pages,'aç')],[40000])
  const hits=code_matches(text,128,pages,'let')
  assert.equal(hits.length,40000)
  assert.equal(hits.at(-1),39999)
  assert.deepEqual([...code_matches(text,128,pages,'sem resultado')],[])
})

test('O leitor mantém busca, sintaxe e cópia integral sem montar milhares de linhas',async()=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,ws:false,watch:null},optimizeDeps:{noDiscovery:true}})
  try {
    const {CodeReader}=await vite.ssrLoadModule('/src/chat/CodeReader.tsx')
    const minified='const x=['+'1,'.repeat(90000)+'98765]\n'
    const single=renderToStaticMarkup(createElement(CodeReader,{name:'js',text:minified,close:()=>{}}))
    assert.match(single,/class="syntax-keyword">const/)
    assert.ok((single.match(/class="syntax-number"/g)?.length??0)<100)
    assert.ok(single.includes('98765]'))
    for(const n of [3,10000,40000]){
      const text='let a=1\n'.repeat(n)+'<script>🚀</script>\n'
      const html=renderToStaticMarkup(createElement(CodeReader,{name:'ts',text,close:()=>{}}))
      assert.ok(html.includes((n+1)+' linhas'))
      assert.match(html,/aria-label="Buscar no código"/)
      assert.match(html,/aria-label="Copiar código"/)
      assert.match(html,/class="syntax-keyword">let/)
      assert.doesNotMatch(html,/<script>/)
      const rows=html.match(/data-line="/g)?.length??0
      if(n===3){
        assert.equal(rows,4)
        assert.match(html,/&lt;script&gt;🚀&lt;\/script&gt;/)
      } else {
        assert.ok(rows>0&&rows<=200)
        assert.match(html,/aria-label="Próxima página"/)
      }
    }
  } finally {await vite.close()}
})
