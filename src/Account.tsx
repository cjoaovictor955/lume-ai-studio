import { useState } from 'react'
import { Cloud, RefreshCw } from 'lucide-react'
import { Dialog } from './common.tsx'
import type { Workspace } from './workspace.ts'
import { connect, copyLocalHistory, type Account } from './sync.ts'
import { desktop, login } from './oauth.ts'
import { persist } from './vault.ts'

export function AccountPanel({account,db,close,refresh,status,syncing}:{
  account?:Account,db:Workspace,close:()=>void,refresh:()=>void,status:string,syncing:boolean
}) {
  const [licenses,setLicenses]=useState('')
  const [busy,setBusy]=useState(false)
  const [message,setMessage]=useState('')
  async function change(form?:FormData) {
    setBusy(true)
    try {
      if(form) {
        const pass=String(form.get('pass'))
        if(pass!==form.get('again')) throw Error('As senhas não coincidem.')
        const session=await login(form.get('config') as File | undefined)
        const profile=await connect({...session,pass,id:''})
        if (form.has('import')) await copyLocalHistory(profile,db)
        await persist('history-sync',JSON.stringify(profile))
      } else await persist('history-sync')
      location.reload()
    } catch(error) {
      setMessage(error instanceof Error && error.constructor===Error ? error.message : 'Não foi possível abrir a conta.')
      setBusy(false)
    }
  }
  return <Dialog heading="Conta e histórico" className="account" close={()=>{if(!busy)close()}}>
    {account ? <>
      <div className="row"><Cloud size={17}/> {account.email || 'Google Drive'}</div>
      <p role="status">{syncing?'Sincronizando…':status}</p>
      <p>Os chats concluídos e as exclusões são sincronizados. Edições simultâneas geram uma cópia. Rascunhos, chaves de IA e pastas ficam neste aparelho.</p>
      <p>Ao sair, os chats da conta continuam neste aparelho em um perfil separado. As chaves de IA permanecem disponíveis no app.</p>
      <div className="buttons">
        <button disabled={busy || syncing} onClick={()=>void change()}>Sair da conta</button>
        <button className="primary" disabled={busy || syncing} onClick={refresh}><RefreshCw size={15}/>Sincronizar</button>
      </div>
    </> : <form onSubmit={e=>{e.preventDefault();void change(new FormData(e.currentTarget))}}>
      <p>Use a mesma conta Google e a mesma senha do histórico nos dois aparelhos. Guarde a senha em segurança. Ela não pode ser recuperada.</p>
      <details><summary>Como configurar o Google Drive</summary>
        <p>O acesso usa a pasta privada do Lume no Drive. No Windows, selecione o JSON do cliente OAuth para computador. No Android, use o Google Play Services. Os dois clientes precisam pertencer ao mesmo projeto.</p>
        <a href="https://github.com/cjoaovictor955/lume-ai-studio/blob/main/app/README.md" target="_blank" rel="noreferrer">Guia de configuração</a>
      </details>
      {desktop() && <label className="field">Configuração OAuth do Google<input name="config" type="file" accept=".json" required/></label>}
      <label className="field">Senha do histórico<input name="pass" type="password" placeholder="Pelo menos 12 caracteres" minLength={12} autoComplete="new-password" required/></label>
      <label className="field">Repita a senha<input name="again" type="password" minLength={12} autoComplete="new-password" required/></label>
      <label className="row"><input type="checkbox" name="import"/>Copiar para a conta os chats concluídos deste app</label>
      <p>Ao conectar, o Lume guarda o acesso neste aparelho e sincroniza conversas concluídas, anexos e instruções em um arquivo criptografado. Use só em aparelhos pessoais.</p>
      <div className="buttons"><button disabled={busy} className="primary"><Cloud size={16}/>{busy?'Conectando…':'Entrar com Google'}</button></div>
    </form>}
    {message && <p className="error" role="alert">{message}</p>}
    <details onToggle={e=>{
      if(e.currentTarget.open && !licenses) void fetch('./licenses.txt').then(r=>r.text()).then(setLicenses)
        .catch(()=>setLicenses('Não foi possível abrir os avisos.'))
    }}><summary>Lume 1.0 · Licenças</summary>{licenses && <pre>{licenses}</pre>}</details>
  </Dialog>
}
