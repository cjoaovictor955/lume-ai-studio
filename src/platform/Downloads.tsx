import { Download, Monitor, Smartphone } from 'lucide-react'
import { t } from '../ui/i18n.ts'
import './downloads.css'

export const installer=/Android/i.test(navigator.userAgent)?'apk':/Windows NT/i.test(navigator.userAgent)?'exe':undefined
export const installerUrl=(ext:'apk'|'exe')=>'https://github.com/cjoaovictor955/lume-ai-studio/releases/latest/download/Lume.'+ext

export function DownloadOptions(){
  return <>
    <p className="download-source">{t('Última versão estável no GitHub','Latest stable version on GitHub','Última versión estable en GitHub')}</p>
    {(['apk','exe'] as const).map(ext=>{
      const Device=ext==='apk'?Smartphone:Monitor
      return <a key={ext} className="download-option" data-current={ext===installer || undefined}
        download={'Lume.'+ext} referrerPolicy="no-referrer" href={installerUrl(ext)}>
        <Device size={22} aria-hidden="true"/>
        <span><span className="sr">{t('Baixar para','Download for','Descargar para')} </span>
          {ext==='apk'?'Android':'Windows x64'}
          <small>Lume.{ext}{ext===installer && t(' · Este dispositivo',' · This device',' · Este dispositivo')}</small>
        </span>
        <Download size={18} aria-hidden="true"/>
      </a>
    })}
  </>
}
