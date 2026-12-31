import test,{afterEach,beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {getModel,withModel} from '../../shared/models.ts'
import {member} from '../../src/studio/team.ts'
import {activateDesk,readDesk,writeDesk,type Desk} from '../../src/studio/desks.ts'
import {deskCopies,deskPlan,restoreDeskCopy,type DeskBundle} from '../../src/studio/deskSync.ts'

const suffix='.profile'
const work=JSON.stringify([suffix,'work','project'])
const code=JSON.stringify([suffix,'code',''])
const original=Object.getOwnPropertyDescriptor(globalThis,'indexedDB')
function device(value=new IDBFactory()){
  Object.defineProperty(globalThis,'indexedDB',{configurable:true,value})
  return value
}
beforeEach(()=>{device()})
afterEach(()=>{
  if(original)Object.defineProperty(globalThis,'indexedDB',original)
  else Reflect.deleteProperty(globalThis,'indexedDB')
})

function desk(task:string):Desk{
  const worker=member('Revisor',withModel(getModel('gpt-6.3-astra')))
  worker.id='agent'
  worker.skills=['library']
  worker.vcs='preset'
  worker.settings.promptCache={provider:'openai',key:'project',mode:'explicit',ttl:'12h'}
  return {task,tasks:[{id:'todo',text:'Revisar',done:true}],excerpts:['Trecho escolhido'],notes:true,
    team:{members:[worker],strategy:0,parallel:1,rounds:1,cap:1},
    history:[{task,created:123,rows:[{name:'Revisor',model:'Astra',text:'Resultado '+task,
      round:1,calls:1,status:'done',events:['Consulta'],input:10,output:2,cached:3,measured:1}]}]}
}
function wire(...versions:Desk[]):DeskBundle{
  return {version:1,entries:[{mode:'work',project:'project',versions}]}
}

// Use the original v1 schema directly so a change in the current writer
// cannot accidentally make this legacy compatibility test pass.
async function legacy(write:(tx:IDBTransaction)=>void){
  await new Promise<void>((ok,fail)=>{
    const request=indexedDB.open('lume-teams',1)
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('desks',{keyPath:'key'})
      request.result.createObjectStore('reports')
    }
    request.onerror=()=>fail(request.error)
    request.onsuccess=()=>{
      const db=request.result,tx=db.transaction(['desks','reports'],'readwrite')
      tx.onabort=()=>{db.close();fail(tx.error)}
      tx.oncomplete=()=>{db.close();ok()}
      write(tx)
    }
  })
}

test('mantém chaves e revisões preexistentes mesmo após sincronizar em uma versão mais recente',async()=>{
  const old=desk('Antigo')
  delete old.excerpts
  const {history,...draft}=old
  await legacy(tx=>{
    tx.objectStore('desks').put({key:work,revision:'anterior',data:draft})
    tx.objectStore('reports').put(history,work)
  })
  const plan=await deskPlan(suffix)
  assert.equal(plan.data.entries[0].versions[0].history[0].rows[0].text,'Resultado Antigo')
  await plan.commit()
  assert.deepEqual(await readDesk(work),{key:work,data:old,revision:'anterior'})
  await writeDesk(work,{...old,task:'Ainda editável'},'anterior')
  assert.equal((await readDesk(work))?.data.task,'Ainda editável')
})

test('revalida cópias alteradas no disco e bloqueia caminhos locais usados como IDs de projeto',async()=>{
  await (await deskPlan(suffix,wire(desk('Atual'),desk('Cópia')))).commit()
  const copies=await deskCopies(work)
  Object.assign(copies[0].data.team.members[0].settings,{apiKey:'SEGREDO'})
  await legacy(tx=>tx.objectStore('reports').put(copies,['drive',work]))
  assert.doesNotMatch(JSON.stringify((await deskPlan(suffix)).data),/SEGREDO/)
  copies[0].data.task='Alteração externa'
  await legacy(tx=>tx.objectStore('reports').put(copies,['drive',work]))
  await assert.rejects(deskPlan(suffix),/Cópia de projeto inválida/)
  await assert.rejects(deskCopies(work),/Cópia de projeto inválida/)
  assert.equal((await readDesk(work))?.data.task,'Atual')
  device()
  await writeDesk(JSON.stringify([suffix,'code','D:/pasta']),desk('Inválido'))
  await assert.rejects(deskPlan(suffix),/inválidos/)
})

test('lê o banco v1, separa contas e exclui arquivos, permissões, conexões e estado transitório',async()=>{
  const data=desk('Objetivo')
  Object.assign(data,{files:['LOCAL'],handle:{path:'LOCAL'},running:'LOCAL'})
  Object.assign(data.team.members[0].settings,{apiKey:'LOCAL',base:'LOCAL',vcs:{automatic:'LOCAL'}})
  Object.assign(data.history[0].rows[0],{attachments:['LOCAL']})
  const revision=await writeDesk(work,data)
  await writeDesk(code,desk('Código'))
  await writeDesk(JSON.stringify(['.profile2','work','project']),desk('LOCAL'))
  await writeDesk(JSON.stringify(['','work','']),desk('LOCAL'))
  const plan=await deskPlan(suffix)
  assert.equal(plan.changed,true)
  assert.equal(plan.data.entries.length,2)
  const json=JSON.stringify(plan.data)
  assert.doesNotMatch(json,/LOCAL|\.profile/)
  await plan.verify()
  await plan.commit()
  assert.deepEqual(await readDesk(work),{key:work,data,revision})
  const copy=JSON.parse(json)
  device()
  const download=await deskPlan(suffix,copy)
  assert.equal(download.changed,false)
  assert.equal(download.imports,2)
  await download.commit()
  assert.deepEqual(JSON.parse(JSON.stringify((await readDesk(work))?.data)),JSON.parse(JSON.stringify(desk('Objetivo'))))
  assert.equal((await readDesk(code))?.data.task,'Código')
  assert.equal((await deskPlan('.profile2')).data.entries.length,0)
  assert.equal((await deskPlan(suffix,copy)).imports,0)
})

test('duas edições simultâneas mantêm a versão local e uma cópia completa recuperável, sem duplicação',async()=>{
  const laptop=device()
  const initial=await writeDesk(work,desk('Base'))
  const first=await deskPlan(suffix)
  await first.commit()
  const phone=device()
  await (await deskPlan(suffix,first.data)).commit()
  const mobile=await writeDesk(work,desk('Celular'),(await readDesk(work))?.revision)
  const second=await deskPlan(suffix,first.data)
  await second.commit()
  assert.equal((await deskCopies(work)).length,0)
  device(laptop)
  const local=await writeDesk(work,desk('Computador'),initial)
  const merge=await deskPlan(suffix,second.data)
  assert.equal(merge.copies,1)
  await merge.commit()
  const [copy]=await deskCopies(work)
  assert.equal(copy.data.task,'Celular')
  assert.equal(copy.data.history[0].rows[0].text,'Resultado Celular')
  assert.equal((await readDesk(work))?.data.task,'Computador')
  const again=await deskPlan(suffix,merge.data)
  assert.equal(again.changed,false)
  assert.equal(again.imports,0)
  await again.commit()
  assert.deepEqual(await deskCopies(work),[copy])
  device(phone)
  await (await deskPlan(suffix,merge.data)).commit()
  assert.notEqual((await readDesk(work))?.revision,mobile)
  assert.equal((await readDesk(work))?.data.task,'Computador')
  assert.deepEqual(await deskCopies(work),[copy])
  device(laptop)
  await assert.rejects(restoreDeskCopy(work,copy.revision,initial),/mudou/)
  await restoreDeskCopy(work,copy.revision,local)
  assert.equal((await readDesk(work))?.data.task,'Celular')
  assert.deepEqual((await deskCopies(work)).map(c=>c.data.task),['Computador'])
  const restored=await deskPlan(suffix,merge.data)
  assert.equal(restored.data.entries[0].versions.length,2)
  assert.equal(restored.data.entries[0].versions[0].task,'Celular')
  await restored.commit()
  assert.equal((await deskPlan(suffix,restored.data)).changed,false)
})

test('confirma revisões dentro da transação e aborta todo o lote se uma mesa mudou',async()=>{
  const remote=wire(desk('Remoto'))
  remote.entries.push({mode:'code',project:'',versions:[desk('Novo')]})
  const plan=await deskPlan(suffix,remote)
  await plan.verify()
  await writeDesk(work,desk('Edição durante upload'))
  await assert.rejects(plan.verify(),/mudou/)
  await assert.rejects(plan.commit(),/mudou/)
  assert.equal(await readDesk(code),undefined)
  assert.equal((await readDesk(work))?.data.task,'Edição durante upload')
})

test('não substitui mesa ocupada e só aplica a mudança simples quando ela fica livre',async()=>{
  const plan=await deskPlan(suffix,wire(desk('Atualizada')))
  const release=activateDesk(work,()=>true)
  try{
    await assert.rejects(plan.commit(),/mudou/)
    assert.equal(await readDesk(work),undefined)
  }finally{release()}
  await plan.commit()
  assert.equal((await readDesk(work))?.data.task,'Atualizada')
})

test('mesa ocupada no início não bloqueia as demais e volta a receber alterações quando ficar livre',async()=>{
  const remote=wire(desk('Atualizada'))
  remote.entries.push({mode:'code',project:'',versions:[desk('Novo')]})
  const release=activateDesk(work,()=>true)
  try{
    const plan=await deskPlan(suffix,remote)
    assert.equal(plan.pending,true)
    assert.equal(plan.imports,1)
    assert.equal(plan.changed,false)
    await plan.commit()
    assert.equal(await readDesk(work),undefined)
    assert.equal((await readDesk(code))?.data.task,'Novo')
  }finally{release()}
  const next=await deskPlan(suffix,remote)
  assert.equal(next.pending,false)
  assert.equal(next.imports,1)
  await next.commit()
  assert.equal((await readDesk(work))?.data.task,'Atualizada')
})

test('importar o perfil local preserva a mesa da conta e a base do Drive',async()=>{
  const remote=wire(desk('Conta'))
  await (await deskPlan(suffix,remote)).commit()
  await writeDesk(JSON.stringify(['','work','project']),desk('Visitante'))
  const local=(await deskPlan('')).data
  await (await deskPlan(suffix,local,true)).commit()
  await (await deskPlan(suffix,local,true)).commit()
  assert.equal((await readDesk(work))?.data.task,'Conta')
  assert.deepEqual((await deskCopies(work)).map(c=>c.data.task),['Visitante'])
  const next=await deskPlan(suffix,wire(desk('Mais recente')))
  await next.commit()
  assert.equal((await readDesk(work))?.data.task,'Mais recente')
  assert.deepEqual((await deskCopies(work)).map(c=>c.data.task),['Visitante'])
})

test('recusa conteúdo inválido, inclusive em cópia secundária, antes de alterar a mesa',async()=>{
  const revision=await writeDesk(work,desk('Original'))
  const invalid=[
    null,{}, {version:2,entries:[]}, {version:1,entries:[{mode:'work',project:'',versions:[]}]},
    {version:1,entries:[...wire(desk('A')).entries,...wire(desk('B')).entries]},
    wire(desk('A'),{...desk('B'),excerpts:['x'.repeat(250_000),'!']}),
    wire({...desk('A'),team:{...desk('A').team,members:[]}}),
    wire({...desk('A'),history:[{task:'nome',created:0,rows:[]}]}),
    wire({...desk('A'),tasks:[{id:'a',text:'a',done:false},{id:'a',text:'b',done:false}]})
  ]
  for(const value of invalid)await assert.rejects(deskPlan(suffix,value),/inválidos/)
  assert.equal((await readDesk(work))?.revision,revision)
})

test('filtra chaves antes de ler o conteúdo e mantém a ordem UTF-16 do pacote',async()=>{
  const profile='.qa\ud800'
  const key=(project:string)=>JSON.stringify([profile,'work',project])
  const projects=['\ue000','😀','\udfff','a','\ufffd']
  for(const id of projects)await writeDesk(key(id),desk(id))
  // Unrelated drafts are intentionally malformed: reading one would reject the plan.
  const excluded=[
    JSON.stringify(['.qa\ufffd','work','outro']),
    JSON.stringify([profile,'work','recuo'],null,2),
    JSON.stringify([profile,'work','extra',0]),
    JSON.stringify([profile,'outro','id']),
    JSON.stringify([profile,'code',42]),'['
  ]
  await legacy(tx=>{
    for(const key of excluded)tx.objectStore('desks').put({key,data:{},revision:'legado'})
  })
  const plan=await deskPlan(profile)
  assert.deepEqual(plan.data.entries.map(e=>key(e.project)),projects.map(key).sort())
  await plan.commit()
  assert.equal((await deskPlan(profile,plan.data)).changed,false)
})

test('não propõe ao Drive uma mesclagem com mais versões do que o leitor aceita',async()=>{
  const local=desk('Edição local')
  const revision=await writeDesk(work,local)
  const remote={...desk('Remoto'),history:[],tasks:[]}
  const versions=Array.from({length:10_000},(_,i)=>({...remote,task:String(i)}))
  await assert.rejects(deskPlan(suffix,wire(...versions)),/limite/i)
  // The local head is already in this bundle. Count distinct revisions.
  const exact=await deskPlan(suffix,wire(local,...versions.slice(1)))
  assert.equal(exact.data.entries[0].versions.length,10_000)
  assert.deepEqual(await readDesk(work),{key:work,data:local,revision})
  assert.deepEqual(await deskCopies(work),[])
})

test('a união de projetos de duas origens respeita o limite do pacote',async()=>{
  const local=desk('Projeto local')
  const revision=await writeDesk(work,local)
  const remote={...desk('Remoto'),history:[],tasks:[]}
  const entries=Array.from({length:10_000},(_,i)=>({mode:'code',project:String(i),versions:[remote]}))
  await assert.rejects(deskPlan(suffix,{version:1,entries}),/limite/i)
  assert.deepEqual(await readDesk(work),{key:work,data:local,revision})
  assert.equal(await readDesk(JSON.stringify([suffix,'code','0'])),undefined)
})

test('uma nova sincronização invalida a anterior mesmo sem trocar a revisão do rascunho',async()=>{
  const current=desk('Local')
  const revision=await writeDesk(work,current)
  const delayed=await deskPlan(suffix,wire(current,desk('Antiga')))
  const newest=await deskPlan(suffix,wire(current,desk('Nova')))
  await delayed.verify()
  await newest.commit()
  assert.equal((await readDesk(work))?.revision,revision)
  await assert.rejects(delayed.verify(),/mudou/)
  await assert.rejects(delayed.commit(),/mudou/)
  assert.deepEqual((await deskCopies(work)).map(c=>c.data.task),['Nova'])
})
