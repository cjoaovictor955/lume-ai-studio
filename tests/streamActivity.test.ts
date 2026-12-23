import assert from 'node:assert/strict'
import test from 'node:test'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {createServer} from 'vite'
import {applyEvent,newAnswer,type Answer} from '../src/chat.ts'
import {markdownInterval,researchLinks} from '../src/streamActivity.ts'

test('A pesquisa fica num único painel, com a consulta atual, contagens e fontes seguras',async()=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,watch:null},optimizeDeps:{noDiscovery:true}})
  try {
    const {default:Exchange}=await vite.ssrLoadModule('/src/Transcript.tsx')
    const render=(answer:Answer,start?:number)=>renderToStaticMarkup(createElement(Exchange,{
      turn:{answer,prompt:{role:'user',text:'Pergunta'}},start,preview:()=>{}
    }))
    const blank=newAnswer('gpt-5.4-mini')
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
