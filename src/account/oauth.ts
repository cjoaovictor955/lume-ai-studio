import {webLogin} from './googleWeb.ts'
import {t} from '../ui/i18n.ts'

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
export async function readDesktopClient(file?:File):Promise<Client> {
  if(!file) throw Error(t('Selecione o JSON OAuth para computador.', 'Select the desktop OAuth JSON.', 'Selecciona el JSON OAuth de escritorio.'))
  if(file.size>32768) throw Error(t('O JSON OAuth excede 32 KiB.', 'The OAuth JSON exceeds 32 KiB.', 'El JSON OAuth supera los 32 KiB.'))
  let text:string
  try {
    text=(await file.text()).trim()
  } catch { throw Error(t('Não foi possível ler o arquivo. Selecione-o novamente.', 'Could not read the file. Select it again.', 'No se pudo leer el archivo. Vuelve a seleccionarlo.')) }
  if(!text) throw Error(t('O arquivo está vazio.', 'The file is empty.', 'El archivo está vacío.'))
  let data:unknown
  try { data=JSON.parse(text) }
  catch { throw Error(t('JSON OAuth inválido. Baixe o arquivo novamente.', 'Invalid OAuth JSON. Download the file again.', 'JSON OAuth inválido. Descarga el archivo de nuevo.')) }
  const config=data && typeof data==='object' && 'installed' in data ? data.installed : null
  if(!config || typeof config!=='object' || Array.isArray(config))
    throw Error(t('Use o JSON OAuth de aplicativo para computador do Google Cloud.', 'Use the desktop app OAuth JSON from Google Cloud.', 'Usa el JSON OAuth de aplicación de escritorio de Google Cloud.'))
  if(!('client_id' in config) || typeof config.client_id!=='string' || !/^[\w-]{5,150}\.apps\.googleusercontent\.com$/.test(config.client_id))
    throw Error(t('ID do cliente OAuth ausente ou inválido.', 'Missing or invalid OAuth client ID.', 'ID de cliente OAuth ausente o no válido.'))
  if(!('client_secret' in config) || typeof config.client_secret!=='string' || !config.client_secret || /\s/.test(config.client_secret))
    throw Error(t('Segredo do cliente OAuth ausente ou inválido.', 'Missing or invalid OAuth client secret.', 'Secreto de cliente OAuth ausente o no válido.'))
  return {client_id:config.client_id,client_secret:config.client_secret}
}
export async function login(file?:File):Promise<Session> {
  const host=bridge()
  if(!host) return location.origin==='https://lume.invalid'?android(true):webLogin()
  const client=await readDesktopClient(file)
  const state=encode(crypto.getRandomValues(new Uint8Array(32)))
  const verifier=encode(crypto.getRandomValues(new Uint8Array(32)))
  const challenge=encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))))
  const url=await new Promise<URL>((resolve,reject)=>{
    function receive(e?:MessageEvent) {
      if(e && e.data!=='cancel' && (typeof e.data!=='string' || !e.data.startsWith('http://127.0.0.1:')))return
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
