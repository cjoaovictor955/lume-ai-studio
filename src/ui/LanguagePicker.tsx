import {useState} from 'react'
import {Languages} from 'lucide-react'
import {changeLanguage,languages,locale,t,type Language} from './i18n.ts'

export function LanguagePicker(){
  const [temporary,warn]=useState(false)
  return <>
    <label className="language-picker">
      <Languages size={18} aria-hidden="true"/>
      {t('Idioma','Language','Idioma')}
      <select value={locale()} onChange={event=>{
        const lang=event.currentTarget.value as Language
        warn(!changeLanguage(lang,{setItem:(key,value)=>localStorage.setItem(key,value)}))
      }}>
        {Object.entries(languages).map(([id,name])=><option key={id} value={id} lang={id}>{name}</option>)}
      </select>
    </label>
    {temporary && <small role="status">{t('Idioma alterado só nesta sessão.','Language changed for this session only.','Idioma cambiado solo para esta sesión.')}</small>}
  </>
}
