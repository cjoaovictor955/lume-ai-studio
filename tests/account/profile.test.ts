import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createHash} from 'node:crypto'
import {getModel,withModel} from '../../shared/models.ts'
import {conversation} from '../../src/chat/chat.ts'
import {profilePlacements,profilePlan,validateProfile} from '../../src/account/profile.ts'

function setup() {
  const data=new Map<string,string>()
  return {getItem:(key:string)=>data.get(key)??null,setItem:(key:string,value:string)=>{data.set(key,value)}}
}

test('Perfil valida chaves e formatos antes de aceitar qualquer alteração',()=>{
  const agent={name:'A',id:'a',settings:withModel(getModel()),docs:[{id:'doc',name:'arquivo'}]}
  const valid={'vcs.1/a':JSON.stringify(agent)}
  assert.equal(validateProfile(valid),valid)
  for(const broken of [
    null,[],{theme:true},{'theme/':'dark'},{'place/chat':'a/b'},{'plugins.1/a/extra':'{}'},
    {'prompts.1/a':JSON.stringify({id:'a',title:'a',text:' '})},
    {'folders.1/a':JSON.stringify({id:'a',name:'a',parent:null})},
    ...[{automatic:1},{docs:[null]},{plugins:[2]},{settings:{model:'inválido',system:''}}]
      .map(change=>({'vcs.1/a':JSON.stringify({...agent,...change})}))
  ])assert.throws(()=>validateProfile(broken))
})

test('Perfil descarta vínculos órfãos, preserva o escopo e verifica a base antes de gravar',async()=>{
  const store=setup()
  const key='lume.syncBase.1.pc'
  store.setItem('lume.theme.pc','light')
  store.setItem('lume.theme','light')
  const folder={id:'f',name:'📁',parent:'removida'}
  const remote={theme:'dark','folders.1/f':JSON.stringify(folder),'place/a':'f','place/b':'removida','place/c':'f'}
  const first=await profilePlan(store,'.pc',[],remote,new Set(['a','b']))
  assert.deepEqual(first.rows,{theme:'dark','folders.1/f':remote['folders.1/f'],'place/a':'f'})
  assert.equal(first.upload,true)
  first.commit()
  assert.equal(store.getItem('lume.theme'),'light')
  assert.equal(store.getItem('lume.theme.pc'),'dark')
  assert.equal(store.getItem('lume.folders.1.pc'),JSON.stringify([{id:'f',name:'📁'}]))
  const base=Object.fromEntries(Object.entries(first.rows).map(([key,value])=>[key,createHash('sha256').update(value).digest('base64')]))
  assert.equal(store.getItem(key),JSON.stringify(base))
  const race=await profilePlan(store,'.pc',[{id:'a',folder:'f'}],{...first.rows,theme:'light'},new Set(['a']))
  store.setItem(key,'{}')
  assert.throws(race.verify,/alterado/)
  assert.throws(race.commit,/alterado/)
  assert.equal(store.getItem('lume.theme.pc'),'dark')
  assert.equal(store.getItem(key),'{}')
})

test('Perfil calcula uma vez por conteúdo idêntico, só dentro da mesma sincronização',async t=>{
  const store=setup()
  const folder={id:'f',name:'Ação 🚀'}
  store.setItem('lume.folders.1.pc',JSON.stringify([folder]))
  const chats=Array.from({length:40},(_,i)=>({id:String(i),folder:'f'}))
  const ids=new Set(chats.map(c=>c.id))
  const rows={'folders.1/f':JSON.stringify(folder),...Object.fromEntries(chats.map(c=>['place/'+c.id,c.folder]))}
  const digest=t.mock.method(crypto.subtle,'digest')
  const plan=await profilePlan(store,'.pc',chats,rows,ids)
  assert.equal(digest.mock.callCount(),2)
  assert.deepEqual(plan.rows,rows)
  assert.equal(plan.upload,false)
  plan.commit()
  const base=Object.fromEntries(Object.entries(rows).map(([key,value])=>[key,createHash('sha256').update(value).digest('base64')]))
  assert.equal(store.getItem('lume.syncBase.1.pc'),JSON.stringify(base))
  const edited={...rows,'folders.1/f':JSON.stringify({...folder,name:'Outra pasta'})}
  const next=await profilePlan(store,'.pc',chats,edited,ids)
  assert.equal(digest.mock.callCount(),5)
  assert.deepEqual(next.rows,edited)
  assert.equal(next.changed,true)
})

test('Mudanças de pasta leem só os corpos afetados e propagam revisão obsoleta',async()=>{
  const settings=withModel(getModel())
  const unchanged={...conversation(settings),folder:'a'}
  const moved={...conversation(settings),folder:'b'}
  const incoming={...conversation(settings),folder:'c'}
  const local=[unchanged,moved]
  const plan={chats:[unchanged,moved,incoming],changes:new Map([[incoming.id,incoming]])}
  const rows={['place/'+unchanged.id]:'a',['place/'+incoming.id]:'d'}
  const reads:string[]=[]
  const placements=await profilePlacements(local,plan,rows,async id=>{
    reads.push(id)
    return id===moved.id ? moved : incoming
  })
  assert.deepEqual(reads,[moved.id,incoming.id])
  assert.deepEqual(placements.get(moved.id),{...moved,folder:undefined})
  assert.equal(placements.get(incoming.id)?.turns,incoming.turns)
  assert.equal(placements.get(incoming.id)?.folder,'d')
  assert.equal(incoming.folder,'c')
  assert.equal(moved.folder,'b')
  await assert.rejects(profilePlacements(local,plan,rows,async()=>{throw Error('revisão obsoleta')}),/obsoleta/)
})
