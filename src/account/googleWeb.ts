import type {Session} from './oauth.ts'

// Public JavaScript client. This is not a credential for accessing a Drive.
const clientId='1095746492558-umra7tggrmo31vcrr7bimptl635pkfh8.apps.googleusercontent.com'
export const site='https://cjoaovictor955.github.io/lume-ai-studio/'
export const webEnabled=()=>location.origin===new URL(site).origin && location.pathname.startsWith('/lume-ai-studio/')
const scopes=['https://www.googleapis.com/auth/drive.appdata','https://www.googleapis.com/auth/drive.file']
type Grant={access_token?:string,expires_in?:number|string,scope?:string,error?:string,token_type?:string}
type GoogleOAuth={
  initTokenClient:(options:{
    client_id:string,scope:string,include_granted_scopes:boolean,prompt:'select_account',
    callback:(response:Grant)=>void,error_callback:(error:{type:string})=>void
  })=>{requestAccessToken:()=>void}
}
function sdk() {
  return (window as Window & {google?:{accounts?:{oauth2?:GoogleOAuth}}}).google?.accounts?.oauth2
}
let pending:Promise<void>|undefined
const loadError='Não foi possível carregar o login do Google. Confira a conexão e o bloqueador de conteúdo.'
export function loadGoogle():Promise<void> {
  if(!webEnabled()) return Promise.reject(Error('Abra a versão publicada do Lume para entrar.'))
  if(sdk()) return Promise.resolve()
  if(!pending) pending=new Promise<void>((resolve,reject)=>{
    const script=document.createElement('script')
    const timer=setTimeout(fail,15000)
    function fail() {
      clearTimeout(timer)
      script.remove()
      pending=undefined
      reject(Error(loadError))
    }
    script.src='https://accounts.google.com/gsi/client'
    script.referrerPolicy='strict-origin-when-cross-origin'
    script.async=true
    script.onload=()=>{clearTimeout(timer);if(sdk()) resolve();else fail()}
    script.onerror=fail
    document.head.appendChild(script)
  })
  return pending
}
// Called directly from the explicit user gesture. GIS owns the popup and checks its response.
export function webLogin():Promise<Session> {
  return new Promise((resolve,reject)=>{
    const google=sdk()
    if(!webEnabled() || !google) return reject(Error(loadError))
    const timer=setTimeout(()=>fail('Login expirado. Tente novamente.'),180000)
    function fail(message:string) {clearTimeout(timer);reject(Error(message))}
    try {
      google.initTokenClient({
        client_id:clientId,scope:scopes.join(' '),include_granted_scopes:false,prompt:'select_account',
        callback:grant=>{
          const allowed=grant.scope?.split(/\s+/) ?? []
          const seconds=Number(grant.expires_in)
          if(grant.error || !grant.access_token || grant.token_type?.toLowerCase()!=='bearer' ||
              !Number.isFinite(seconds) || seconds<=60 || !scopes.every(s=>allowed.includes(s)))
            return fail('O Google não concedeu as duas permissões do Drive. Autorize o acesso para sincronizar.')
          clearTimeout(timer)
          resolve({web:true,token:grant.access_token,expires:Date.now()+(seconds-60)*1000})
        },
        error_callback:({type})=>fail(type==='popup_failed_to_open'?'Permita pop-ups do Google neste site e tente novamente.':
          type==='popup_closed'?'Login cancelado. Seus chats continuam neste aparelho.':'Não foi possível concluir o login do Google.')
      }).requestAccessToken()
    } catch {fail(loadError)}
  })
}
