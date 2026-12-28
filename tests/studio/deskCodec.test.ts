import assert from 'node:assert/strict'
import test from 'node:test'
import {decodeDesks,portableDesk,projectId} from '../../src/studio/deskCodec.ts'

function fixture(){
  const settings={
    provider:'openai',model:'gpt-6.3-astra',system:'s',effort:'max',web:false,code:true,image:false,
    pro:false,compact:true,rolling:true,recallWeb:false,reuseCode:true,memory:'16g',
    maxTokens:0,toolLimit:100_000_000,temperature:0.125,topP:1,repetition:2,
    limits:{maxOutput:1,context:100_000_000,efforts:['auto','none','low','medium','high','xhigh','max']},
    promptCache:{provider:'openai',key:'project',mode:'explicit',ttl:'12h'}
  }
  const member={id:'one',name:'🌕',mission:'',window:0,vcs:'preset',skills:['\ud800','\ud801'],settings}
  const row={name:'n',model:'m',round:4,text:'\ud800',calls:96,events:['🌕','\ud801'],
    status:'skipped',input:Number.MAX_SAFE_INTEGER,output:0,cached:1,measured:1}
  return {task:'t',notes:true,tasks:[{id:'id',text:'ok',done:false}],
    team:{members:[member],strategy:2,rounds:4,parallel:4,cap:96},
    history:[{task:'t',created:8_640_000_000_000_000,rows:[row]}],excerpts:['x']}
}

test('projeta a mesa na ordem usada para calcular a revisão e preserva texto UTF-16',()=>{
  const source=fixture()
  const member=source.team.members[0]
  Object.assign(source,{files:['local']})
  Object.assign(member.settings,{apiKey:'local',vcs:{},base:'local'})
  Object.assign(source.history[0].rows[0],{attachments:['local']})
  const {settings,...fields}=member
  const out=portableDesk({...source,team:{...source.team,members:[{settings,...fields}]}})
  assert.equal(JSON.stringify(out),JSON.stringify(fixture()))
  assert.deepEqual(out,fixture())
  member.settings.limits.efforts.length=0
  source.history[0].rows[0].events.length=0
  assert.deepEqual(out,fixture())
})

test('mantém chaves opcionais de cache e omite referências locais Gemini',()=>{
  const source=fixture()
  const settings=source.team.members[0].settings
  const cached=()=>portableDesk(source).team.members[0].settings
  Object.assign(settings,{model:'gpt-5.4',promptCache:{provider:'openai',retention:'24h'}})
  assert.deepEqual(cached().promptCache,{provider:'openai',key:undefined,retention:'24h'})
  Object.assign(settings,{provider:'anthropic',model:'claude-sonnet-5-6',
    promptCache:{provider:'anthropic',mode:'automatic',ttl:'5m'}})
  assert.deepEqual(cached().promptCache,settings.promptCache)
  Object.assign(settings,{promptCache:{provider:'gemini',id:'local'}})
  assert.equal(Object.hasOwn(cached(),'promptCache'),false)
})

test('aplica limites de projeto e de trechos em unidades UTF-16 e separa Work de Code',()=>{
  const project='🌕'.repeat(128)
  assert.equal(projectId(project),project)
  assert.equal(projectId(''),'')
  for(const bad of [project+'x',null,0,'a/b','a\\b','a\u001f'])assert.throws(()=>projectId(bad),/inválidos/)
  const desk=fixture()
  desk.excerpts=['🌕'.repeat(125_000)]
  const entries=['work','code'].map(mode=>({mode,project,versions:[desk]}))
  assert.deepEqual(decodeDesks({version:1,entries}),entries)
  assert.deepEqual(decodeDesks(undefined),[])
  desk.excerpts.push('!')
  assert.throws(()=>portableDesk(desk),/inválidos/)
})

test('recusa tipos indevidos, limites excedidos e campos inválidos em qualquer versão',()=>{
  const source=fixture()
  const member=source.team.members[0],settings=member.settings,row=source.history[0].rows[0]
  const cases:[object,string,unknown][]=[
    [settings,'provider','anthropic'],[settings,'model',''],[settings,'web',0],
    [settings,'memory','2g'],[settings,'temperature',Infinity],[settings,'topP',1.001],
    [settings,'repetition',NaN],[settings,'maxTokens',1.3],[settings,'promptCache',null],
    [settings,'promptCache',{...settings.promptCache,extra:true}],
    [settings.limits,'context',0],[settings.limits,'efforts',['other']],
    [member,'skills',['a','a']],[member,'vcs',''],[row,'round',0],[row,'calls',97],
    [row,'status','running'],[row,'events',[null]],[row,'input',Number.MAX_SAFE_INTEGER+1],
    [source.history[0],'created',8_640_000_000_000_001]
  ]
  for(const [obj,key,value] of cases){
    const previous=Reflect.get(obj,key)
    Reflect.set(obj,key,value)
    assert.throws(()=>decodeDesks({version:1,entries:[{mode:'code',project:'',versions:[fixture(),source]}]}),/inválidos/,key)
    Reflect.set(obj,key,previous)
  }
})
