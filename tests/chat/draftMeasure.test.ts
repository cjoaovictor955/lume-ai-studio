import {test} from 'node:test'
import assert from 'node:assert/strict'
import {getModel,withModel} from '../../shared/models.ts'
import type {Attachment,Message} from '../../shared/types.ts'
import {logic} from '../../src/platform/logic.ts'
import {newAnswer} from '../../src/chat/chat.ts'
import {createPreview,messageSize,messageTokens,prepare,previewContext} from '../../src/chat/context.ts'
import {instructionMetrics,textSize,textSizeTypeScript} from '../../src/chat/textSize.ts'

const settings={...withModel(getModel('gpt-5.4-mini')),compact:true}

test('A prévia reusa o prefixo apenas se for idêntico e não separa pares UTF-16',()=>{
  const {draft_measure}=logic()
  const prefix='a'.repeat(4607)+'\ud800'
  let state:unknown
  for(const text of [prefix+'a'.repeat(400),prefix+'\udc00'+'b'.repeat(400),
    prefix+'😀'.repeat(290),'b'+prefix.slice(1)+'😀'.repeat(290),prefix.slice(0,-1)]){
    let scanned=0
    const next=draft_measure(text,state,(part:string)=>{
      scanned+=part.length
      return textSizeTypeScript(part)
    })
    const {chars,bytes}=next
    assert.deepEqual({chars,bytes},textSizeTypeScript(text))
    if(text.startsWith(prefix+'\udc00'))assert.equal(scanned,402)
    if(text.startsWith('b'))assert.equal(scanned,text.length)
    state=next
  }
})

test('Editar, trocar o anexo e limpar o rascunho preservam os totais da preparação integral',()=>{
  const preview=createPreview()
  const prefix='💡 trecho de código — 中文\n'.repeat(580)
  const turns=Array.from({length:6},()=>({
    prompt:{role:'user' as const,text:'teste'},answer:{...newAnswer(settings.model),text:prefix}
  }))
  const doc:Attachment={name:'a.pdf.txt',mime:'text/plain',data:'Teste'}
  const files:Attachment[]=[doc,{name:'foto',mime:'image/png',data:'AA==',mask:'AQ=='}]
  for(const text of [prefix,prefix+'🤔',prefix.slice(0,-1),'A'+prefix.slice(1),prefix,'',prefix]){
    doc.data+='漢'
    const prompt:Message={role:'user',text,files}
    const actual=preview(turns,settings,prompt,24000)
    assert.deepEqual(actual,previewContext(turns,settings,prompt,24000))
    assert.deepEqual({...prepare(turns,settings,prompt,24000),messages:[]},actual)
  }
})

test('Uma sequência de substitutos altos pode virar um par no limite do trecho salvo',()=>{
  const preview=createPreview()
  const prompt=(next:string):Message=>({role:'user',text:'x'.repeat(4094)+'\ud800'+next+'y'.repeat(256)})
  for(const next of ['\ud800','\udc00','\ud800','\udfff']){
    const input=prompt(next)
    assert.deepEqual(preview([],settings,input),previewContext([],settings,input))
  }
})

test('A estimativa isolada de tokens não carrega o conteúdo de uma imagem',()=>{
  const file:Attachment={name:'foto',mime:'image/png',get data():string{throw Error('Leitura indevida')}}
  assert.equal(messageTokens({role:'user',text:'',files:[file]}),1024)
})

test('Uma edição distante preserva as duas bordas sem medir o rascunho inteiro',()=>{
  const {draft_measure}=logic()
  const start='中'.repeat(4095)+'\ud800'
  const end=('\udfff'+'x'.repeat(4095)).repeat(9)
  let state:unknown
  for(const part of ['\udfff'+'a'.repeat(4094)+'\ud800','','x','\ud810\ud800','e\u0301\n','😀']){
    const text=start+part+end
    let scanned=0
    const next=draft_measure(text,state,(chunk:string)=>{
      scanned+=chunk.length
      return textSizeTypeScript(chunk)
    })
    assert.deepEqual({chars:next.chars,bytes:next.bytes},textSizeTypeScript(text))
    if(state)assert.ok(scanned<text.length/2)
    state=next
  }
})

test('O peso do texto e a assinatura mantêm as unidades originais em fronteiras do Wasm',()=>{
  for(const text of ['á'.repeat(4095),'字'.repeat(4096),'水'.repeat(90000),
    'a'.repeat(16383)+'😀𩸽'+'\0'.repeat(18422)+'\ud800',
    '\udc00\ud800\ud800\udc00Ж—\r中\0'.repeat(5000)]){
    let key=0
    for(let i=0;i<text.length;i++)key=(Math.imul(key,31)+text.charCodeAt(i))|0
    const size=textSizeTypeScript(text)
    assert.deepEqual(textSize(text),size)
    assert.deepEqual(instructionMetrics(text),{...size,key})
  }
})

test('Os corpos dos textos arredondam juntos e cada cabeçalho e mídia tem custo separado',()=>{
  const contents:Message={role:'user',text:'a',files:[
    {mime:'text/plain',name:'',data:'b'}, {mime:'text/plain',name:'A',data:'c'},
    {mime:'image/png',name:'',data:'abcd',mask:'a'}, {mime:'application/pdf',name:'',data:'d'}
  ]}
  assert.deepEqual(messageSize(contents),{cost:1+3+3+1024+1000,bytes:14})
})
