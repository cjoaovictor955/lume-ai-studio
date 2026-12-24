import test from 'node:test'
import assert from 'node:assert/strict'
import {models} from '../../shared/models.ts'
import {blueprint,encodeBlueprint,readBlueprint,vcsFields,maxBlueprintBytes} from '../../src/vcs/blueprint.ts'

const source={
  name:'Revisão',description:'Revisar textos',starters:['Começar','Uma ideia?'],
  settings:{model:models[0].id,system:'  Não mude a voz.\n\nÚltima linha.  '}
}
const minimal={format:'lume-vcs',version:1,name:'Teste',description:'',system:''}

test('A prévia e o arquivo isolam a cópia sem alterar a origem ou importar o modelo sugerido',async()=>{
  const privateData='privado-do-aparelho'
  const agent={...source,id:privateData,docs:[{id:privateData}],plugins:[privateData],skills:[privateData],
    locked:true,automate:true,mcp:'https://example.invalid',history:[privateData],
    settings:{...source.settings,web:true,code:true,key:privateData,vcs:{id:privateData}}}
  const preview=blueprint(agent)
  assert.deepEqual(preview,{name:source.name,description:source.description,starters:source.starters,
    system:source.settings.system,suggestedModel:models[0].label})
  const output=encodeBlueprint({...agent,...preview})
  assert.doesNotMatch(output,/privado-do-aparelho|example\.invalid/)
  assert.deepEqual(JSON.parse(output),{...minimal,...preview})
  const read=await readBlueprint(new File([output],'test.json'))
  assert.deepEqual(read,preview)
  const fields=vcsFields(read)
  assert.deepEqual(fields,{name:source.name,description:source.description,starters:source.starters,system:source.settings.system})
  fields.starters.pop()
  preview.system=''
  assert.equal(read.starters.length,2)
  assert.equal(source.starters.length,2)
  assert.notEqual(source.settings.system,'')
})

test('Modelos locais e IDs personalizados ficam no aparelho e instruções vazias permanecem vazias',async()=>{
  for(const model of ['@studio:chat-'+crypto.randomUUID(),'@openai:alias-privado']){
    const data=blueprint({name:minimal.name,settings:{model,system:''}})
    assert.deepEqual(JSON.parse(encodeBlueprint(data)),{...minimal,starters:[]})
  }
  const fields=vcsFields(await readBlueprint(JSON.stringify(minimal)))
  assert.deepEqual(fields,{name:'Teste',description:'',system:'',starters:[]})
})

test('O JSON aceita texto literal e trata iniciadores de várias linhas como entradas separadas',async()=>{
  const data={...minimal,starters:['  Um  \r\nDois\n\n','   '],system:'<script>void(0)</script>\n**texto**'}
  const preview=await readBlueprint(JSON.stringify(data))
  assert.equal(preview.system,data.system)
  assert.deepEqual(preview.starters,['  Um  ','Dois'])
})

test('Recusa permissões, metadados ocultos, tipos errados, versões desconhecidas e arquivos corrompidos',async()=>{
  for(const change of [{version:2},{format:'lume-profile'},{name:'   '},{description:42},{starters:[null]},
    {system:{}},{system:'a\u202eb'},{name:'a\nb'},{suggestedModel:'https://example.invalid'},
    {settings:{}},{tools:true},{plugins:[]},{docs:[]},{id:'existing'},{['__proto__']:{active:true}}]){
    await assert.rejects(readBlueprint(JSON.stringify({...minimal,...change})),{message:'invalid'})
  }
  for(const invalid of ['{"sensitive":','[]','null',new Blob([new Uint8Array([0xff])])])
    await assert.rejects(readBlueprint(invalid),{message:'invalid'})
})

test('O limite de transporte é verificado antes de ler e decodificar',async()=>{
  class Oversized extends Blob {
    override get size(){return maxBlueprintBytes+1}
    override async arrayBuffer():Promise<ArrayBuffer>{assert.fail('Não deveria ler o arquivo')}
  }
  await assert.rejects(readBlueprint(new Oversized()),{message:'size'})
  await assert.rejects(readBlueprint(JSON.stringify({...minimal,starters:['Iniciar\n'.repeat(4097)]})),{message:'starters'})
})

test('Sugestões antigas não impedem abrir o VCS nem mudam o modelo da conversa',async()=>{
  const read=await readBlueprint(JSON.stringify({...minimal,suggestedModel:'Modelo antigo'}))
  assert.equal(read.suggestedModel,undefined)
  assert.deepEqual(vcsFields(read),{name:minimal.name,system:'',description:'',starters:[]})
})

test('Credenciais reconhecíveis bloqueiam cópia e importação sem ecoar os dados',async()=>{
  for(const patch of [{system:'Bearer '+'x'.repeat(28)},{starters:['https://user:fake@example.invalid']},
    {description:'apiKey='+'x'.repeat(24)},{name:'sk-'+'x'.repeat(24)}]){
    assert.throws(()=>encodeBlueprint({...blueprint(source),...patch}),{message:'credential'})
    await assert.rejects(readBlueprint(JSON.stringify({...minimal,...patch})),{message:'credential'})
  }
})
