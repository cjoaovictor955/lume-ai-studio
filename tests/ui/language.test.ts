import test from 'node:test'
import assert from 'node:assert/strict'
import {languageFor,changeLanguage,locale,t} from '../../src/ui/i18n.ts'
import {conversation,exportParts,newAnswer,number,forApi,readDefaults} from '../../src/chat/chat.ts'
import {duration} from '../../src/chat/timing.ts'
import {challenge,exerciseLabel} from '../../src/lab/experiments.ts'

test('preferência local válida prevalece e variante regional usa a língua disponível',()=>{
  assert.equal(languageFor('es',['en-US']),'es')
  assert.equal(languageFor('inexistente',['de-CH','es-MX']),'es')
  assert.equal(languageFor('__proto__',['en-GB']),'en')
  assert.equal(languageFor(null,['pt-PT','en-US']),'pt-BR')
  assert.equal(languageFor(null,['fr']),'pt-BR')
})

test('troca de idioma preserva o histórico e o pedido e atualiza números, exercícios e exportação',()=>{
  const saved=new Map<string,string>()
  const store={setItem:(key:string,value:string)=>saved.set(key,value)}
  const chat=conversation(readDefaults())
  chat.turns.push({prompt:{role:'user',text:'Nova conversa'},answer:{...newAnswer(chat.settings.model),text:'Olá!'}})
  const before=forApi(chat.turns)
  try {
    assert.equal(changeLanguage('en',store),true)
    assert.equal(saved.get('lume.language'),'en')
    assert.equal(number(53661),'53,661')
    assert.equal(duration(1250),'1.25 s')
    assert.equal(exportParts(chat).join(''),'You: Nova conversa\n\nAssistant: Olá!')
    const sample=challenge('Conta encadeada',2,()=>.23)
    assert.match(sample.text,/Calculate/)
    assert.equal(changeLanguage('es',{setItem(){throw Error('blocked')}}),false)
    assert.equal(locale(),'es')
    assert.equal(duration(1250),'1,25 s')
    assert.equal(t('Mensagem','Message','Mensaje'),'Mensaje')
    assert.match(exportParts(chat).join(''),/^Tú: Nova conversa/)
    assert.notEqual(exerciseLabel('Leitura labial'),'Leitura labial')
    assert.equal(challenge('Conta encadeada',2,()=>.23).expected,sample.expected)
    assert.deepEqual(forApi(chat.turns),before)
  } finally {changeLanguage('pt-BR',store)}
})
