import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readJsonCopy} from '../../src/account/jsonCopy.ts'

const prompt={role:'user',content:'  Explique a ação.\n'}
const answer={role:'assistant',content:'Uma resposta.\n\n    código'}
const copy={version:1,id:'original',title:'Exemplo',messages:[prompt,answer]}
function file(data:unknown){
  return new File([JSON.stringify(data)],'conversa.json')
}

test('Lê a cópia JSON do Drive com BOM em ordem e só aproveita título e textos',async()=>{
  const data={...copy,title:'  Uma\nconversa\u202e ',settings:{system:'ignorar'},instructions:'ignorar',
    messages:[{...prompt,files:['ignorar']},answer,{role:'user',content:'E depois?'},{role:'assistant',content:'Fim.'}]}
  const source=new File(['\ufeff',JSON.stringify(data)],'conversa.json')
  assert.deepEqual(await readJsonCopy(source),{title:'Uma conversa',turns:[
    {prompt:prompt.content,answer:answer.content},{prompt:'E depois?',answer:'Fim.'},
  ]})
})

test('Preserva a parte textual de interações com mídia e aceita título vazio',async()=>{
  const messages=[{...prompt,content:''},answer,prompt,{...answer,content:''}]
  assert.deepEqual(await readJsonCopy(file({...copy,title:'',messages})),{title:'',turns:[
    {prompt:'',answer:answer.content},{prompt:prompt.content,answer:''},
  ]})
})

test('Distingue arquivo vazio, conversa sem texto e JSON ilegível',async()=>{
  for(const text of ['','\ufeff \n'])await assert.rejects(readJsonCopy(new Blob([text])),/vazio/)
  for(const messages of [[],[{...prompt,content:' '},{...answer,content:''}]])
    await assert.rejects(readJsonCopy(file({...copy,messages})),/sem texto/)
  await assert.rejects(readJsonCopy(new Blob(['{"messages":'])),/JSON inválido/)
  await assert.rejects(readJsonCopy(new Blob([Uint8Array.of(0xff)])),/UTF-8/)
})

test('Recusa outros formatos, versões desconhecidas e títulos não textuais',async()=>{
  for(const value of [null,[],{installed:{}},{...copy,title:5},{...copy,messages:{}}])
    await assert.rejects(readJsonCopy(file(value)),/cópia JSON do Lume/)
  for(const version of [undefined,'1',2])
    await assert.rejects(readJsonCopy(file({...copy,version})),/versão 1/)
})

test('Rejeita a conversa inteira se faltar um par ou se o papel ou o texto for inválido',async()=>{
  for(const messages of [[prompt],[answer,prompt],[null,answer],[{role:'system',content:'x'},answer],
    [prompt,prompt],[prompt,{...answer,content:[]}],[{role:'user'},answer]]){
    await assert.rejects(readJsonCopy(file({...copy,messages:[prompt,answer,...messages]})),/pergunta e resposta/)
  }
})
