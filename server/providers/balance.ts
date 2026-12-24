import {isRecord} from '../transport.ts'

export type Funds={scope:'account'|'key',currency:'USD'|'CNY',amount:number}
export type Balance={funds:Funds[],status:'ok'|'unavailable'|'denied'|'limited'|'uncapped'}
export function supported(provider:string):provider is 'deepseek'|'openrouter' {
  return provider==='deepseek'||provider==='openrouter'
}

export async function queryBalance(provider:string,key:string,signal:AbortSignal):Promise<Balance>{
  const funds:Funds[]=[]
  if(!supported(provider)||!key)return {funds,status:'unavailable'}
  const options={signal,headers:{Authorization:'Bearer '+key},redirect:'error',cache:'no-store',
    credentials:'omit',referrerPolicy:'no-referrer'} as const
  try {
    let response=await fetch(provider==='deepseek'?'https://api.deepseek.com/user/balance':'https://openrouter.ai/api/v1/credits',options)
    const perKey=provider==='openrouter' && response.status===403
    if(perKey){
      await response.body?.cancel()
      response=await fetch('https://openrouter.ai/api/v1/key',options)
    }
    if(!response.ok){
      await response.body?.cancel()
      return {funds,status:response.status===429?'limited':[401,403].includes(response.status)?'denied':'unavailable'}
    }
    const body:unknown=await response.json()
    if(!isRecord(body))return {funds,status:'unavailable'}
    if(provider==='deepseek' && Array.isArray(body.balance_infos)){
      for(const row of body.balance_infos){
        if(!isRecord(row))continue
        const {currency,total_balance:value}=row
        if((currency==='USD'||currency==='CNY') && typeof value==='string' && /^-?\d+(\.\d+)?$/.test(value) && Number.isFinite(Number(value)))
          funds.push({scope:'account',currency,amount:Number(value)})
      }
    }else if(provider==='openrouter' && isRecord(body.data)){
      const {total_credits,total_usage,limit_remaining}=body.data
      if(perKey && limit_remaining===null)return {funds,status:'uncapped'}
      const amount=perKey?limit_remaining:typeof total_credits==='number' && typeof total_usage==='number'?total_credits-total_usage:null
      if(typeof amount==='number' && Number.isFinite(amount))funds.push({scope:perKey?'key':'account',currency:'USD',amount})
    }
  } catch {return {funds,status:'unavailable'}}
  return {funds,status:funds.length?'ok':'unavailable'}
}
