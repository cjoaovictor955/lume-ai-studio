import assert from 'node:assert/strict'
import test from 'node:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
import {applyEvent,newAnswer,type Answer} from '../../src/chat/chat.ts'
import {markdownInterval,markdownParts,researchLinks} from '../../src/chat/streamActivity.ts'

test('A pesquisa fica num único painel, com a consulta atual, contagens e fontes seguras',async context=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,ws:false,watch:null},optimizeDeps:{noDiscovery:true}})
  try {
    const {default:Exchange,Text}=await vite.ssrLoadModule('/src/chat/Transcript.tsx')
    const render=(answer:Answer,start?:number,justCompleted=false)=>renderToStaticMarkup(createElement(Exchange,{
      turn:{answer,prompt:{role:'user',text:'Pergunta'}},start,justCompleted,preview:()=>{}
    }))
    const blank=newAnswer('gpt-5.4-mini')
    await context.test('Um resumo entregue junto com a resposta abre na conclusão, mas o histórico começa recolhido',()=>{
      const thinking=applyEvent(blank,{type:'summary',delta:'Resumo do modelo'},30)
      const reply=applyEvent(thinking,{type:'text',delta:'Resposta curta'},31)
      const done=applyEvent(reply,{type:'done'},32)
      const current=render(done,undefined,true)
      assert.match(current,/class="reasoning-text"[^>]*>Resumo do modelo</)
      assert.match(current,/Resposta curta/)
      assert.doesNotMatch(current,/data-stream|role="timer"/)
      assert.doesNotMatch(render(done),/reasoning-text|Resumo do modelo/)
      assert.doesNotMatch(render({...done,summary:''},undefined,true),/reasoning-body/)
      const prior={type:'usage' as const,input:10,output:5,reasoning:4}
      const earlier=render({...blank,priorUsage:[prior],usage:{...prior,reasoning:0}})
      assert.match(earlier,/class="reasoning"/)
      assert.doesNotMatch(earlier,/Sem resumo de raciocínio nesta resposta/)
      assert.match(render(thinking,0),/data-stage="reasoning"/)
      assert.match(render(thinking,0),/class="reasoning-text"[^>]*>Resumo do modelo</)
    })
    assert.doesNotMatch(render(blank),/version-arrows/)
    const secondVersion=renderToStaticMarkup(createElement(Exchange,{
      turn:{answer:blank,prompt:{role:'user',text:'Edição'}},turnIndex:11,preview:()=>{},selectVersion:()=>{},
      choices:{prompt:{position:2,count:2,previous:{id:'anterior',index:11,side:'prompt'}}}
    }))
    assert.match(secondVersion,/data-turn-index="11"/)
    assert.match(secondVersion,/Versões da pergunta/)
    assert.match(secondVersion,/2 \/ 2/)
    assert.doesNotMatch(secondVersion,/Versões da resposta/)
    assert.doesNotMatch(render(blank),/web-research/)
    const web=applyEvent(blank,{type:'status',stage:'web'},12)
    const first=applyEvent(web,{type:'search',query:'primeira busca'},15)
    const second=applyEvent(first,{type:'search',query:'consulta recente'},25)
    const answer=applyEvent(second,{type:'source',title:'Artigo citado',url:'https://example.org/',cited:true},36)
    const final=render(answer)
    assert.equal(final.match(/href="https:\/\/example\.org\/"/g)?.length,1)
    assert.match(final,/2 consultas/)
    assert.match(final,/1 fonte/)
    assert.match(final,/Citada/)
    assert.equal(final.match(/consulta recente/g)?.length,1)
    assert.doesNotMatch(final,/role="timer"/)
    const live=render(second,0)
    assert.match(live,/data-fresh="true"/)
    assert.match(live,/data-stream="web"/)
    assert.doesNotMatch(final,/data-fresh|data-stream/)
    assert.match(live,/data-stage="web"/)
    assert.match(live,/role="timer"/)
    assert.match(live,/<summary[^>]*>.*consulta recente.*<\/summary>/)
    const repeat=render(applyEvent(first,{type:'search',query:'primeira busca'},32))
    assert.match(repeat,/2 consultas/)
    assert.equal(repeat.match(/primeira busca/g)?.length,2)
    const duplicate=applyEvent(answer,{type:'source',title:'example.org',url:'https://EXAMPLE.org'},50)
    const invalid=applyEvent(duplicate,{type:'source',title:'Remover',url:'https://user:pass@example.org'},60)
    const html=render(applyEvent(invalid,{type:'source',title:'Remover',url:'javascript:void(0)'},70))
    // Later stream events also advance the elapsed time shown in the footer.
    assert.equal(html.split('</details>')[0],final.split('</details>')[0])
    assert.doesNotMatch(html,/user:pass|javascript:|Remover/)
    const text=render(applyEvent(second,{type:'text',delta:'**Pronto**'},90),0)
    assert.match(text,/data-stage="answer"/)
    assert.match(text,/<strong>Pronto<\/strong>/)
    await context.test('Onda usa duas camadas e respeita o tamanho da tela e a densidade',async()=>{
      const {Wave,waveSize}=await vite.ssrLoadModule('/src/ui/Wave.tsx')
      const wave=renderToStaticMarkup(createElement(Wave,{light:false}))
      assert.equal(wave.match(/<canvas/g)?.length,2)
      assert.equal(waveSize(320,0,3),undefined)
      assert.deepEqual(waveSize(320,110,3),{width:640,height:200})
      assert.deepEqual(waveSize(320,109,3),waveSize(320,110,3))
      assert.deepEqual(waveSize(490,145,2),{width:928,height:290})
    })
    await context.test('Markdown durante o fluxo reproduz links, tabelas e código sem perder conteúdo',()=>{
      const long='Veja **este link** [aqui](https://example.org/).\n\n'.repeat(90)
      const complex='| Coluna |\n| --- |\n| item |\n\n```js\nconst a = 1\n\nconsole.log(a)\n```'
      const message=applyEvent(blank,{type:'text',delta:long+complex},42)
      const rendered=render(message,0)
      const expected=renderToStaticMarkup(createElement(Text,{text:message.text}))
      assert.ok(rendered.includes(expected))
      assert.match(rendered,/<table>/)
    })
    await context.test('Código pode ser dobrado, copiado e quebrado sem alterar o texto. Tabelas aceitam foco.',()=>{
      const text='~~~tsx\nconst label = "<span>Oi</span>"\n~~~\n\n| A | B |\n|---|---|\n|1|2|'
      const html=renderToStaticMarkup(createElement(Text,{text}))
      assert.match(html,/aria-label="Recolher código · tsx"/)
      assert.match(html,/aria-label="Quebrar linhas"/)
      assert.match(html,/aria-label="Copiar código"/)
      assert.match(html,/<code class="language-tsx">const label = &quot;&lt;span&gt;Oi&lt;\/span&gt;&quot;\n<\/code>/)
      assert.match(html,/aria-label="Tabela"[^>]*tabindex="0"/i)
      assert.doesNotMatch(html,/<span>Oi<\/span>/)
    })
    await context.test('Blocos completos mantêm a mesma saída na transmissão e ao final, inclusive cercas aninhadas',()=>{
      const body='Veja [mais](https://example.org/) e **teste**.\n\n'.repeat(28)
      const snippet='~~~~md\n~~~js\nconst html="<b>teste</b>"\n\n~~~\n~~~~~\n\n'
      const text=(body+snippet).repeat(6)+'**Fim**'
      const full=renderToStaticMarkup(createElement(Text,{text}))
      const message=applyEvent(blank,{type:'text',delta:text},42)
      assert.ok(render(message,0).includes(full))
      assert.ok(render(message).includes(full))
    })
    await context.test('Markdown mantém o rótulo mas não ativa links que contêm credenciais',()=>{
      const text='[seguro](https://example.org) e [reservado](https://alice:secret@example.org)'
      const html=renderToStaticMarkup(createElement(Text,{text}))
      assert.match(html,/href="https:\/\/example.org"/)
      assert.match(html,/reservado/)
      assert.doesNotMatch(html,/alice:secret/)
    })
    await context.test('Uma referência dentro de uma lista ou citação continua valendo para a resposta inteira',()=>{
      for(const marker of ['> ','- ','1. ','> - ']){
        const text='Veja [o guia][id]. '+ 'Detalhes. '.repeat(200)+'\n\nFim.\n\n'+marker+'[id]: https://example.org/'
        const message=applyEvent(blank,{type:'text',delta:text},42)
        for(const html of [render(message,0),render(message)])assert.match(html,/href="https:\/\/example\.org\/" target="_blank" rel="noreferrer">o guia<\/a>/)
      }
    })
  } finally { await vite.close() }
})

test('Citações têm prioridade e preservam títulos e URLs específicas',()=>{
  const links=researchLinks([
    {type:'source',title:'Visão geral',url:'https://example.org/overview'},
    {type:'source',title:'Tabela',url:'https://EXAMPLE.ORG/notes?id=1#table'},
    {type:'source',title:'example.org',url:'https://example.org/notes?id=1#table',cited:true},
    {type:'source',title:'Exemplo',url:'https://example.org/notes?id=1#example'},
    {type:'source',title:'Inválida',url:'sem endereço'},
  ])
  assert.deepEqual(links.map(s=>[s.title,s.cited]),[['Tabela',true],['Visão geral',false],['Exemplo',false]])
  assert.equal(links[0].url,'https://example.org/notes?id=1#table')
})

test('A renderização parcial agrupa mais texto em respostas longas, sem atrasos ilimitados',()=>{
  assert.ok(markdownInterval(0)>0 && markdownInterval(1000)<60)
  assert.ok(markdownInterval(20000)>markdownInterval(1000))
  assert.ok(markdownInterval(1_000_000)<=360)
})

test('Fontes mantêm a ordem de descoberta dentro de cada grupo e aceitam correções citadas',()=>{
  const sources = [
    {type:'source',url:'https://WWW.Example.org:443/x',title:' Primeira '},
    {type:'source',url:'https://example.org/y',title:'Outra',cited:true},
    {type:'source',url:'https://www.example.org/x',title:'example.org',cited:true},
    {type:'source',url:'https://www.example.org/x',title:'www.example.org',cited:true},
    {type:'source',url:'https://www.example.org/x',title:'Substituição ignorada'},
    {type:'source',url:'https://example.org/y',title:'\ufeff Atualizada 🐈 ',cited:true},
    {type:'source',url:'https://www.example.org/',title:'www.example.org'},
    {type:'source',url:'https://example.org/',title:'example.org'},
    {type:'source',url:'https://user@example.org/x',title:'Privada',cited:true},
  ] as const
  assert.deepEqual(researchLinks(sources),[
    {url:'https://www.example.org/x',host:'example.org',title:'Primeira',cited:true},
    {url:'https://example.org/y',host:'example.org',title:'Atualizada 🐈',cited:true},
    {url:'https://www.example.org/',host:'example.org',title:'',cited:false},
    {url:'https://example.org/',host:'example.org',title:'',cited:false},
  ])
})

test('Fluxo reaproveita parágrafos completos e protege construções que cruzam blocos',()=>{
  const prefix='Um **parágrafo** com [link](https://example.org/).\n\n'.repeat(110)
  const start=markdownParts(prefix+'Resposta')
  assert.ok(start.length>=3)
  const growing=markdownParts(prefix+'Resposta maior')
  assert.deepEqual(start.slice(0,-1),growing.slice(0,-1))
  assert.equal(growing.join('\n\n'),prefix+'Resposta maior')
  for(const input of [
    '```md\n'+prefix+'```', '~~~\n'+prefix+'~~~', '- '+prefix, '> '+prefix,
    '    bloco\n\n'+prefix,'<!--'+prefix+'-->',prefix+'[id]: https://example.org/',
    prefix+'[^1]: nota', '1. '+prefix
  ]) assert.deepEqual(markdownParts(input),[input])
})

test('O corte de prosa usa unidades UTF-16 e preserva separadores finais e blocos mistos',()=>{
  const line='🌎'.repeat(900)
  assert.deepEqual(markdownParts(line+'\n\n'),[line+'\n\n'])
  assert.deepEqual(markdownParts(line+'\n\n\nfim'),[line,'\nfim'])
  assert.deepEqual(markdownParts(line+'\n\n'+line+'\n\nfim'),[line,line,'fim'])
  for(const marker of ['~~~','1) item','> citação','<div>','  texto','- item']){
    const tail=marker+'\n'+line+'\n\nfim'
    assert.deepEqual(markdownParts(line+'\n\n'+tail),[line,tail])
  }
})

test('Uma cerca fechada não impede o reaproveitamento dos parágrafos seguintes',()=>{
  const paragraph='Conteúdo de teste com **ênfase**.\n\n'.repeat(60)
  const snippet='~~~html\n<p>Olá</p>\n\n' + paragraph + '~~~\n\n'
  const message=snippet+paragraph+paragraph+'Fim'
  const parts=markdownParts(message)
  assert.ok(parts.length>=3)
  assert.equal(parts.join('\n\n'),message)
  assert.equal(parts[0]+'\n\n',snippet)
  assert.deepEqual(markdownParts(message+'!').slice(0,-1),parts.slice(0,-1))
  for(const end of ['~~','~~~foo','    ~~~','~~~  com texto','```','']){
    const unclosed='~~~\n'+paragraph+end+'\n\n'+paragraph+'Fim'
    assert.deepEqual(markdownParts(unclosed),[unclosed])
  }
  assert.deepEqual(markdownParts(message+'\n\n[id]: https://example.org/'),[message+'\n\n[id]: https://example.org/'])
})
