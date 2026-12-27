import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {getModel,withModel} from '../../shared/models.ts'
import {newAnswer,type Conversation} from '../../src/chat/chat.ts'
import {compress,historyDelta} from '../../src/account/syncHistory.ts'

test('Uma edição remota não obriga a serializar novamente as conversas iguais dos lotes seguintes',async t=>{
  const settings=withModel(getModel())
  const rows:Conversation[]=Array.from({length:6},(_,i)=>({
    id:String(i).padStart(36,'0'),updated:i,settings,temporary:false,
    turns:[{prompt:{role:'user',text:'Pergunta '+i},
      answer:{...newAnswer(settings.model),text:'🚀 }],{ "ação"\n'.repeat(6000)}}]
  }))
  const hashes=(list:Conversation[])=>Object.fromEntries(list.map(c=>
    [c.id,createHash('sha256').update(JSON.stringify(c)).digest('base64')]))
  const base=hashes(rows)
  const chats=rows.map(c=>({...c,folder:'PC'}))
  const db={cloudSnapshot:async()=>({chats,base,recent:[],file:'test'})}
  const remote=structuredClone(rows)
  remote[0].turns[0].answer.text='Curta'
  remote[3].turns[0].answer.text=remote[3].turns[0].answer.text.replace('ação','AÇÃO')
  const job={suffix:'.test',file:{id:'test',version:'2'},data:await compress(remote)}
  const calls=t.mock.method(JSON,'stringify')
  const {plan,packed}=await historyDelta(db,job)
  const count=calls.mock.callCount()
  calls.mock.restore()
  assert.deepEqual(plan.next,hashes(remote))
  assert.deepEqual([...plan.changes.keys()],[rows[0].id,rows[3].id])
  for(const i of [0,3]){
    const change=plan.changes.get(rows[i].id)
    assert.equal(change?.folder,'PC')
    assert.equal(change?.turns[0].answer.text,remote[i].turns[0].answer.text)
  }
  assert.equal(plan.upload,false)
  assert.equal(packed,undefined)
  assert.equal(count,rows.length+2)
})
