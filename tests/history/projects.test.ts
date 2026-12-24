import assert from 'node:assert/strict'
import {test} from 'node:test'
import {catalogModel,getModel,supportsPro,withModel} from '../../shared/models.ts'
import {conversation} from '../../src/chat/chat.ts'
import {agentSettings,type Agent} from '../../src/vcs/vcsHistory.ts'
import {previewPlan} from '../../src/vcs/vcsPreview.ts'
import {profilePlan,validateProfile} from '../../src/account/profile.ts'
import {tool} from '../../src/vcs/extensions.ts'
import {challenge,gradeTrial} from '../../src/lab/experiments.ts'

const folder={id:'atlas',name:'Atlas',project:{vcs:'v1',notes:'Plano'}}
const settings={...withModel(getModel('gpt-5.6-sol')),pro:true,system:'Cite as fontes.'}
const agent:Agent={id:'v1',name:'Fontes',description:'',settings,locked:true,automatic:true,retrieve:true,
  skills:['s1'],docs:[{id:'d1',name:'Mapa'},{id:'d2',name:'Manual'}]}
function memory(){
  const data=new Map<string,string>()
  return {getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>{data.set(key,value)}}
}
test('Projeto preserva vínculo, documentos, notas e pasta no perfil do segundo dispositivo',async()=>{
  const pc=memory(),phone=memory()
  pc.setItem('lume.folders.1',JSON.stringify([folder]))
  pc.setItem('lume.vcs.1',JSON.stringify([agent]))
  const chat={...conversation(agentSettings(agent)),folder:folder.id}
  const ids=new Set([chat.id])
  const {rows}=await profilePlan(pc,'',[chat],{},ids)
  const sync=await profilePlan(phone,'',[],rows,ids)
  sync.commit()
  assert.deepEqual(JSON.parse(phone.getItem('lume.folders.1')!),[folder])
  assert.equal(phone.getItem('lume.vcs.1'),pc.getItem('lume.vcs.1'))
  assert.equal(sync.rows['place/'+chat.id],'atlas')
  assert.throws(()=>validateProfile({'folders.1/atlas':JSON.stringify({...folder,project:{vcs:42}})}))
  phone.setItem('lume.folders.1',JSON.stringify([{...folder,project:{vcs:'v1',notes:'Celular'}}]))
  const conflict=await profilePlan(phone,'',[],{...rows,'folders.1/atlas':JSON.stringify({...folder,project:{vcs:'v1',notes:'PC'}})},ids)
  assert.equal(conflict.copies,1)
  assert.deepEqual(Object.entries(conflict.rows).filter(([key])=>key.startsWith('folders.1/')).map(([,v])=>JSON.parse(v).project.notes).sort(),['Celular','PC'])
})

test('Novas conversas do projeto isolam instruções e respeitam acesso aos documentos',()=>{
  const first=agentSettings(agent)
  first.system='Só aqui'
  const second=agentSettings(agent)
  assert.equal(second.system,'Cite as fontes.')
  assert.deepEqual(second.vcs,{id:'v1',name:'Fontes',locked:true,automatic:true,retrieve:true})
  assert.equal(agentSettings({...agent,docs:[]}).vcs?.retrieve,false)
  assert.equal(agentSettings({...agent,automatic:false}).vcs?.automatic,false)
  assert.equal(second.pro,true)
  assert.equal(previewPlan(second,{openai:true,groq:false,anthropic:false,deepseek:false,gemini:false,openrouter:false},'oi').request?.pro,true)
})

test('Pro não migra entre modelos nem é ativado pela coincidência de nome em outro provedor',()=>{
  assert.equal(supportsPro(getModel('gpt-6.3-astra')),false)
  assert.equal(supportsPro(catalogModel('openrouter','gpt-5.6-sol')),false)
  assert.equal(supportsPro(getModel('gpt-6.2-sol')),true)
  assert.equal(withModel(getModel('gpt-6.2-sol'),settings).pro,undefined)
  assert.equal(withModel(getModel('gpt-5.4-mini'),settings).pro,undefined)
})

test('Plugins podem limpar e numerar uma lista local',()=>{
  const text=JSON.stringify({name:'Lista',steps:['compact','unique','number']})
  assert.equal(tool(text,'  A\r\n\n A\n B ').output,'1. A\n2. B')
})

test('Gabaritos das tabelas e dos pedidos correspondem às entradas',()=>{
  for(let level=1;level<=5;level++){
    const order=challenge('Extrair pedido',level,()=>0)
    assert.deepEqual(JSON.parse(order.expected!),{id:'100000',total:level*3})
    let seed=0
    const task=challenge('Cruzar tabelas',level,()=>((seed+=17)%101)/101)
    const [header,table,records]=task.text.split(/\n[AB]\n/)
    const id=header.match(/P\d+/)![0]
    const lookup=(text:string,key:string)=>Object.fromEntries(text.split('\n').map(line=>line.split('=')))[key]
    assert.equal(lookup(records,lookup(table,id)),task.expected)
  }
})

test('Correção JSON preserva ordem de listas, tipos e recusa JSON inválido',()=>{
  const row={title:'Pedido',elapsed:1,model:'x',expected:'{"a":[1,2],"b":true}',response:'{ "b":true, "a":[1, 2] }'}
  assert.equal(gradeTrial(row,'json').match,true)
  for(const response of ['{"a":[2,1],"b":true}','{"a":[1,2],"b":"true"}','erro'])
    assert.equal(gradeTrial({...row,response},'json').match,false)
  assert.equal(gradeTrial({...row,expected:'erro',response:'erro'},'json').match,false)
})
