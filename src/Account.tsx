import {ask} from './interface.ts'
import { useEffect, useState } from 'react'
import { Cloud, RefreshCw, ArrowUpRight, HardDrive, ShieldCheck, FolderOpen } from 'lucide-react'
import google from '@lobehub/icons-static-svg/icons/google-color.svg'
import { Dialog } from './common.tsx'
import type { Workspace } from './workspace.ts'
import { connect, copyLocalHistory, type Account } from './sync.ts'
import { desktop, login } from './oauth.ts'
import { loadGoogle, site, webEnabled } from './googleWeb.ts'
import {importPreferences} from './profile.ts'
import { version } from './updates.ts'
import { persist } from './vault.ts'

export function AccountPanel({account,db,close,refresh,status,syncing}:{
  account?:Account,db:Workspace,close:()=>void,refresh:()=>void,status:string,syncing:boolean
}) {
  const native=location.origin==='https://lume.invalid'
  const web=webEnabled()
  const [provider,setProvider]=useState<'loading'|'ready'|'failed'>(web?'loading':'ready')
  const [retry,tryAgain]=useState(0)
  useEffect(()=>{
    if(!web) return
    let active=true
    setProvider('loading')
    void loadGoogle().then(()=>{if(active) setProvider('ready')},error=>{
      if(active) {setProvider('failed');setMessage(error.message)}
    })
    return ()=>{active=false}
  },[web,retry])
  const [licenses,setLicenses]=useState('')
  const [busy,setBusy]=useState(false)
  const [extra,setExtra]=useState(false)
  const [exportsOn,setExportsOn]=useState(account?.exports ?? true)
  const [message,setMessage]=useState('')
  async function reconnect() {
    if(!account || !account.web || syncing || busy) return
    setBusy(true)
    setMessage('')
    try {
      const session=await login()
      const profile=await connect({...account,...session})
      await persist('history-sync',JSON.stringify(profile))
      Object.assign(account,profile)
      refresh()
    } catch(error) {
      setMessage(error instanceof Error && error.constructor===Error ? error.message : 'Não foi possível reconectar a conta.')
    } finally {setBusy(false)}
  }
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
  return <Dialog heading={account?'Minha conta':'Entrar no Lume'} className="account" close={()=>{if(!busy)close()}}>
    {account ? <>
      <div className="row identity"><img src={google} width="22" height="22" alt="Google"/>{account.email || 'Google Drive'}</div>
      <p role="status">{syncing?'Sincronizando…':status}</p>
      <label className="row"><input type="checkbox" checked={exportsOn} disabled={busy || syncing}
        onChange={e=>void toggleExports(e.target.checked)}/>Salvar cópias em Markdown no Drive</label>
      {account.folder && <a className="row drive-link" href={'https://drive.google.com/drive/folders/'+account.folder}
        target="_blank" rel="noreferrer">Abrir pasta Lume <ArrowUpRight size={15}/></a>}
      <details><summary>Privacidade e armazenamento</summary>
        <p>{account.pass?'O arquivo de sincronização usa sua senha extra.':'O arquivo de sincronização é protegido pela sua conta Google.'} Os arquivos .md são legíveis e continuam no Drive mesmo se você apagar uma conversa. Prompts, VCS, extensões locais de texto, pastas, favoritos e ajustes acompanham o histórico. As chaves de IA, autorizações MCP e rascunhos ficam no aparelho. Os documentos dos VCS são sincronizados na área privada do Drive.</p>
        <button disabled={busy||syncing} onClick={async()=>{
          if(!await ask('Adicionar prompts, VCS com documentos, Skills, plugins, pastas e padrões do perfil sem login a esta conta do Drive? Itens existentes serão mantidos.','Importar','Importar para o Drive?'))return
          try {setBusy(true);await importPreferences(localStorage,db.suffix);location.reload()}
          catch {setBusy(false);setMessage('Não foi possível importar. Confira o espaço disponível.')}
        }}>Importar preferências locais</button>
        <p>Ao sair, a cópia local da conta e as chaves de IA continuam no aparelho.</p>
      </details>
      {account.web && <button className="google-login" disabled={busy || syncing || provider!=='ready'} onClick={()=>void reconnect()}>
        <img src={google} alt="" width="19" height="19"/>{busy?'Conectando…':'Reconectar com Google'}
      </button>}
      <div className="buttons">
        <button disabled={busy || syncing} onClick={()=>void change()}>Sair da conta</button>
        <button className="primary" disabled={busy || syncing || (account.web && account.expires<=Date.now())} onClick={refresh}><RefreshCw size={15}/>Sincronizar</button>
      </div>
    </> : !native && !web ? <>
      <p>O login com Google funciona no site oficial do Lume e nos aplicativos. Este endereço usa um histórico local separado.</p>
      <a className="google-login" href={site} target="_blank" rel="noreferrer"><img src={google} alt="" width="19" height="19"/>Abrir Lume para entrar</a>
    </> : <form onSubmit={e=>{e.preventDefault();void change(new FormData(e.currentTarget))}}>
      <div className="sync-intro">
        <span className="drive-art" aria-hidden="true"><Cloud size={29}/></span>
        <h3>Suas conversas em todos os aparelhos</h3>
        <p>Use a mesma conta Google no celular e no computador para sincronizar chats, favoritos, pastas, prompts, VCS com documentos e ajustes pelo Drive.</p>
      </div>
      {desktop() && <label className="field">Configuração do Windows
        <small>Selecione o arquivo JSON do cliente para computador na primeira conexão.</small>
        <input name="config" type="file" accept=".json" required/></label>}
      <button className="google-login" disabled={busy || provider!=='ready'}><img src={google} alt="" width="19" height="19"/>
        {busy?'Conectando…':provider==='loading'?'Preparando o Google…':'Continuar com Google'}</button>
      <label className="row drive-choice"><FolderOpen size={18}/><span>Salvar cópias no Drive<small>Uma conversa por arquivo Markdown</small></span>
        <input type="checkbox" checked={exportsOn} disabled={busy} onChange={e=>setExportsOn(e.target.checked)}/></label>
      <label className="row drive-choice"><HardDrive size={18}/><span>Incluir dados deste aparelho<small>Chats concluídos, pastas, prompts, VCS, documentos e preferências</small></span><input type="checkbox" name="import" disabled={busy}/></label>
      <p className="privacy-note"><ShieldCheck size={15}/>As chaves de IA ficam neste aparelho.</p>
      <details><summary>Privacidade e senha extra</summary>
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
    {provider==='failed' && <button onClick={()=>{setMessage('');tryAgain(n=>n+1)}}>Tentar carregar o Google novamente</button>}
    {message && <p className="error" role="alert">{message}</p>}
    {native && <button className="check-version" disabled={busy} onClick={()=>{close(); window.dispatchEvent(new Event('lume-check'))}}>Verificar atualizações</button>}
    <details onToggle={e=>{
      if(e.currentTarget.open && !licenses) void fetch('./licenses.txt').then(r=>r.text()).then(setLicenses)
        .catch(()=>setLicenses('Não foi possível abrir os avisos.'))
    }}><summary>Lume {version} · Licenças</summary>{licenses && <pre>{licenses}</pre>}</details>
  </Dialog>
}
