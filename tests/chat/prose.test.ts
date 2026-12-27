import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
import {logic} from '../../src/platform/logic.ts'
import {streamBlocks} from '../../src/chat/streamMarkdown.ts'

const common=[
  'Minha resposta.',
  'Olá, mundo! 🚀\n\n— Como foi?\n\n— Muito bem!',
  '日本語\n한글\nΕλληνικά\n\nTexto 🧭 e **ação**.\n',
  '# Começo\n\n## Segunda parte\n\n### Título\n\nTexto com **peso** e *ênfase*.',
  '- **Item** um\n- Teste com `cargo test`\n- Exemplo três',
  '1. Passo\n2. Item dois\n3. Mais uma linha\n\nMuito bem!',
  'Plano\n\n- Um\n- Dois\n\n## Feito\n\nOlá **mundo**.',
  '# 🚀\n## Evolução\nPrimeiro dia\nSegundo dia\n\nFim.',
  '- Primeiro\n\n### **Ação**\n- Outro\n- Último com `código`',
  '## Plano\n1. Testar\n2. Conferir\n\n## Fim',
  'Ação e reação\nfrase seguinte',
  'A `<tag name="oi">` e `a*b` em texto normal',
  'Palavra \ud800 isolada e um astral 🐈 seguido de **destaque**.',
]

const documents=[
  '| Nome | Valor |\n| --- | --- |\n| Ação | 42 |',
  '| Qual? | *Unidade* | Preço |\n| :--- | :---: | ---: |\n| 🚀 | kg | **3** |\n| Café | `L` | 10 |',
  '| Título |\n| --- |',
  '> Nota sobre o [projeto](https://example.org/a-b.c) com **destaque**.',
  'Texto [outra aba](http://example.com) e *ênfase*.',
  '🚲 [ação 🧭](https://example.org/guia?page=12) e [日本語](http://example.org?q=a.b&lang=pt_BR&next=/a-b) **fim**.',
  '| Site |\n| --- |\n| [🚀](https://example.org/?id=1&id=2) |',
  '~~~js\nconst raw = "<b>&</b>";\n~~~',
  '```rs\nfn main() {\n    println!("Olá");\n}\n```',
  '~~~\nação 🚀\n~~~',
  '## Exemplo\n\n> Nota\n\n- A\n- B\n\n~~~sql\nselect 1;\n~~~\n\nFim',
  '## Trecho\n~~~rs\n# literal\n~~~\n\n## Valores\n| Nome |\n| --- |\n| 🚀 |',
]
const uncertain=[
  '![](/x)','![a](https://example.org)','[texto](javascript:alert(1))',
  '[x](data:text/html,test)','[x](https://user:pass@example.org)','[x](https://example.org/a b)',
  '[**a**](https://example.org)','[x](https://ex.com "título")','[x](https://ex.com/a\\b)',
  '[x](https://ex.com?q=a&amp;b=c)','[x](https://ex.com?q=a&#38;b=c)','[x](https://ex.com?q=a\\&b=c)',
  '[x](https://ex.com?q=olá)','[x](https://ex.com?q=a%20b)','[x](https://ex.com?q=a#fim)',
  '[x](https://ex.com?q=)','[x](https://ex.com?q=a=b)','[x](https://ex.com?q=a&)',
  '[x](https://ex.com?q=a&&b=c)','[x](https://ex.com?=a)','[x](https://user@example.org?q=a)',
  '~~~js\na\n~~~\nnovo','~~~js\n~~~\nx\n~~~','~~~js\nsem fim','~~~js\n\nsaída\n~~~',
  '| a | b |\n| --- |\n| a |','| a |\n| --- |\n| a | b |','| a |\n| --- |\n| a \\| b |',
  '> # Título','> - item','>  nota\n> sobre','> > aninhado',
]

test('O leitor de histórico só aceita estruturas completas e destinos de links inequívocos',()=>{
  for(const text of [...documents,documents.join('\n\n')])assert.ok(logic().document_plan(text)?.length,text)
  for(const text of uncertain)assert.equal(logic().document_plan(text),undefined,text)
})

test('O plano Rust formata prosa, títulos e listas comuns sem recorrer à conversão completa',()=>{
  for(const text of common)assert.ok(logic().prose_plan(text)?.length,text)
})

test('Um construto duvidoso delega o bloco inteiro ao Markdown completo',()=>{
  for(const text of [
    '[um](https://example.org)', 'www.Example.org', 'WWW.example.org', 'e@ex.org', 'https://example.org',
    '<div>texto</div>', 'a\0b','[x][r]\n\n[r]: /url','A\n===', '~~~rust\nfn main(){}\n~~~',
    '    código', '3. texto','- item\n  - filho','- uma\n\n- duas','A | B\n---|---\n1 | 2',
    'A **sem fim', 'a &gt; b','um\r\ndois','> citação','---','***','título\n---','\ufeffinício',
    'a **b *c* d**','teste  \nfim','- [x] feito','_ênfase_','a \\* b','### fim ###',
    '# Início\n## Parcial **','## Item\n- item\n  - filho','# A\nB\n---','## Fim ##\nTexto'
  ])assert.equal(logic().prose_plan(text),undefined,text)
  assert.ok(logic().prose_plan('Após a falha')?.length)
})

test('Cabeçalhos separam apenas prefixos autônomos, mesmo com cercas e links tardios',()=>{
  const section=documents.join('\n\n')
  const prefix=Array.from({length:6},()=>section).join('\n\n')
  const next='\n\n## Capítulo 👋\n\nTexto'
  const text=prefix+next
  const blocks=streamBlocks([text])
  assert.ok(blocks.length>1)
  assert.equal(blocks.join('\n\n'),text)
  for(const start of ['[veja][link]\n\n','<div>\n\n','~~~rs\n','    trecho\n\n','> Citação [ref]\n\n']){
    const input=start+text+'\n\n[link]: /project'
    assert.deepEqual(streamBlocks([input]),[input])
  }
  for(const tail of ['#', '####### erro','##sem espaço','  # Mais','- # Item']){
    const input='> '+'🚀'.repeat(1300)+'\n\n'+tail
    assert.deepEqual(streamBlocks([input]),[input])
  }
})

test('Estrutura completa, texto e escapes coincidem com a renderização GFM de referência',async()=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,ws:false,watch:null},optimizeDeps:{noDiscovery:true}})
  try {
    const {Formatted,Text}=await vite.ssrLoadModule('/src/chat/Transcript.tsx')
    const quote='> Resumo **completo** de ação 🐈. '+ 'Mais detalhes. '.repeat(74).trim()
    const giant=(quote+'\n\n- Um\n- Dois\n\nConfira o [guia](https://example.org).\n\n').repeat(120)+
      'Referência [final][ref].\n\n[ref]: https://example.org'
    const pages=streamBlocks([giant])
    assert.ok(giant.length>131072 && pages.length>10)
    const reference=renderToStaticMarkup(createElement(Text,{text:giant}))
    for(const stream of [true,false]){
      const html=pages.map(text=>renderToStaticMarkup(createElement(Formatted,{text,stream}))).join('\n')
      assert.equal(html,reference)
    }
    const long=(documents.join('\n\n')+'\n\n').repeat(7)+'## Final'
    for(const suffix of ['','\n\n[ref]: /link','\n\n*item incompleto','\n\n- item\n\n- próximo','\n\n~~~js\n<script>']){
      const text=long+suffix
      const parts=streamBlocks([text])
      assert.ok(parts.length>1)
      assert.equal(parts.map(text=>renderToStaticMarkup(createElement(Formatted,{text,stream:true}))).join('\n'),
        renderToStaticMarkup(createElement(Text,{text})))
    }
    const {prose}=await vite.ssrLoadModule('/src/chat/prose.ts')
    for(const text of common){
      const nodes=prose(text)
      assert.ok(nodes?.length)
      assert.equal(renderToStaticMarkup(nodes),renderToStaticMarkup(createElement(Text,{text})),text)
    }
    for(const text of [...common,...documents,...uncertain,documents.join('\n\n'),'Item **um** e *dois* com `x & y`.','<script>teste</script>','`</script>`','<https://example.org>','**x** e **y**\n\nAção']){
      const expected=renderToStaticMarkup(createElement(Text,{text}))
      assert.equal(renderToStaticMarkup(createElement(Formatted,{text})),expected,text)
      assert.equal(renderToStaticMarkup(createElement(Formatted,{text,stream:true})),expected,text)
    }
  }finally{await vite.close()}
})
