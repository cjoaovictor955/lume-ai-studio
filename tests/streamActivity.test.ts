import assert from 'node:assert/strict'
import test from 'node:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
import {applyEvent,newAnswer,type Answer} from '../src/chat.ts'
import {markdownInterval,markdownParts,researchLinks} from '../src/streamActivity.ts'

test('A pesquisa fica num único painel, com a consulta atual, contagens e fontes seguras',async context=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
  try {
    const {default:Exchange,Text}=await vite.ssrLoadModule('/src/Transcript.tsx')
    const render=(answer:Answer,start?:number)=>renderToStaticMarkup(createElement(Exchange,{
      turn:{answer,prompt:{role:'user',text:'Pergunta'}},start,preview:()=>{}
    }))
    const blank=newAnswer('gpt-5.4-mini')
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
      const {Wave,waveSize}=await vite.ssrLoadModule('/src/Wave.tsx')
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
