import {useEffect,useState} from 'react'
import {Cloud,CloudOff,RefreshCw,RotateCcw} from 'lucide-react'
import {Dialog} from '../ui/common.tsx'
import {t} from '../ui/i18n.ts'
import {ask} from '../ui/interface.ts'
import {deskCopies,restoreDeskCopy} from './deskSync.ts'
import type {DeskWriter} from './desks.ts'

export type DeskDrive={
  connected:boolean,paused:boolean,syncing:boolean,status:string,issue:boolean,
  open:()=>void,refresh:()=>void
}

export function DeskCloud({drive,id,writer,busy,reload}:{
  drive:DeskDrive,id:string,writer?:DeskWriter,busy:boolean,reload:()=>void
}){
  const [opened,show]=useState(false)
  const [restoring,lock]=useState(false)
  const [issue,fail]=useState('')
  const [copies,set]=useState<Awaited<ReturnType<typeof deskCopies>>>([])
  useEffect(()=>{
    if(!opened)return
    let fresh=true
    void deskCopies(id).then(rows=>{if(fresh)set(rows)},e=>{if(fresh)fail(String(e))})
    return ()=>{fresh=false}
  },[opened,id,drive.syncing])
  async function restore(revision:string){
    if(!writer||restoring||busy)return
    if(!await ask(t('Abrir esta versão? A versão atual ficará na lista de cópias. Trechos que não foram salvos serão fechados.',
      'Open this version? The current version will stay in the list of copies. Unsaved excerpts will close.',
      '¿Abrir esta versión? La versión actual quedará entre las copias. Se cerrarán los fragmentos sin guardar.')))return
    lock(true)
    try{
      await writer.flush()
      await restoreDeskCopy(id,revision,writer.currentRevision)
      show(false)
      reload()
    }catch(e){fail(String(e))}
    finally{lock(false)}
  }
  const title=t('Drive e versões','Drive and versions','Drive y versiones')
  return <>
    <button className="desk-cloud-button" disabled={busy} aria-label={title} data-hint={title} aria-haspopup="dialog"
      data-issue={drive.issue} onClick={()=>{show(true);fail('')}}>
      {drive.issue?<CloudOff size={18}/>:<Cloud size={18}/>}
    </button>
    {opened&&<Dialog heading={title} close={()=>{if(!restoring)show(false)}} className="desk-cloud">
      <p>{t('Work e Code salvam as tarefas, a equipe, os ajustes e os últimos 20 relatórios de cada projeto e modo.',
        'Work and Code save tasks, team, settings and the last 20 reports of each project and mode.',
        'Work y Code guardan tareas, equipo, ajustes y los últimos 20 informes de cada proyecto y modo.')}</p>
      <small>{t('A pasta do PC e as autorizações ficam neste aparelho. Salve os trechos que deseja levar para outros dispositivos. Os relatórios podem conter código.',
        'PC folders and permissions stay here. Save the excerpts you want on other devices. Reports may contain code.',
        'Las carpetas y permisos del PC se quedan aquí. Guarda los fragmentos que quieras llevar a otros dispositivos. Los informes pueden contener código.')}</small>
      <div className="desk-drive-state" role="status">
        {!drive.connected?t('Apenas neste dispositivo','Only on this device','Solo en este dispositivo'):
          drive.paused?t('Sincronização pausada. Confira a conversa atual no Chat.','Sync paused. Check the active Chat.','Sincronización pausada. Revisa el chat activo.'):
          drive.syncing?t('Sincronizando…','Syncing…','Sincronizando…'):drive.status}
      </div>
      <div className="desk-actions">
        <button className="plain" disabled={restoring} onClick={()=>{show(false);drive.open()}}>
          {drive.connected?t('Minha conta','My account','Mi cuenta'):t('Entrar com Google','Sign in with Google','Acceder con Google')}</button>
        {drive.connected&&<button className="primary" disabled={drive.syncing||drive.paused||restoring||!writer}
          onClick={()=>void writer?.flush().then(()=>drive.refresh(),e=>fail(String(e)))}><RefreshCw size={15}/>{t('Sincronizar','Sync','Sincronizar')}</button>}
      </div>
      <h3>{t('Versões preservadas','Preserved versions','Versiones conservadas')}</h3>
      {!copies.length&&<small>{t('Nenhuma cópia alternativa neste projeto.','No other versions in this project.','No hay otras versiones en este proyecto.')}</small>}
      {copies.map(({data,revision})=><details key={revision}>
        <summary>{data.task.slice(0,100)||data.team.members.map(m=>m.name).join(' · ')} · {revision.slice(0,7)}</summary>
        <p>{data.task}</p>
        <small>{data.team.members.map(m=>m.name+' · '+m.settings.model).join(' / ')}</small>
        <small>{data.tasks.length} {t('tarefas','tasks','tareas')} · {data.history.length} {t('relatórios','reports','informes')}</small>
        <button className="plain" disabled={!writer||restoring||busy||drive.syncing} onClick={()=>void restore(revision)}>
          <RotateCcw size={15}/>{t('Restaurar cópia','Restore copy','Restaurar copia')}</button>
      </details>)}
      {issue&&<div role="alert">{issue}</div>}
    </Dialog>}
  </>
}
