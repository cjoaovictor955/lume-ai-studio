import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer} from 'vite'
import {queryBalance} from '../../server/providers/balance.ts'

const signal=new AbortController().signal
test('DeepSeek preserva moedas e saldo zero sem repassar o corpo bruto',t=>{
  const mock=t.mock.method(globalThis,'fetch',async()=>Response.json({balance_infos:[
    {currency:'CNY',total_balance:'0.00'},{currency:'USD',total_balance:'2.51'},{currency:'USD',total_balance:''}
  ],ignored:'private'}))
  return queryBalance('deepseek','fixture',signal).then(result=>{
    assert.deepEqual(result,{status:'ok',funds:[{scope:'account',currency:'CNY',amount:0},{scope:'account',currency:'USD',amount:2.51}]})
    const [url,options]=mock.mock.calls[0].arguments
    assert.equal(url,'https://api.deepseek.com/user/balance')
    assert.equal(options?.redirect,'error')
    assert.equal(options?.credentials,'omit')
  })
})
test('OpenRouter diferencia saldo, teto da chave e ausência de teto',async t=>{
  const responses=[Response.json({data:{total_credits:12,total_usage:3}}),new Response(null,{status:403}),
    Response.json({data:{limit_remaining:0}}),new Response(null,{status:403}),Response.json({data:{limit_remaining:null}})]
  t.mock.method(globalThis,'fetch',async()=>responses.shift()!)
  const read=()=>queryBalance('openrouter','fixture',signal)
  assert.deepEqual((await read()).funds,[{amount:9,scope:'account',currency:'USD'}])
  assert.deepEqual((await read()).funds,[{amount:0,scope:'key',currency:'USD'}])
  assert.equal((await read()).status,'uncapped')
})
test('Falhas não viram saldo zero nem revelam credenciais',async t=>{
  const replies=[401,429,503]
  const mock=t.mock.method(globalThis,'fetch',async()=>{
    if(!replies.length)throw Error('private')
    return new Response('private',{status:replies.shift()})
  })
  await queryBalance('openai','fixture',signal)
  await queryBalance('deepseek','',signal)
  assert.equal(mock.mock.callCount(),0)
  for(const status of ['denied','limited','unavailable','unavailable'])
    assert.deepEqual(await queryBalance('openrouter','fixture',signal),{funds:[],status})
  assert.equal(mock.mock.callCount(),4)
})
test('Estimativa local desconta apenas o gasto novo e detecta redução de histórico',async()=>{
  const vite=await createServer({configFile:false,server:{middlewareMode:true,hmr:false,ws:false,watch:null},optimizeDeps:{noDiscovery:true}})
  try{
    const {estimateAvailable}=await vite.ssrLoadModule('/src/usage/Balance.tsx')
    const base={amount:10,spent:4}
    assert.equal(estimateAvailable(base,4),10)
    assert.equal(estimateAvailable(base,5.5),8.5)
    assert.equal(estimateAvailable(base,2),undefined)
    assert.equal(estimateAvailable(base,30),0)
  }finally{await vite.close()}
})
