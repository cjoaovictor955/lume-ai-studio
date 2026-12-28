import { t } from '../ui/i18n.ts'
import {ask} from '../ui/interface.ts'
import { useEffect, useState } from 'react'
import { Cloud, RefreshCw, ArrowUpRight, HardDrive, ShieldCheck, FolderOpen } from 'lucide-react'
import google from '@lobehub/icons-static-svg/icons/google-color.svg'
import { Dialog } from '../ui/common.tsx'
import { openWorkspace, type Workspace } from '../history/workspace.ts'
import { connect, copyLocalHistory, type Account } from './sync.ts'
import { desktop, login, readDesktopClient } from './oauth.ts'
import { loadGoogle, site, webEnabled } from './googleWeb.ts'
import {importPreferences} from './profile.ts'
import { version } from '../platform/updates.ts'
import { pages } from '../chat/chat.ts'
import { persist, rotateLogin, unlock } from './vault.ts'
import { JsonCopy } from './JsonCopy.tsx'

export function AccountPanel({account,db,close,refresh,status,syncing,summary,issue,openCopy}:{
  openCopy:React.ComponentProps<typeof JsonCopy>['open']
  summary?:{count:number,code:string},issue:boolean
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
  const [fileStatus,setFileStatus]=useState('')
  async function checkConfig(input:HTMLInputElement) {
    const file=input.files?.[0]
    if(!file) return setFileStatus('')
    setFileStatus(t('Lendo JSON…','Reading JSON…','Leyendo JSON…'))
    try {
      await readDesktopClient(file)
      if(input.files?.[0]===file) setFileStatus(t('Formato válido. Clique em “Continuar com Google”.','Valid format. Click “Continue with Google”.','Formato válido. Pulsa “Continuar con Google”.'))
    } catch(error) {
      if(input.files?.[0]!==file) return
      input.value=''
      setFileStatus(error instanceof Error && error.constructor===Error ? error.message : t('Falha ao ler o JSON.','Could not read JSON.','No se pudo leer el JSON.'))
    }
  }
  const [busy,setBusy]=useState(false)
  const [extra,setExtra]=useState(false)
  const [exportsOn,setExportsOn]=useState(account?.exports ?? true)
  const [jsonOn,setJsonOn]=useState(!!account?.jsonCopies)
  const [message,setMessage]=useState('')
  async function reconnect() {
    if(!account || syncing || busy) return
    setBusy(true)
    setMessage('')
    try {
      // Reuse the desktop client already saved at sign-in. The account ID stays
      // pinned so a different Google selection cannot replace this workspace.
      const config=desktop() && account.client
        ? new File([JSON.stringify({installed:account.client})],'oauth.json') : undefined
      // Start the popup during this click and snapshot the web login before it returns.
      const [session,saved]=await Promise.all([login(config),account.web?unlock('history-sync'):undefined])
      const changed=t('A conta mudou em outra aba. Recarregue a página.',
        'The account changed in another tab. Reload this page.','La cuenta cambió en otra pestaña. Vuelve a cargar la página.')
      const cached:Account|undefined=saved && JSON.parse(saved)
      if(account.web && (!cached?.web || !account.id || cached.id!==account.id))throw Error(changed)
      const profile=await connect({...cached??account,...session})
      if(account.web){
        if(!saved || !await rotateLogin(saved,JSON.stringify(profile)))throw Error(changed)
      }else await persist('history-sync',JSON.stringify(profile))
      Object.assign(account,profile)
      refresh()
    } catch(error) {
      setMessage(error instanceof Error && error.constructor===Error ? error.message : t("Não foi possível reconectar a conta.", "Unable to reconnect the account.", "No se pudo volver a conectar la cuenta."))
    } finally {setBusy(false)}
  }
  async function change(form?:FormData) {
    setMessage('')
    setBusy(true)
    try {
      if(form) {
        const pass=String(form.get('pass') ?? '')
        if(extra && pass!==form.get('again')) throw Error(t("As senhas não coincidem.", "Passwords do not match.", "Las contraseñas no coinciden."))
        const session=await login(form.get('config') as File | undefined)
        const profile=await connect({...session,pass,id:'',exports:exportsOn,jsonCopies:jsonOn})
        if (form.has('import')) await copyLocalHistory(profile,db)
        await persist('history-sync',JSON.stringify(profile))
      } else await persist('history-sync')
      location.reload()
    } catch(error) {
      setMessage(error instanceof Error && error.constructor===Error ? error.message : t("Não foi possível abrir a conta.", "Unable to open the account.", "No se pudo abrir la cuenta."))
      setBusy(false)
    }
  }
  async function importLocal() {
    if(!account || busy || syncing)return
    setBusy(true)
    setMessage('')
    try {
      if(!await ask(t(
        'Copiar para esta conta do Drive as conversas concluídas antes do login, anexos, projetos do Work e do Code, pastas, prompts, VCS, documentos e preferências? Rascunhos de chat e chaves ficam neste aparelho. Conversas já importadas serão mantidas.',
        'Copy completed signed-out chats, attachments, Work and Code projects, folders, prompts, VCS, documents and preferences to this Drive account? Chat drafts and keys stay on this device. Previously imported chats will be kept.',
        '¿Copiar a esta cuenta de Drive las conversaciones terminadas sin iniciar sesión, adjuntos, proyectos de Work y Code, carpetas, prompts, VCS, documentos y preferencias? Los borradores de chat y las claves quedan en este dispositivo. Se conservarán los chats ya importados.'
      ),t('Importar','Import','Importar'),t('Importar para o Drive?','Import to Drive?','¿Importar a Drive?')))return
      const local=await openWorkspace(()=>setMessage(t('Feche as outras abas do Lume.','Close other Lume tabs.','Cierra las demás pestañas de Lume.')))
      await copyLocalHistory(account,local,db)
      location.reload()
    } catch {setMessage(t('Não foi possível importar os dados locais.','Unable to import local data.','No se pudieron importar los datos locales.'))}
    finally {setBusy(false)}
  }
  async function toggleExports(enable:boolean,key:'exports'|'jsonCopies'='exports') {
    if(!account || busy || syncing) return
    setBusy(true)
    try {
      await persist('history-sync',JSON.stringify({...account,[key]:enable}))
      account[key]=enable
      if(key==='exports')setExportsOn(enable)
      else setJsonOn(enable)
      if(enable) refresh()
    } catch { setMessage(t("Não foi possível salvar a preferência.", "Unable to save the preference.", "No se pudo guardar la preferencia.")) }
    finally { setBusy(false) }
  }
  const jsonChoice=<label className="row drive-choice"><span>{t('Cópias JSON no Drive','JSON copies in Drive','Copias JSON en Drive')}
    <small>{t('Perguntas e respostas legíveis, um arquivo por conversa.','Readable questions and answers, one file per chat.','Preguntas y respuestas legibles, un archivo por conversación.')}</small></span>
    <input type="checkbox" checked={jsonOn} disabled={busy||syncing} onChange={e=>account?void toggleExports(e.target.checked,'jsonCopies'):setJsonOn(e.target.checked)}/></label>
  return <Dialog heading={account?t("Minha conta", "My account", "Mi cuenta"):t("Entrar no Lume", "Sign in to Lume", "Iniciar sesión en Lume")} className="account" close={()=>{if(!busy)close()}}>
    {account ? <>
      <div className="row identity"><img src={google} width="22" height="22" alt="Google"/>{account.email || 'Google Drive'}</div>
      <p role="status" className={issue?'warning':undefined}>{syncing?t("Sincronizando…", "Syncing…", "Sincronizando…"):status}
        {summary && <small>Drive · {summary.count} {t('conversas e versões','chats and versions','chats y versiones')} · <code>{summary.code}</code><br/>
          {t('Confira se o código é igual nos dois aparelhos.','Check that the code matches on both devices.','Verifica que el código coincida en ambos dispositivos.')}</small>}
      </p>
      <button disabled={busy||syncing} onClick={()=>void importLocal()}><HardDrive size={16}/>{t('Trazer chats e projetos anteriores ao login','Import signed-out chats and projects','Importar chats y proyectos anteriores al inicio de sesión')}</button>
      <label className="row"><input type="checkbox" checked={exportsOn} disabled={busy || syncing}
        onChange={e=>void toggleExports(e.target.checked)}/>{t("Salvar cópias em Markdown no Drive", "Save Markdown copies to Drive", "Guardar copias en Markdown en Drive")}</label>
      {jsonChoice}
      {account.folder && <a className="row drive-link" href={'https://drive.google.com/drive/folders/'+account.folder}
        target="_blank" rel="noreferrer">{t("Abrir pasta Lume", "Open Lume folder", "Abrir carpeta de Lume")} <ArrowUpRight size={15}/></a>}
      <details><summary>{t("Privacidade e armazenamento", "Privacy and storage", "Privacidad y almacenamiento")}</summary>
        <p>{t(
          "Tarefas, equipes, relatórios e trechos selecionados no Work e no Code ficam na área privada do Drive. Apenas abrir um arquivo no explorador de código não o envia ao Drive.",
          "Work and Code tasks, teams, reports and selected excerpts sync to private storage in Drive. Opening a file in the code explorer alone won't upload it.",
          "Las tareas, los equipos, los informes y los fragmentos seleccionados de Work y Code se sincronizan en el área privada de Drive. Abrir un archivo en el explorador de código no lo sube a Drive."
        )}</p>
        <p>{account.pass?t("O arquivo de sincronização usa sua senha extra.", "The sync file uses your extra password.", "El archivo de sincronización usa tu contraseña adicional."):t("O arquivo de sincronização é protegido pela sua conta Google.", "Your Google account protects the sync file.", "Tu cuenta de Google protege el archivo de sincronización.")} {t("Os arquivos .md e .json são legíveis e continuam no Drive mesmo se você apagar uma conversa. Prompts, VCS, extensões locais de texto, pastas, favoritos e ajustes acompanham o histórico. As chaves de IA, autorizações MCP e rascunhos ficam no aparelho. Os documentos dos VCS são sincronizados na área privada do Drive.", "The .md and .json files are readable and stay in Drive even if you delete a chat. Prompts, VCS, local text extensions, folders, favorites and settings sync with your history. AI keys, MCP permissions and drafts stay on your device. VCS documents sync to private storage in Drive.", "Los archivos .md y .json son legibles y siguen en Drive aunque elimines una conversación. Los prompts, VCS, extensiones de texto locales, carpetas, favoritos y ajustes se sincronizan con el historial. Las claves de IA, autorizaciones MCP y borradores permanecen en el dispositivo. Los documentos de los VCS se sincronizan en el área privada de Drive.")}</p>
        <button disabled={busy||syncing} onClick={async()=>{
          if(!await ask(t("Adicionar prompts, VCS com documentos, Skills, plugins, pastas e padrões do perfil sem login a esta conta do Drive? Itens existentes serão mantidos.", "Add prompts, VCS with documents, Skills, plugins, folders and defaults from the signed-out profile to this Drive account? Existing items will be kept.", "¿Añadir prompts, VCS con documentos, Skills, plugins, carpetas y valores predeterminados del perfil sin sesión a esta cuenta de Drive? Se conservarán los elementos existentes."),t("Importar", "Import", "Importar"),t("Importar para o Drive?", "Import to Drive?", "¿Importar a Drive?")))return
          try {setBusy(true);await importPreferences(localStorage,db.suffix);location.reload()}
          catch {setBusy(false);setMessage(t("Não foi possível importar. Confira o espaço disponível.", "Import failed. Check available storage.", "No se pudo importar. Comprueba el espacio disponible."))}
        }}>{t("Importar preferências locais", "Import local preferences", "Importar preferencias locales")}</button>
        <p>{t("Ao sair, a cópia local da conta e as chaves de IA continuam no aparelho.", "When you sign out, the local copy of your account and AI keys stay on this device.", "Al cerrar sesión, la copia local de la cuenta y las claves de IA permanecen en este dispositivo.")}</p>
      </details>
      {(account.web || native) && <button className="google-login" disabled={busy || syncing || provider!=='ready'} onClick={()=>void reconnect()}>
        <img src={google} alt="" width="19" height="19"/>{busy?t("Conectando…", "Connecting…", "Conectando…"):t("Reconectar com Google", "Reconnect with Google", "Volver a conectar con Google")}
      </button>}
      <div className="buttons">
        <button disabled={busy || syncing} onClick={()=>void change()}>{t("Sair da conta", "Sign out", "Cerrar sesión")}</button>
        <button className="primary" disabled={busy || syncing || (account.web && account.expires<=Date.now())} onClick={refresh}><RefreshCw size={15}/>{t("Sincronizar", "Sync", "Sincronizar")}</button>
      </div>
    </> : !native && !web ? <>
      <p>{t("O login com Google funciona no site oficial do Lume e nos aplicativos. Este endereço usa um histórico local separado.", "Google sign-in is available on the official Lume website and in the apps. This address uses a separate local history.", "Puedes iniciar sesión con Google en el sitio oficial de Lume y en las aplicaciones. Esta dirección usa un historial local independiente.")}</p>
      <a className="google-login" href={site} target="_blank" rel="noreferrer"><img src={google} alt="" width="19" height="19"/>{t("Abrir Lume para entrar", "Open Lume to sign in", "Abrir Lume para iniciar sesión")}</a>
    </> : <form onSubmit={e=>{e.preventDefault();void change(new FormData(e.currentTarget))}}>
      <div className="sync-intro">
        <span className="drive-art" aria-hidden="true"><Cloud size={29}/></span>
        <h3>{t("Suas conversas em todos os aparelhos", "Your chats on all your devices", "Tus conversaciones en todos tus dispositivos")}</h3>
        <p>{t("Use a mesma conta Google no celular e no computador para sincronizar chats, favoritos, projetos do Work e do Code, pastas, prompts, VCS com documentos e ajustes pelo Drive.", "Use the same Google account on your phone and computer to sync chats, favorites, Work and Code projects, folders, prompts, VCS with documents and settings through Drive.", "Usa la misma cuenta de Google en tu móvil y computadora para sincronizar conversaciones, favoritos, proyectos de Work y Code, carpetas, prompts, VCS con documentos y ajustes mediante Drive.")}</p>
      </div>
      {desktop() && <label className="field">{t("Configuração do Windows", "Windows setup", "Configuración de Windows")}
        <small>{t("Selecione o arquivo JSON do cliente para computador na primeira conexão.", "Select the desktop client JSON file the first time you connect.", "Selecciona el archivo JSON del cliente de escritorio al conectarte por primera vez.")}</small>
        <input name="config" type="file" accept=".json" required disabled={busy} aria-describedby="oauth-file-status" onChange={e=>void checkConfig(e.currentTarget)}/>
        <small id="oauth-file-status" role="status">{fileStatus}</small></label>}
      <button className="google-login" disabled={busy || provider!=='ready'}><img src={google} alt="" width="19" height="19"/>
        {busy?t("Conectando…", "Connecting…", "Conectando…"):provider==='loading'?t("Preparando o Google…", "Preparing Google sign-in…", "Preparando el acceso con Google…"):t("Continuar com Google", "Continue with Google", "Continuar con Google")}</button>
      <label className="row drive-choice"><FolderOpen size={18}/><span>{t("Salvar cópias no Drive", "Save copies to Drive", "Guardar copias en Drive")}<small>{t("Uma conversa por arquivo Markdown", "One chat per Markdown file", "Una conversación por archivo Markdown")}</small></span>
        <input type="checkbox" checked={exportsOn} disabled={busy} onChange={e=>setExportsOn(e.target.checked)}/></label>
      {jsonChoice}
      <label className="row drive-choice"><HardDrive size={18}/><span>{t("Incluir dados deste aparelho", "Include data from this device", "Incluir datos de este dispositivo")}<small>{t("Chats concluídos, projetos do Work e do Code, pastas, prompts, VCS, documentos e preferências", "Completed chats, Work and Code projects, folders, prompts, VCS, documents and preferences", "Conversaciones terminadas, proyectos de Work y Code, carpetas, prompts, VCS, documentos y preferencias")}</small></span><input type="checkbox" name="import" disabled={busy}/></label>
      <p className="privacy-note"><ShieldCheck size={15}/>{t("As chaves de IA ficam neste aparelho.", "AI keys stay on this device.", "Las claves de IA permanecen en este dispositivo.")}</p>
      <details><summary>{t("Privacidade e senha extra", "Privacy and extra password", "Privacidad y contraseña adicional")}</summary>
        <label className="row"><input type="checkbox" checked={extra} onChange={e=>{
          setExtra(e.target.checked)
          if(e.target.checked){setExportsOn(false);setJsonOn(false)}
        }}/>{t("Usar senha extra no histórico privado", "Use an extra password for private history", "Usar contraseña adicional para el historial privado")}</label>
        {extra && <>
          <label className="field">{t("Senha do histórico", "History password", "Contraseña del historial")}<input name="pass" type="password" placeholder={t("Pelo menos 12 caracteres", "At least 12 characters", "Al menos 12 caracteres")} minLength={12} autoComplete="new-password" required/></label>
          <label className="field">{t("Repita a senha", "Repeat password", "Repite la contraseña")}<input name="again" type="password" minLength={12} autoComplete="new-password" required/></label>
          <p>{t("Use a mesma senha extra nos dois aparelhos. Ela não é recuperável. As cópias .md e .json ficam legíveis se ativadas.", "Use the same extra password on both devices. It cannot be recovered. The .md and .json copies remain readable if enabled.", "Usa la misma contraseña adicional en ambos dispositivos. No se puede recuperar. Las copias .md y .json son legibles si las activas.")}</p>
        </>}
        <p>{t("A pasta Lume guarda perguntas e respostas em arquivos .md e .json. O histórico completo inclui anexos, instruções e atividade. Sem senha extra, a proteção depende da sua conta Google. As cópias .md e .json continuam no Drive após excluir um chat.", "The Lume folder stores questions and responses in .md and .json files. Full history includes attachments, instructions and activity. Without an extra password, protection depends on your Google account. The .md and .json copies stay in Drive after you delete a chat.", "La carpeta Lume guarda preguntas y respuestas en archivos .md y .json. El historial completo incluye archivos adjuntos, instrucciones y actividad. Sin contraseña adicional, la protección depende de tu cuenta de Google. Las copias .md y .json siguen en Drive tras eliminar una conversación.")}</p>
        <a href="https://github.com/cjoaovictor955/lume-ai-studio/blob/main/app/README.md" target="_blank" rel="noreferrer">{t("Guia de configuração", "Setup guide", "Guía de configuración")}</a>
      </details>
    </form>}
    {provider==='failed' && <button onClick={()=>{setMessage('');tryAgain(n=>n+1)}}>{t("Tentar carregar o Google novamente", "Try loading Google again", "Volver a intentar cargar Google")}</button>}
    {message && <p className="error" role="alert">{message}</p>}
    <JsonCopy disabled={busy || syncing} open={async copy=>{
      setBusy(true)
      try { await openCopy(copy) } finally { setBusy(false) }
    }}/>
    {(native || pages) && <button className="check-version" disabled={busy} onClick={()=>{close(); window.dispatchEvent(new Event('lume-check'))}}>{t("Verificar atualizações", "Check for updates", "Buscar actualizaciones")}</button>}
    <details onToggle={e=>{
      if(e.currentTarget.open && !licenses) void fetch('./licenses.txt').then(r=>r.text()).then(setLicenses)
        .catch(()=>setLicenses(t("Não foi possível abrir os avisos.", "Unable to open notices.", "No se pudieron abrir los avisos.")))
    }}><summary>Lume {version} · {t("Licenças", "Licenses", "Licencias")}</summary>{licenses && <pre>{licenses}</pre>}</details>
  </Dialog>
}
