import {webLogin} from './googleWeb.ts'

type Client = { client_id:string, client_secret:string }
export type Session = {token:string, expires:number, web?:boolean, client?:Client, refresh?:string}
type Bridge = {
  postMessage:(message:string)=>void
  addEventListener:(type:'message',fn:(e:MessageEvent)=>void)=>void
  removeEventListener:(type:'message',fn:(e:MessageEvent)=>void)=>void
}
const bridge=()=> (window as Window & {chrome?:{webview?:Bridge}}).chrome?.webview
export const desktop=()=>!!bridge()
const reconnect='Acesso ao Drive indisponível. Confira a configuração do Google e reconecte a conta.'
function encode(bytes:Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
}
async function exchange(client:Client,fields:Record<string,string>):Promise<Session> {
  const response=await fetch('https://oauth2.googleapis.com/token',{
    method:'POST',credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(30000),
    body:new URLSearchParams({...client,...fields})
  })
  if(!response.ok) throw Error(reconnect)
  const data=await response.json()
  const refresh=data.refresh_token || fields.refresh_token
  if(!refresh || !data.access_token || !(data.expires_in>60)) throw Error(reconnect)
  return {client,refresh,token:data.access_token,expires:Date.now()+(data.expires_in-60)*1000}
}
function android(interactive:boolean):Promise<Session> {
  return new Promise((resolve,reject)=>{
    const finish=(e?:Event)=>{
      clearTimeout(timer)
      window.removeEventListener('lume-google',finish)
      const token=(e as CustomEvent<string>|undefined)?.detail
      if(token) resolve({token,expires:Date.now()+3300000})
      else reject(Error(reconnect))
    }
    const timer=setTimeout(finish,180000)
    window.addEventListener('lume-google',finish)
    if(window.prompt('lume-google',interactive?'login':'refresh')!=='started') finish()
  })
}
export async function renew(session:Session) {
  if(session.expires>Date.now()) return
  if(session.web) throw Error('Sua sessão do Google expirou. Abra a conta e reconecte o Drive.')
  const fresh=session.client && session.refresh?
    await exchange(session.client,{grant_type:'refresh_token',refresh_token:session.refresh}):await android(false)
  Object.assign(session,fresh)
}
export async function login(file?:File):Promise<Session> {
  const host=bridge()
  if(!host) return location.origin==='https://lume.invalid'?android(true):webLogin()
  let config
  try {
    if(file && file.size<=32768) config=JSON.parse(await file.text()).installed
  } catch { throw Error('JSON OAuth inválido.') }
  if(!/^[\w-]{5,150}\.apps\.googleusercontent\.com$/.test(config?.client_id) || typeof config?.client_secret!=='string' || !config.client_secret)
    throw Error('Selecione o JSON OAuth de aplicativo para computador do Google Cloud.')
  const client:Client={client_id:config.client_id,client_secret:config.client_secret}
  const state=encode(crypto.getRandomValues(new Uint8Array(32)))
  const verifier=encode(crypto.getRandomValues(new Uint8Array(32)))
  const challenge=encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))))
  const url=await new Promise<URL>((resolve,reject)=>{
    function receive(e?:MessageEvent) {
      clearTimeout(timer)
      host?.removeEventListener('message',receive)
      if(!/^http:\/\/127\.0\.0\.1:\d{1,5}\/\?/.test(e?.data)) return reject(Error('Login cancelado ou expirado.'))
      resolve(new URL(e!.data))
    }
    const timer=setTimeout(receive,185000)
    host.addEventListener('message',receive)
    host.postMessage(['google',client.client_id,state,challenge].join(':'))
  })
  const code=url.searchParams.get('code')
  if(url.searchParams.get('state')!==state || !code || url.searchParams.has('error')) throw Error('Login cancelado ou inválido.')
  return exchange(client,{grant_type:'authorization_code',code,redirect_uri:url.origin+'/',code_verifier:verifier})
}
