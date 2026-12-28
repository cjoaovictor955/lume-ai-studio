import assert from 'node:assert/strict'
import test from 'node:test'
import { getModel, withModel } from '../../shared/models.ts'
import { validPromptCache } from '../../shared/promptCache.ts'
import type { ChatRequest, Settings } from '../../shared/types.ts'
import { anthropic } from '../../server/providers/anthropic.ts'
import { gemini } from '../../server/providers/gemini.ts'
import { openai } from '../../server/providers/openai.ts'
import { PublicError } from '../../server/transport.ts'
import { chatDefaults, restoreSettings, storedSettings } from '../../src/chat/chat.ts'
import { agentSettings, duplicateAgent } from '../../src/vcs/vcsHistory.ts'

const claude='claude-sonnet-5-6', gpt='gpt-6.3-astra', google='@gemini:gemini-3.8-flash'
const messages:ChatRequest['messages']=[
  {role:'user',text:'',files:[{name:'base.txt',mime:'text/plain',data:'Base'}]},
  {role:'assistant',text:'OK'},{role:'user',text:'Nova pergunta'},
]
const system='  Instruções literais.\n'
const explicit={provider:'openai',mode:'explicit',ttl:'12h',key:'grupo_1'} as const
const resource={provider:'gemini',id:'1234'} as const
const marker={provider:'anthropic',mode:'explicit',ttl:'5m'} as const

function settings(id:string,promptCache?:Settings['promptCache']):Settings {
  return {...withModel(getModel(id)),promptCache}
}

test('Apenas o mesmo modelo restaura a política. Cache remoto não se torna padrão para novos chats',()=>{
  for (const s of [settings(claude,marker),settings(gpt,explicit),settings(google,resource)]) {
    const restored=restoreSettings(JSON.parse(JSON.stringify(storedSettings(s))))
    assert.deepEqual(restored.promptCache,s.promptCache)
    assert.equal(withModel(getModel('gpt-6.2-sol'),restored).promptCache,undefined)
    assert.equal(withModel(getModel('openai/gpt-oss-20b'),restored).promptCache,undefined)
    assert.deepEqual(chatDefaults(restored).promptCache,s.provider==='gemini'?undefined:s.promptCache)
    assert.deepEqual(restored.promptCache,s.promptCache)
  }
  const source={id:'a',name:'VCS',description:'',locked:false,settings:settings(gpt,explicit),docs:[]}
  assert.deepEqual(agentSettings(duplicateAgent(source,'B')).promptCache,explicit)
  assert.equal(restoreSettings({...settings(google,resource),system}).promptCache,undefined)
})

test('Cada modelo restringe retenção, modo e identificador inclusive em snapshots',()=>{
  const long={provider:'openai',retention:'24h'}
  const memory={provider:'openai',retention:'in_memory'}
  for (const [id,a,b,c] of [
    ['gpt-5.4-mini',true,false,false],['gpt-5.4',true,true,false],['gpt-5.5',false,true,false],
    ['@openai:gpt-5.6-sol-2026-12-01',false,false,true],['gpt-6.2-astra',false,false,true],
    ['@paint:openai:gpt-image-2',false,false,false],['@openrouter:openai/gpt-5.4',false,false,false],
  ] as const) {
    assert.deepEqual([memory,long,explicit].map(value=>validPromptCache(getModel(id),value)),[a,b,c],id)
  }
  for (const key of ['','sk-invalid','x'.repeat(65),'space here','\n',32,null]) {
    assert.equal(validPromptCache(getModel(gpt),{...explicit,key}),false)
  }
  assert.equal(validPromptCache(getModel(claude),{...marker,ttl:'30m'}),false)
  assert.equal(validPromptCache(getModel(google),{...resource,id:'../123'}),false)
})

test('Adaptadores enviam somente os campos escolhidos e marcam um único bloco, sem alterar o histórico',async t=>{
  // Stop immediately after serialization to exercise all providers without a network call.
  const stop=new Error('captured')
  const fetch=t.mock.method(globalThis,'fetch',async (_url:string,_init:RequestInit)=>{throw stop})
  async function body(s:Settings) {
    const adapter=s.provider==='openai'?openai:s.provider==='gemini'?gemini:anthropic
    const request={...s,messages}
    const snapshot=structuredClone(request)
    await assert.rejects(adapter(request,'fixture',new AbortController().signal).next(),stop)
    assert.deepEqual(request,snapshot)
    return JSON.parse(String(fetch.mock.calls.at(-1)!.arguments[1]!.body))
  }
  for (const id of [claude,gpt,google]) {
    const defaults=await body({...settings(id),system})
    assert.doesNotMatch(JSON.stringify(defaults),/cache_control|prompt_cache|cachedContent/)
  }
  const modern=await body({...settings(gpt,explicit),system})
  assert.equal(modern.store,false)
  assert.equal(modern.prompt_cache_key,'grupo_1')
  assert.deepEqual(modern.prompt_cache_options,{mode:'explicit',ttl:'12h'})
  assert.equal(modern.instructions,undefined)
  assert.deepEqual(modern.input[0],{role:'developer',content:[{type:'input_text',text:system,prompt_cache_breakpoint:{mode:'explicit'}}]})
  assert.equal(modern.input.length,messages.length+1)
  const fallback=await body(settings(gpt,explicit))
  assert.equal(fallback.input[0].content[0].prompt_cache_breakpoint.mode,'explicit')
  assert.equal(fallback.input.at(-1).content[0].prompt_cache_breakpoint,undefined)
  const implicit=await body({...settings(gpt,{...explicit,mode:'implicit',ttl:'30m'}),system})
  assert.deepEqual(implicit.prompt_cache_options,{mode:'implicit',ttl:'30m'})
  assert.equal(implicit.instructions,system)
  assert.doesNotMatch(JSON.stringify(implicit),/prompt_cache_breakpoint/)
  const legacy=await body(settings('gpt-5.4',{provider:'openai',key:'pref',retention:'24h'}))
  assert.equal(legacy.prompt_cache_key,'pref')
  assert.equal(legacy.prompt_cache_retention,'24h')
  assert.equal(legacy.prompt_cache_options,undefined)
  const manual=await body({...settings(claude,marker),system})
  assert.deepEqual(manual.system,[{type:'text',text:system,cache_control:{type:'ephemeral',ttl:'5m'}}])
  assert.equal(manual.cache_control,undefined)
  const file=await body(settings(claude,marker))
  assert.deepEqual(file.messages[0].content[0].cache_control,{type:'ephemeral',ttl:'5m'})
  const auto=await body({...settings(claude,{...marker,mode:'automatic',ttl:'1h'}),system})
  assert.deepEqual(auto.cache_control,{type:'ephemeral',ttl:'1h'})
  assert.equal(auto.system,system)
  const gem=await body(settings(google,resource))
  assert.equal(gem.cachedContent,'cachedContents/1234')
  assert.equal(gem.contents.length,messages.length)
})

test('A rota estática rejeita políticas incompatíveis antes da rede',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async ()=>{throw Error('unexpected')})
  for (const s of [settings('gemini-4-neon',resource),{...settings(google,resource),system},
    {...settings(google,resource),lab:true},{...settings(google,resource),code:true},
    {...settings(google,resource),capabilities:[{name:'tool',description:'',parameters:{}}]},
    settings(claude,explicit),settings('gpt-5.4-mini',explicit)]) {
    const adapter=s.provider==='openai'?openai:s.provider==='gemini'?gemini:anthropic
    await assert.rejects(adapter({...s,messages},'fixture',new AbortController().signal).next(),PublicError)
  }
  assert.equal(fetch.mock.callCount(),0)
})
