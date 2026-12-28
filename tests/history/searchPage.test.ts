import assert from 'node:assert/strict'
import {test} from 'node:test'
import {getModel,withModel} from '../../shared/models.ts'
import {conversation,newAnswer} from '../../src/chat/chat.ts'
import {logic} from '../../src/platform/logic.ts'
import {prepareSearch,searchPage,searchScope,searchMessages,type SearchField} from '../../src/history/versions.ts'

function sample(n:number){
  const chat=conversation(withModel(getModel()))
  chat.name='Projeto '+n
  chat.updated=100-n
  chat.starred=n===2
  for(let i=0;i<3;i++)chat.turns.push({
    prompt:{role:'user',text:'Projeto café '+n+' pergunta '+i},
    answer:{...newAnswer('test'),text:'Projeto C++ com açúcar '+n+' resposta '+i},
    favoritePrompt:i===1,favoriteAnswer:i===2,
  })
  return chat
}

test('Campos e favoritos eliminam candidatos fora da pasta antes de limitar a página',()=>{
  const list=Array.from({length:50},(_,i)=>sample(i))
  const docs=prepareSearch(list)
  const ids=Uint32Array.from(docs.texts,(_,i)=>docs.texts.length-1-i)
  const selected=list.slice(2,7)
  const scope=searchScope(list,selected)
  const page=(field:SearchField,star:boolean,recent:boolean,limit=4)=>
    searchPage(docs,ids,scope,'projeto',star,limit,field,recent)
  assert.deepEqual(page('title',false,false).map(h=>h.snippet),['Projeto 6','Projeto 5','Projeto 4','Projeto 3'])
  assert.deepEqual(page('title',false,true).map(h=>h.snippet),['Projeto 2','Projeto 3','Projeto 4','Projeto 5'])
  assert.deepEqual(page('title',true,true).map(h=>h.snippet),['Projeto 2'])
  assert.equal(page('all',false,true,100).length,30)
  assert.deepEqual(page('all',false,true,3),searchMessages(selected,'projeto',false,3))
  for(const field of ['prompt','answer'] as const){
    const hits=page(field,true,true)
    assert.equal(hits.length,4)
    assert.ok(hits.every(h=>h.side===field && h.index===(field==='answer'?2:1)))
    assert.deepEqual(hits,searchMessages(selected,'projeto',true,4,field))
  }
  assert.equal(page('answer',false,true,0).length,0)
  assert.deepEqual(searchPage(docs,Uint32Array.of(0xffffffff),scope,'projeto',false,2,'title',true),[])
})

test('Expressões entre aspas, símbolos de código e palavras extras são literais e locais',()=>{
  const list=[sample(2),sample(3)]
  const hits=(q:string,field:SearchField='all')=>searchMessages(list,q,false,40,field)
  for(const q of ['"cafe 2" pergunta','C++','C#'])assert.equal(logic().indexable_query(q),false)
  assert.equal(hits('"cafe 2" pergunta','prompt').length,3)
  assert.equal(hits('"pergunta projeto"').length,0)
  assert.equal(hits('pergunta projeto').length,6)
  assert.equal(hits('c++','answer').length,6)
  assert.equal(hits('c#','answer').length,0)
  assert.equal(hits('c++','prompt').length,0)
  assert.equal(hits('projeto','title').length,2)
  assert.deepEqual(searchMessages(list,'',true,40,'title').map(h=>h.chat.id),[list[0].id])
  assert.equal(hits('"projeto café" "pergunta 2"').length,2)
})

test('A prévia preserva o termo real mesmo depois de muitos acentos decompostos',()=>{
  const chat=sample(0)
  chat.turns[0].answer.text='a\u0301'.repeat(350)+' 🐈 registro final'
  const [literal]=searchMessages([chat],'"registro final"',false,10)
  const docs=prepareSearch([chat])
  const [indexed]=searchPage(docs,Uint32Array.of(docs.texts.length-1),searchScope([chat],[chat]),'registro',false,10,'answer',true)
  assert.match(literal.snippet,/registro final/)
  assert.match(indexed.snippet,/registro final/)
})
