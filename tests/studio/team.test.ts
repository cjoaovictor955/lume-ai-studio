import test,{afterEach,beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {getModel,withModel} from '../../shared/models.ts'
import type {ChatEvent,ChatRequest} from '../../shared/types.ts'
import {messageSize} from '../../src/chat/context.ts'
import {logic} from '../../src/platform/logic.ts'
import {documentFile} from '../../src/vcs/extensions.ts'
import type {Agent} from '../../src/vcs/vcsHistory.ts'
import {configured,execute,member,prepareTeam,room,schedule,type Member,type Report,type Team} from '../../src/studio/team.ts'

const store=new Map<string,string>()
const suffix='.demo'
const assignment={task:'Conferir orçamento',notes:'Prioridade baixa',context:'Arquivo de referência'}
const settings=withModel(getModel('gpt-6.3-astra'))
const worker=(name:string,agent?:Agent)=>({...member(name,settings,agent),mission:'Missão '+name})
const agent=(id:string):Agent=>({id,name:id,description:'',settings:{...settings,system:'Sistema '+id},locked:true,docs:[]})
const team=(members:Member[],strategy=0,rounds=1):Team=>({members,strategy,rounds,parallel:2,cap:members.length*rounds})
const vcs=(...agents:Agent[])=>store.set('lume.vcs.1'+suffix,JSON.stringify(agents))
const skill=(text:string)=>store.set('lume.skills.1'+suffix,JSON.stringify([{id:'s',name:'Conferir totais',text}]))
const run=(group:Team,send:NonNullable<Parameters<typeof execute>[6]>,signal=new AbortController().signal,
  update:(report:Report)=>void=()=>{})=>execute(group,assignment,suffix,prepareTeam(group,assignment,suffix),signal,update,send)

const globals=['localStorage','indexedDB'].map(key=>({key,prior:Object.getOwnPropertyDescriptor(globalThis,key)}))
beforeEach(()=>{
  store.clear()
  const localStorage={getItem:(k:string)=>store.get(k)??null}
  for(const [key,value] of Object.entries({localStorage,indexedDB:new IDBFactory()})){
    Object.defineProperty(globalThis,key,{configurable:true,value})
  }
})
afterEach(()=>{
  for(const {key,prior} of globals){
    if(prior)Object.defineProperty(globalThis,key,prior)
    else Reflect.deleteProperty(globalThis,key)
  }
})

test('Um perfil nulo impede o início de toda a equipe paralela',()=>{
  const profile=agent('a')
  const group=team([worker('Simples'),worker('Com VCS',profile)])
  for(const profiles of [[null,profile],[profile,null]]){
    store.set('lume.vcs.1'+suffix,JSON.stringify(profiles))
    assert.throws(()=>prepareTeam(group,assignment,suffix),/VCS indisponível/)
  }
})

for(const [strategy,label,names,sources] of [
  [0,'paralelo','ABCABC',[[],[],[],[0,1,2],[0,1,2],[0,1,2]]],
  [1,'sequencial','ABCABC',[[],[0],[1],[2],[3],[4]]],
  [2,'revisores','BCABCA',[[],[],[0,1],[2],[2],[3,4]]]
] as const)test('Equipe em duas rodadas · '+label,async()=>{
  const requests:ChatRequest[]=[]
  const reports:Report[]=[]
  let active=0,peak=0
  const group=team(['A','B','C'].map(name=>worker(name)),strategy,2)
  const result=await run(group,async function*(request){
    const index=requests.push(request)-1
    peak=Math.max(peak,++active)
    try{
      await new Promise<void>(resolve=>setImmediate(resolve))
      yield {type:'text',delta:'resultado-'+index}
      yield {type:'done'}
    }finally{active--}
  },undefined,r=>reports.push(r))
  assert.equal(peak,strategy===1?1:2)
  assert.equal(requests.length,6)
  assert.deepEqual(result.rows.map(r=>r.name),[...names])
  assert.deepEqual(result.rows.map(r=>r.round),[1,1,1,2,2,2])
  assert.ok(result.rows.every(r=>r.status==='done' && r.calls===1))
  for(const [i,request] of requests.entries()){
    const prompt=request.messages[0]
    assert.equal(prompt.role,'user')
    assert.equal(request.system,'')
    assert.ok(prompt.text.startsWith('Sua função\nMissão '+names[i]))
    assert.ok(prompt.text.includes(assignment.context) && prompt.text.includes(assignment.notes))
    assert.ok(prompt.text.endsWith(assignment.task))
    assert.deepEqual(Array.from(prompt.text.matchAll(/resultado-(\d+)/g),m=>Number(m[1])),sources[i])
    assert.equal(prompt.text.includes('entregue a resposta final'),strategy===2 && names[i]==='A')
  }
  assert.equal(reports[0].rows[0].text,'')
  assert.deepEqual(reports.at(-1),result)
})

test('VCS isolados mantêm suas instruções, documentos, Skills e preferências de cache',async()=>{
  const a=agent('A'),b=agent('B')
  a.settings.promptCache={provider:'openai',mode:'explicit',ttl:'12h'}
  a.automatic=true
  a.retrieve=true
  a.docs=[{id:'doc',name:'referencia.txt'}]
  vcs(a,b)
  await documentFile(suffix,'doc',new File(['orçamento privado'],'referencia.txt',{type:'text/plain'}))
  skill('Regra local')
  const first=worker('A',a),second=worker('B',b)
  first.skills=['s']
  first.settings.system='Tentativa de substituir sistema'
  const sent=new Map<string,ChatRequest>()
  const {rows}=await run(team([first,second]),async function*(request){
    sent.set(request.vcs!.id,request)
    yield {type:'text',delta:'ok'}
    yield {type:'done'}
  })
  assert.deepEqual(rows.map(r=>r.status),['done','done'])
  const left=sent.get('A')!,right=sent.get('B')!
  assert.equal(left.system,a.settings.system)
  assert.equal(right.system,b.settings.system)
  assert.deepEqual(left.promptCache,a.settings.promptCache)
  assert.equal(right.promptCache,undefined)
  assert.match(left.messages[0].text,/Regra local/)
  assert.match(left.messages[0].files![0].data,/orçamento privado/)
  assert.doesNotMatch(JSON.stringify(right),/Regra local|orçamento privado|Sistema A/)
  assert.throws(()=>schedule(team([first,worker('C',a)])),/VCS diferente/)
  assert.throws(()=>configured(first,[b]),/VCS indisponível/)
  const google=member('G',{...withModel(getModel('@gemini:gemini-3.8-flash')),promptCache:{provider:'gemini',id:'static'}})
  assert.equal(google.settings.promptCache,undefined)
  google.settings.promptCache={provider:'gemini',id:'static'}
  assert.deepEqual(configured(google,[]).promptCache,google.settings.promptCache)
  assert.equal(configured({...google,vcs:'B'},[{...b,locked:false}]).promptCache,undefined)
})

test('uso válido é mantido mesmo com uma contagem de cache inconsistente',async()=>{
  for(const cached of [-20,6,0.5,NaN]){
    const {rows:[row]}=await run(team([worker('A')]),async function*(){
      yield {type:'usage',input:5,output:4,cached}
      yield {type:'text',delta:'ok'}
      yield {type:'done'}
    })
    assert.equal(row.status,'done')
    assert.deepEqual([row.input,row.output,row.cached,row.measured],[5,4,0,1])
  }
})

test('o relatório isola os eventos e o texto do repasse mesmo quando a interface altera uma cópia',async()=>{
  const group=team(['A','B','C'].map(name=>worker(name)),2)
  const prompts:string[]=[]
  const result=await run(group,async function*(request){
    prompts.push(request.messages[0].text)
    yield {type:'activity',label:'Lendo'}
    yield {type:'activity',label:'Lendo'}
    yield {type:'search',query:'consulta'}
    yield {type:'activity',label:'Lendo'}
    yield {type:'text',delta:'\ud83d'}
    yield {type:'text',delta:'\ude00'}
    yield {type:'done'}
  },undefined,report=>{
    for(const row of report.rows){
      row.events.push('fora')
      row.text='alterado'
      row.status='error'
    }
  })
  assert.match(prompts[2],/B\n😀\n\nC\n😀/)
  for(const row of result.rows){
    assert.equal(row.status,'done')
    assert.equal(row.text,'😀')
    assert.deepEqual(row.events,['Lendo','consulta','Lendo'])
  }
})

test('o limite exato inclui sistema, mensagem com campo de anexos e esquema de ferramentas',()=>{
  const request:ChatRequest={...settings,system:'s',messages:[{role:'user',text:'',files:[]}],
    capabilities:[{name:'test',description:'á',parameters:{}}]}
  const schema=messageSize({text:JSON.stringify(request.capabilities)})
  const system=messageSize({text:request.system})
  const tokens=schema.cost+system.cost+3*4,bytes=schema.bytes+system.bytes
  assert.equal(logic().team_fits(request,tokens,bytes,messageSize),true)
  assert.equal(logic().team_fits(request,tokens-1,bytes,messageSize),false)
  assert.equal(logic().team_fits(request,tokens,bytes-1,messageSize),false)
})

test('limites de execução e janela são verificados antes do envio e após receber contribuições',async()=>{
  const a=worker('A'),b=worker('B')
  const group=team([a,b],1)
  for(const patch of [{members:[]},{members:Array(9).fill(a)},{parallel:5},{parallel:0},{rounds:5},
    {cap:97},{strategy:3},{cap:1},{rounds:1.5},{parallel:NaN},{strategy:2**32},{cap:2**32+2}]){
    assert.throws(()=>schedule({...group,...patch}),/limites/)
  }
  assert.throws(()=>prepareTeam(group,{...assignment,task:' '},suffix),/tarefa/)
  const current=configured(b,[])
  b.window=getModel(current.model).context+1
  assert.equal(room(b,current),0)
  b.window=current.maxTokens!
  assert.throws(()=>prepareTeam(group,assignment,suffix),/janela/)
  b.window+=128
  assert.equal(room(b,current),128)
  assert.throws(()=>prepareTeam(group,{...assignment,context:'x'.repeat(3000)},suffix),/contexto/)
  const {rows}=await run(group,async function*(){
    yield {type:'text',delta:'x'.repeat(3000)}
    yield {type:'done'}
  })
  assert.deepEqual(rows.map(r=>[r.status,r.calls]),[['done',1],['error',0]])
  assert.match(rows[1].events.join(' '),/contexto/)
})

test('ações VCS contam no orçamento e acumulam uso e cache mesmo com limite ou uso parcial',async()=>{
  const a={...agent('A'),automate:true,skills:['s']}
  vcs(a)
  skill('Validar subtotais')
  const group=team([worker('A',a)])
  const sent:ChatRequest[]=[]
  async function* transport(request:ChatRequest):AsyncGenerator<ChatEvent>{
    sent.push(request)
    if(request.capabilities){
      yield {type:'usage',input:100,output:20,cached:40}
      yield {type:'invoke',name:request.capabilities[0].name,args:'{}'}
    }else{
      yield {type:'usage',input:140,output:10,cached:50}
      yield {type:'text',delta:'concluído'}
    }
    yield {type:'done',partialUsage:true}
  }
  const limited=(await run(group,transport)).rows[0]
  assert.equal(limited.status,'error')
  assert.match(limited.events.join(' '),/Limite de chamadas/)
  assert.deepEqual([sent.length,limited.calls,limited.input,limited.cached],[1,1,100,40])
  sent.length=0
  const row=(await run({...group,cap:2},transport)).rows[0]
  assert.equal(row.status,'done')
  assert.deepEqual([sent.length,row.calls,row.measured,row.input,row.output,row.cached],[2,2,2,240,30,90])
  assert.equal(sent[1].messages[0].files![0].data,'Validar subtotais')
  assert.ok(row.events.includes('Uso parcial'))
  group.members[0].window=group.members[0].settings.maxTokens!+256
  skill('x'.repeat(6000))
  const full=(await run({...group,cap:2},transport)).rows[0]
  assert.equal(full.calls,1)
  assert.equal(full.status,'error')
  assert.match(full.events.join(' '),/contexto/)
})

test('as janelas da equipe recusam frações, números com volta de 32 bits e valores convertíveis',()=>{
  const m=worker('A')
  const current=configured(m,[])
  for(const bad of [8192.5,Infinity,NaN,-1,2**32+8192]){
    assert.equal(room({...m,window:bad},current),0)
    assert.equal(room(m,{...current,maxTokens:bad}),0)
  }
  const stored=JSON.parse('{"window":"8192","maxTokens":"64"}')
  assert.equal(room({...m,window:stored.window},current),0)
  assert.equal(room(m,{...current,maxTokens:stored.maxTokens}),0)
  assert.equal(room({...m,window:17},{...current,maxTokens:16}),1)
})

test('uma configuração desbloqueada mantém as restrições do VCS sem alterar o perfil salvo',()=>{
  const profile={...agent('A'),locked:false}
  const m=worker('A',profile)
  m.settings={...m.settings,web:true,code:true,image:true,system:'Local'}
  const original=structuredClone({m,profile})
  vcs(profile)
  skill('Priorizar totais')
  const [participant]=prepareTeam(team([{...m,skills:['s','s']}]),assignment,suffix)
  assert.deepEqual(participant.s,configured(m,[profile]))
  assert.deepEqual([participant.s.web,participant.s.code,participant.s.image],[false,false,false])
  assert.equal(participant.s.system,profile.settings.system)
  assert.equal(participant.prompt('',false).text.split('Priorizar totais').length,2)
  assert.deepEqual({m,profile},original)
})

test('mudanças no VCS ou na Skill entre preparação e execução impedem o transporte',async()=>{
  const a=agent('A')
  const m=worker('M',a)
  m.skills=['s']
  const group=team([m])
  let sent=0
  for(const change of ['VCS','Skill']){
    vcs(a)
    skill('Antes')
    const participants=prepareTeam(group,assignment,suffix)
    if(change==='VCS')vcs({...a,name:'Outro'})
    else skill('Depois')
    const {rows}=await execute(group,assignment,suffix,participants,new AbortController().signal,()=>{},async function*(){
      sent++
      yield {type:'done'}
    })
    assert.equal(rows[0].status,'error')
    assert.ok(rows[0].events[0].includes(change))
  }
  assert.equal(sent,0)
})

test('respostas parciais, vazias e erros não alimentam o editor nem impedem o revisor independente',async()=>{
  for(const ending of ['interrompida','vazia','erro']){
    const group=team(['A','B','C'].map(name=>worker(name)),2)
    const {rows}=await run(group,async function*(request){
      if(request.messages[0].text.includes('Missão B')){
        if(ending==='erro')yield {type:'error',message:'indisponível'}
        else if(ending==='vazia')yield {type:'done'}
        else yield {type:'text',delta:'parcial'}
        return
      }
      yield {type:'text',delta:'sucesso'}
      yield {type:'done'}
    })
    assert.deepEqual(rows.map(r=>[r.status,r.calls]),[['error',1],['done',1],['skipped',0]])
    assert.match(rows[0].events.join(' '),ending==='erro'?/indisponível/:/incompleta|vazia/)
  }
})

test('cancelamento preserva uso recebido e impede chamadas seguintes',async()=>{
  const group=team([worker('A'),worker('B')],1)
  const controller=new AbortController()
  const signals:AbortSignal[]=[]
  const {rows}=await run(group,async function*(_input,signal){
    signals.push(signal)
    yield {type:'usage',input:12,output:3}
    yield {type:'text',delta:'parte'}
    controller.abort()
    yield {type:'text',delta:'descartar'}
  },controller.signal)
  assert.equal(signals.length,1)
  assert.equal(signals[0],controller.signal)
  assert.ok(signals[0].aborted)
  assert.deepEqual(rows.map(r=>[r.status,r.calls]),[['cancelled',1],['cancelled',0]])
  assert.equal(rows[0].text,'parte')
  assert.equal(rows[0].input,12)
})

test('perfil ausente ou modelo inválido nunca substitui o destino pelo provedor padrão',()=>{
  const bad=agent('apagado')
  bad.settings.model='modelo-inexistente'
  const user=worker('A',bad)
  assert.equal(user.settings.model,bad.settings.model)
  assert.throws(()=>configured(user,[bad]),/indisponível/i)
  const plain=worker('B')
  assert.throws(()=>configured({...plain,vcs:'apagado'},[]),/VCS indisponível/)
  assert.throws(()=>configured({...plain,settings:{...plain.settings,provider:'groq'}},[]),/indisponível/i)
  const current=agent('atual')
  const saved=worker('C',current)
  saved.settings.web=true
  saved.settings.code=true
  const restored=configured(saved,[current])
  assert.equal(restored.web,false)
  assert.equal(restored.code,false)
})

test('um aviso interrompe o repasse entre provedores mesmo quando chega texto',async()=>{
  const result=await run(team([worker('A'),worker('B')],1),async function*(){
    yield {type:'text',delta:'Parcial'}
    yield {type:'warning',message:'Interrompido'}
    yield {type:'done'}
  })
  assert.deepEqual(result.rows.map(r=>r.status),['error','skipped'])
  assert.equal(result.rows[0].text,'Parcial')
  assert.equal(result.rows[1].calls,0)
})
