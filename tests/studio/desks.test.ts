import test,{afterEach,beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {getModel,withModel} from '../../shared/models.ts'
import {DeskWriter,readDesk,writeDesk,type Desk} from '../../src/studio/desks.ts'
import {member} from '../../src/studio/team.ts'

function desk(task:string):Desk{
  const worker=member('Revisor',withModel(getModel('gpt-6.3-astra')))
  worker.skills=['local']
  return {task,tasks:[{id:'item',text:'Verificar',done:false}],notes:true,
    team:{members:[worker],strategy:1,rounds:1,parallel:1,cap:1},
    history:[{task,created:123,rows:[{name:'Revisor',model:'Astra',text:'ok',round:1,calls:1,
      status:'done',events:['Consulta'],input:15,output:5,cached:4,measured:1}]}]}
}

const prior=Object.getOwnPropertyDescriptor(globalThis,'indexedDB')
beforeEach(()=>{
  Object.defineProperty(globalThis,'indexedDB',{value:new IDBFactory(),configurable:true})
})
afterEach(()=>{
  if(prior)Object.defineProperty(globalThis,'indexedDB',prior)
  else Reflect.deleteProperty(globalThis,'indexedDB')
})

test('salva projeto, equipe e histórico isolados por chave sem compartilhar referências em memória',async()=>{
  const key='perfil-a/work/projeto'
  assert.equal(await readDesk(key),undefined)
  const original=desk('Primeira')
  const revision=await writeDesk(key,original)
  const saved=await readDesk(key)
  assert.deepEqual(saved,{key,data:original,revision})
  const other=desk('Outra')
  for(const otherKey of ['perfil-a/code/projeto','perfil-b/work/projeto','perfil-a/work/outro']){
    await writeDesk(otherKey,other)
    assert.deepEqual((await readDesk(otherKey))?.data,other)
  }
  saved!.data.team.members[0].skills.push('temporária')
  saved!.data.history[0].rows[0].events.length=0
  assert.deepEqual((await readDesk(key))?.data,original)
})

test('duas abas com a mesma revisão produzem uma gravação e um conflito, sem sobrescrever a vencedora',async()=>{
  const key='work'
  const revision=await writeDesk(key,desk('Inicial'))
  const candidates=[desk('A'),desk('B')]
  const results=await Promise.allSettled(candidates.map(data=>writeDesk(key,data,revision)))
  const winner=results.findIndex(r=>r.status==='fulfilled')
  assert.ok(winner>=0)
  const success=results[winner],failure=results[1-winner]
  assert.ok(success.status==='fulfilled' && failure.status==='rejected')
  assert.match(failure.reason.message,/Outra aba/)
  assert.notEqual(success.value,revision)
  await assert.rejects(writeDesk(key,desk('Sem revisão')),/Outra aba/)
  assert.deepEqual(await readDesk(key),{key,data:candidates[winner],revision:success.value})
})

test('flush aguarda edições agrupadas e o escritor reutiliza a última revisão após nova edição',async()=>{
  const writer=new DeskWriter('code')
  const initial=desk('Um')
  const latest={...initial,task:'Três',notes:false}
  const first=writer.save(initial)
  const flush=writer.flush()
  const middle=writer.save({...initial,task:'Dois'})
  const final=writer.save(latest)
  await flush
  assert.deepEqual((await readDesk('code'))?.data,latest)
  await Promise.all([first,middle,final])
  const next={...latest,tasks:[{...latest.tasks[0],done:true}]}
  await writer.save(next)
  await writer.flush()
  assert.deepEqual((await readDesk('code'))?.data,next)
})

test('flush posterior a um conflito ainda denuncia a gravação perdida e preserva os dados da outra aba',async()=>{
  const key='work'
  const revision=await writeDesk(key,desk('Inicial'))
  const writer=new DeskWriter(key,revision)
  const outside=desk('Outra aba')
  const updated=await writeDesk(key,outside,revision)
  await assert.rejects(writer.save(desk('Local')),/Outra aba/)
  await assert.rejects(writer.flush(),/Outra aba/)
  assert.deepEqual(await readDesk(key),{key,data:outside,revision:updated})
  const reopened=new DeskWriter(key,updated)
  await reopened.save({...outside,task:'Recuperada'})
  await reopened.flush()
  assert.equal((await readDesk(key))?.data.task,'Recuperada')
})
