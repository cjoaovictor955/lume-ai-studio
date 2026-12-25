import test from 'node:test'
import assert from 'node:assert/strict'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
import {Search} from 'lucide-react'

test('Comandos e editor de rascunho',async suite=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,ws:false,watch:null},optimizeDeps:{noDiscovery:true}})
  try{
    const {Commands,WritingRoom,findActions}=await vite.ssrLoadModule('/src/ui/Commands.tsx')
    await suite.test('Busca por título e sinônimos, sem acentos e com prioridade para títulos exatos',()=>{
      const rows=['Custo e saldo','Crédito disponível','Crédito'].map(title=>({title,aliases:'créditos orçamento',template:'privado',icon:Search}))
      assert.deepEqual(findActions(rows,'  CREDITO '),[rows[2],rows[1],rows[0]])
      assert.deepEqual(findActions(rows,'orcamento   SALDO'),[rows[0]])
      assert.deepEqual(findActions(rows,'privado'),[])
      assert.deepEqual(findActions(rows,' '),rows)
    })
    await suite.test('Ações de conversa só com histórico e download só no site',()=>{
      const menu=(hasTurns:boolean,native:boolean)=>renderToStaticMarkup(createElement(Commands,{hasTurns,native,suffix:'.test'}))
      const empty=menu(false,false),active=menu(true,true)
      assert.match(empty,/Baixar Lume/)
      assert.doesNotMatch(active,/Baixar Lume/)
      for(const action of ['Nesta conversa','Ramificações','Exportar conversa']){
        assert.ok(!empty.includes(action))
        assert.ok(active.includes(action))
      }
      const selected=active.match(/aria-activedescendant="([^"]+)"/)?.[1]
      assert.ok(selected && active.includes(' id="'+selected+'"'))
      assert.equal(active.match(/aria-selected="true"/g)?.length,1)
    })
    await suite.test('Iniciadores do VCS aparecem sem expor as opções do formulário',()=>{
      const html=renderToStaticMarkup(createElement(Commands,{hasTurns:true,native:false,suffix:'.test',starters:['Explicar {{?Tema|Cinema|Artes}}'] }))
      assert.match(html,/Explicar ‹Tema›/)
      assert.doesNotMatch(html,/Cinema|Artes/)
    })
    await suite.test('O editor preserva quebras de linha e trata o conteúdo como texto',()=>{
      const html=renderToStaticMarkup(createElement(WritingRoom,{value:'Ideia\n</textarea><script>1</script>'}))
      assert.match(html,/Ideia\n&lt;\/textarea&gt;&lt;script&gt;/)
      assert.doesNotMatch(html,/<script>|type="submit"/)
      assert.match(html,/Voltar ao chat/)
    })
  }finally{await vite.close()}
})
