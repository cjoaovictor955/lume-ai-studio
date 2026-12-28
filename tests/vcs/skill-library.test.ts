import test from 'node:test'
import assert from 'node:assert/strict'
import {logic} from '../../src/platform/logic.ts'
import {installSkill,readLibrary,selectedSkills} from '../../src/studio/library.ts'

test('catálogo local oferece Skills e Habilidades distintas e compatíveis com a Oficina',()=>{
  const all=logic().skill_catalog('','')
  const skills=logic().skill_catalog('','skill')
  const abilities=logic().skill_catalog('','ability')
  assert.ok(all.length>=40 && skills.length>=20 && abilities.length>=20)
  assert.equal(skills.length+abilities.length,all.length)
  assert.equal(new Set(all.map(x=>x.name)).size,all.length)
  assert.equal(new Set(all.map(x=>x.text)).size,all.length)
  for(const item of all){
    assert.equal(item.text.split('\n')[0],item.name)
    assert.ok(item.text.length>100)
    assert.ok(item.category)
  }
})

test('busca combina termos, categoria e tipo ignorando acentos e caixa',()=>{
  const query='  REGRESSAO    cóDigo  '
  const found=logic().skill_catalog(query,'skill')
  assert.ok(found.some(x=>x.name==='Teste de regressão'))
  assert.ok(found.every(x=>x.kind==='skill'))
  assert.deepEqual(logic().skill_catalog('zz40-desconhecido',''),[])
  assert.deepEqual(logic().skill_catalog('','unknown'),[])
})

test('instala na Oficina do perfil e recusa seleções removidas ou gravação desatualizada',t=>{
  const store=new Map<string,string>()
  const host=new EventTarget()
  let updates=0
  host.addEventListener('lume-profile',()=>updates++)
  const local={getItem:(key:string)=>store.get(key)??null,setItem:(key:string,value:string)=>store.set(key,value)}
  for(const [key,value] of Object.entries({localStorage:local,window:host})){
    const old=Object.getOwnPropertyDescriptor(globalThis,key)
    Object.defineProperty(globalThis,key,{value,configurable:true})
    t.after(()=>{if(old) Object.defineProperty(globalThis,key,old)
      else Reflect.deleteProperty(globalThis,key)})
  }
  const original={id:'custom',name:'Minha Skill',text:'Minha orientação'}
  store.set('lume.skills.1.a',JSON.stringify([original]))
  const before=readLibrary('.a')
  const entry=logic().skill_catalog('','ability')[0]
  const item=installSkill('.a',before,entry)
  assert.equal(updates,1)
  assert.equal(item.text,entry.text)
  assert.deepEqual(JSON.parse(store.get('lume.skills.1.a')!),[item,original])
  assert.deepEqual(selectedSkills('.a',['custom',item.id,'custom']),[original,item])
  assert.throws(()=>selectedSkills('.b',[item.id]))
  assert.throws(()=>installSkill('.a',before,entry))
  assert.equal(updates,1)
  store.set('lume.skills.1.a',JSON.stringify([original]))
  assert.throws(()=>selectedSkills('.a',[item.id]))
  store.set('lume.skills.1.a',JSON.stringify([original,original]))
  assert.throws(()=>selectedSkills('.a',['custom']))
})
