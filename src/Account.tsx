import { useState } from 'react'
import { Cloud, RefreshCw, ArrowUpRight } from 'lucide-react'
import google from '@lobehub/icons-static-svg/icons/google-color.svg'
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
  const [extra,setExtra]=useState(false)
  const [exportsOn,setExportsOn]=useState(account?.exports ?? true)
  const [message,setMessage]=useState('')
  async function change(form?:FormData) {
    setMessage('')
    setBusy(true)
    try {
      if(form) {
        const pass=String(form.get('pass') ?? '')
        if(extra && pass!==form.get('again')) throw Error('As senhas não coincidem.')
        const session=await login(form.get('config') as File | undefined)
        const profile=await connect({...session,pass,id:'',exports:exportsOn})
        if (form.has('import')) await copyLocalHistory(profile,db)
        await persist('history-sync',JSON.stringify(profile))
      } else await persist('history-sync')
      location.reload()
    } catch(error) {
      setMessage(error instanceof Error && error.constructor===Error ? error.message : 'Não foi possível abrir a conta.')
      setBusy(false)
    }
  }
  async function toggleExports(enable:boolean) {
    if(!account || busy || syncing) return
    setBusy(true)
    try {
      await persist('history-sync',JSON.stringify({...account,exports:enable}))
      account.exports=enable
      setExportsOn(enable)
      if(enable) refresh()
    } catch { setMessage('Não foi possível salvar a preferência.') }
    finally { setBusy(false) }
  }
  return <Dialog heading={account?'Minha conta':'Sincronize suas conversas'} className="account" close={()=>{if(!busy)close()}}>
    {account ? <>
      <div className="row identity"><Cloud size={18}/>{account.email || 'Google Drive'}</div>
      <p role="status">{syncing?'Sincronizando…':status}</p>
      <label className="row"><input type="checkbox" checked={exportsOn} disabled={busy || syncing}
        onChange={e=>void toggleExports(e.target.checked)}/>Salvar cópias em Markdown no Drive</label>
      {account.folder && <a className="row drive-link" href={'https://drive.google.com/drive/folders/'+account.folder}
        target="_blank" rel="noreferrer">Abrir pasta Lume <ArrowUpRight size={15}/></a>}
      <details><summary>Privacidade e armazenamento</summary>
        <p>{account.pass?'O arquivo de sincronização usa sua senha extra.':'O arquivo de sincronização é protegido pela sua conta Google.'} Os arquivos .md são legíveis e continuam no Drive mesmo se você apagar uma conversa. As chaves de IA e os rascunhos ficam no aparelho.</p>
        <p>Ao sair, a cópia local da conta e as chaves de IA continuam no aparelho.</p>
      </details>
      <div className="buttons">
        <button disabled={busy || syncing} onClick={()=>void change()}>Sair da conta</button>
        <button className="primary" disabled={busy || syncing} onClick={refresh}><RefreshCw size={15}/>Sincronizar</button>
      </div>
    </> : <form onSubmit={e=>{e.preventDefault();void change(new FormData(e.currentTarget))}}>
      <p>Acesse seus chats no celular e no computador. As chaves de IA ficam neste aparelho.</p>
      {desktop() && <label className="field">Cliente Google do Windows<input name="config" type="file" accept=".json" required/></label>}
      <button className="google-login" disabled={busy}><img src={google} alt="" width="19" height="19"/>{busy?'Conectando…':'Continuar com Google'}</button>
      <label className="row"><input type="checkbox" checked={exportsOn} disabled={busy} onChange={e=>setExportsOn(e.target.checked)}/>
        Salvar cópias em Markdown no Google Drive</label>
      <details><summary>Mais opções</summary>
        <label className="row"><input type="checkbox" name="import"/>Copiar os chats concluídos deste aparelho</label>
        <label className="row"><input type="checkbox" checked={extra} onChange={e=>{
          setExtra(e.target.checked)
          if(e.target.checked) setExportsOn(false)
        }}/>Usar senha extra no histórico privado</label>
        {extra && <>
          <label className="field">Senha do histórico<input name="pass" type="password" placeholder="Pelo menos 12 caracteres" minLength={12} autoComplete="new-password" required/></label>
          <label className="field">Repita a senha<input name="again" type="password" minLength={12} autoComplete="new-password" required/></label>
          <p>Use a mesma senha extra nos dois aparelhos. Ela não é recuperável. As cópias .md ficam legíveis se ativadas.</p>
        </>}
        <p>A pasta Lume guarda perguntas e respostas em arquivos .md. O histórico completo inclui anexos, instruções e atividade. Sem senha extra, a proteção depende da sua conta Google. As cópias .md continuam no Drive após excluir um chat.</p>
        <a href="https://github.com/cjoaovictor955/lume-ai-studio/blob/main/app/README.md" target="_blank" rel="noreferrer">Guia de configuração</a>
      </details>
    </form>}
    {message && <p className="error" role="alert">{message}</p>}
    <button className="check-version" disabled={busy} onClick={()=>{close(); window.dispatchEvent(new Event('lume-check'))}}>Verificar atualizações</button>
    <details onToggle={e=>{
      if(e.currentTarget.open && !licenses) void fetch('./licenses.txt').then(r=>r.text()).then(setLicenses)
        .catch(()=>setLicenses('Não foi possível abrir os avisos.'))
    }}><summary>Lume 1.2.0 · Licenças</summary>{licenses && <pre>{licenses}</pre>}</details>
  </Dialog>
}
