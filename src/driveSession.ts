import {loadGoogle,resumeGoogle} from './googleWeb.ts'
import {verifyDriveIdentity,type Account} from './sync.ts'
import {rotateLogin,unlock} from './vault.ts'

// Reuse a newer grant from another tab. If needed, ask GIS during the
// next activation, with no consent or account picker. Never retry a write.
export function driveSession(account:Account,ready:()=>void,required:()=>void,blocked:()=>boolean) {
  let disposed=false,busy=false,attempted='',loaded=false
  // Prepare the official SDK before the user returns to an expired session.
  void loadGoogle().then(()=>{loaded=true},()=>{loaded=false})
  const active=()=>!disposed && !busy && !document.hidden && navigator.onLine
  async function restore(){
    if(!active() || account.expires>Date.now())return
    busy=true
    try{
      const saved=await unlock('history-sync')
      const cached:Account|undefined=saved && JSON.parse(saved)
      if(disposed || !cached?.web || cached.id!==account.id)return
      if(cached.token!==account.token && cached.expires>Date.now()){
        await verifyDriveIdentity(cached)
        if(disposed)return
        account.token=cached.token;account.expires=cached.expires
        ready()
      }else if(!loaded){await loadGoogle();loaded=true}
    }catch{if(!disposed)required()}
    finally{busy=false}
  }
  async function activate(e:Event){
    if(!e.isTrusted || !active() || !loaded || blocked() || account.expires>Date.now() ||
      attempted===account.token || (e instanceof KeyboardEvent && (e.repeat || e.key!=='Enter')))return
    busy=true
    attempted=account.token
    try{
      const grant=await resumeGoogle(account)
      const saved=await unlock('history-sync')
      const cached:Account|undefined=saved && JSON.parse(saved)
      if(disposed || account.token!==attempted)return
      if(!saved || !cached?.web || cached.id!==account.id)throw Error('Conta alterada')
      const candidate={...cached,...grant}
      await verifyDriveIdentity(candidate)
      if(disposed)return
      if(!await rotateLogin(saved,JSON.stringify(candidate)))throw Error('Conta alterada')
      if(disposed)return
      Object.assign(account,grant,{email:candidate.email})
      ready()
    }catch{if(!disposed)required()}
    finally{busy=false}
  }
  const changed=()=>{if(!document.hidden)void restore()}
  window.addEventListener('click',activate,true)
  window.addEventListener('keydown',activate,true)
  window.addEventListener('focus',changed)
  window.addEventListener('online',changed)
  document.addEventListener('visibilitychange',changed)
  void restore()
  return {restore,dispose(){
    disposed=true
    window.removeEventListener('click',activate,true)
    window.removeEventListener('keydown',activate,true)
    window.removeEventListener('focus',changed)
    window.removeEventListener('online',changed)
    document.removeEventListener('visibilitychange',changed)
  }}
}
