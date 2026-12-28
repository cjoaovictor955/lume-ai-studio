import {test} from 'node:test'
import assert from 'node:assert/strict'
import {login,readDesktopClient} from '../../src/account/oauth.ts'

const client={client_id:'lume-test.apps.googleusercontent.com',client_secret:'fixture-only'}
const json=(data:unknown)=>new File([JSON.stringify(data)],'private-name.json')

test('A leitura aceita o limite de 32 KiB e retorna apenas os campos necessários, sem login',async()=>{
  const text=JSON.stringify({installed:{...client,token_uri:'https://example.invalid'}})
  assert.deepEqual(await readDesktopClient(new File([text.padEnd(32768)],'test.json')),client)
})

test('O leitor distingue falhas de arquivo sem reproduzir nome, conteúdo ou erro do sistema',async()=>{
  await assert.rejects(readDesktopClient(),/Selecione/)
  await assert.rejects(readDesktopClient(new File(['  '],'test.json')),/vazio/)
  const large=new File([' '.repeat(32769)],'test.json')
  large.text=async()=>{throw Error('unexpected read')}
  await assert.rejects(readDesktopClient(large),/32 KiB/)
  const broken=json(client)
  broken.text=async()=>{throw Error('private-name.json fixture-only')}
  await assert.rejects(readDesktopClient(broken),{message:'Não foi possível ler o arquivo. Selecione-o novamente.'})
  await assert.rejects(readDesktopClient(new File(['fixture-only'],'private-name.json')),{message:'JSON OAuth inválido. Baixe o arquivo novamente.'})
})

test('O cliente desktop rejeita outros tipos de JSON e campos inválidos antes de chamar a ponte',async t=>{
  const postMessage=t.mock.fn()
  Object.defineProperty(globalThis,'window',{value:{chrome:{webview:{postMessage}}},configurable:true})
  t.after(()=>{Reflect.deleteProperty(globalThis,'window')})
  for(const data of [null,{web:client},{installed:[]}])
    await assert.rejects(login(json(data)),/aplicativo para computador/)
  for(const client_id of [undefined,[client.client_id],'fixture-only'])
    await assert.rejects(login(json({installed:{...client,client_id}})),/^Error: ID do cliente OAuth ausente ou inválido\.$/)
  for(const client_secret of [undefined,0,'','  '])
    await assert.rejects(login(json({installed:{...client,client_secret}})),/^Error: Segredo do cliente OAuth ausente ou inválido\.$/)
  assert.equal(postMessage.mock.callCount(),0)
})
