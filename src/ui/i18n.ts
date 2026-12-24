export const languages = {
  'pt-BR': 'Português (Brasil)',
  en: 'English',
  es: 'Español',
}
export type Language = keyof typeof languages
const key = 'lume.language'

export function languageFor(saved:string|null, preferred:readonly string[]):Language {
  if(saved && Object.hasOwn(languages,saved))return saved as Language
  for(const entry of preferred){
    const lang=entry.toLowerCase().split('-')[0]
    if(lang==='pt')return 'pt-BR'
    if(lang==='en'||lang==='es')return lang
  }
  return 'pt-BR'
}

function initial():Language {
  if(typeof window==='undefined')return 'pt-BR'
  let saved=null
  try { saved=window.localStorage.getItem(key) } catch { /* Local persistence may be blocked. */ }
  return languageFor(saved,navigator.languages)
}

let current=initial()
export function locale():Language { return current }
export function t(pt:string,en:string,es:string):string {
  return current==='en'?en:current==='es'?es:pt
}

// Language belongs to the device. Switching must not remount the editor or touch a chat.
export function changeLanguage(lang:Language, store:Pick<Storage,'setItem'>):boolean {
  if(!Object.hasOwn(languages,lang))return false
  current=lang
  if(typeof window!=='undefined'){
    document.documentElement.lang=lang
    window.dispatchEvent(new Event('lume-language'))
  }
  try { store.setItem(key,lang);return true }
  catch { return false }
}
