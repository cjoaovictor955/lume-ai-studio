import {verifyDriveIdentity,type Account} from './sync.ts'
import {unlock} from './vault.ts'

// Only the account panel starts OAuth. Background work can reuse a grant
// saved by another tab, but must never revive a token rejected with a 401.
export function driveSession(account:Account,ready:()=>void,required:()=>void) {
  let disposed=false,busy=false
  async function restore(){
    if(disposed || busy || document.hidden || !navigator.onLine || account.expires>Date.now())return
    busy=true
    const previous=account.token
    const pending=()=>!disposed && account.token===previous && account.expires<=Date.now()
    try{
      const saved=await unlock('history-sync')
      const cached:Account|undefined=saved && JSON.parse(saved)
      if(!pending())return
      if(!cached?.web || !account.id || cached.id!==account.id || !cached.token ||
        cached.token===previous || !(cached.expires>Date.now()))return required()
      await verifyDriveIdentity(cached)
      const current=await unlock('history-sync')
      if(!pending())return
      if(current!==saved || cached.expires<=Date.now())return required()
      account.token=cached.token
      account.expires=cached.expires
      ready()
    }catch{if(pending())required()}
    finally{busy=false}
  }
  const changed=()=>{if(!document.hidden)void restore()}
  window.addEventListener('focus',changed)
  window.addEventListener('online',changed)
  document.addEventListener('visibilitychange',changed)
  void restore()
  return {restore,dispose(){
    disposed=true
    window.removeEventListener('focus',changed)
    window.removeEventListener('online',changed)
    document.removeEventListener('visibilitychange',changed)
  }}
}
