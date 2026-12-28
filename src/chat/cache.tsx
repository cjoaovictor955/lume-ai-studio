import { useState } from 'react'
import { resolveModel } from '../../shared/models.ts'
import { acceptsCachedContent, cacheSupport, validCacheId, validCacheKey, type PromptCacheSettings } from '../../shared/promptCache.ts'
import type { Settings } from '../../shared/types.ts'
import { t } from '../ui/i18n.ts'

type Props = {settings:Settings, change:(patch:Partial<Settings>)=>void, chatOnly?:boolean}

function CacheIdentifier({gemini=false,value,change}:{gemini?:boolean,value?:string,change:(id:string)=>void}) {
  const [invalid, setInvalid] = useState(false)
  return <label className="field">
    {gemini ? t('ID do cache existente','Existing cache ID','ID de caché existente') :
      t('Chave de cache opcional','Optional cache key','Clave de caché opcional')}
    <input autoComplete="off" spellCheck={false} value={value ?? ''} placeholder={gemini ? 'cachedContents/…' : 'lume-v1'}
      onChange={e=>{
        const raw=e.target.value
        const next=gemini ? raw.replace(/^cachedContents\//,'') : raw
        if (raw && !(gemini ? validCacheId(next) : validCacheKey(next))) {
          setInvalid(true)
          return
        }
        setInvalid(false)
        change(next)
      }}/>
    {invalid && <small role="alert">{t('Entrada rejeitada. Use letras sem acentos, números, hífen ou sublinhado. Limite de ',
      'Input rejected. Use ASCII letters, numbers, hyphens or underscores. Character limit ',
      'Entrada rechazada. Usa letras sin acentos, números, guion o guion bajo. Límite de ')}{gemini ? 128 : 64}.</small>}
    <small>{gemini ? t('Use um cache confiável do mesmo modelo e projeto. Pode incluir instruções e arquivos. Fica neste chat ou agente e pode expirar.',
      'Use a trusted cache from the same model and project. It may include instructions and files. It stays with this chat or agent and can expire.',
      'Usa una caché de confianza del mismo modelo y proyecto. Puede incluir instrucciones y archivos. Se usa en este chat o agente y puede caducar.') :
      t('Identificador estável enviado à OpenAI. Nunca use chaves de API nem dados pessoais.',
        'Stable identifier sent to OpenAI. Never enter API keys or personal data.',
        'Identificador estable enviado a OpenAI. No uses claves de API ni datos personales.')}</small>
  </label>
}

export function PromptCache({settings,change,chatOnly}:Props) {
  const model = resolveModel(settings.model)
  const support = model && cacheSupport(model)
  if (!model || model.picture || model.provider !== settings.provider) return null
  if (!support) return <small className="footnote">{t('Cache de prompt · sem controles disponíveis nesta integração.',
    'Prompt cache · no controls available for this integration.','Caché de prompt · sin controles disponibles en esta integración.')}</small>
  const cache = settings.promptCache
  const apply = (promptCache?:PromptCacheSettings) => change({promptCache})
  const title = t('Cache de prompt','Prompt cache','Caché de prompt')
  if (support === 'implicit' || support === 'cachedContent') {
    if (support === 'cachedContent' && chatOnly && acceptsCachedContent(settings)) {
      return <div className="field">{title} · Gemini
        <CacheIdentifier key={settings.model} gemini value={cache?.provider==='gemini'?cache.id:undefined}
          change={id=>apply(id ? {provider:'gemini',id} : undefined)}/>
        <small>{t('Deixe em branco para cache implícito. Adicionar instruções ou código remove a referência.',
          'Leave blank for implicit caching. Adding instructions or code removes the reference.',
          'Déjalo en blanco para la caché implícita. Añadir instrucciones o código elimina la referencia.')}</small>
      </div>
    }
    return <small>{title} · {t('O Gemini gerencia o cache implícito automaticamente.',
      'Gemini handles implicit caching automatically.','Gemini gestiona la caché implícita automáticamente.')}</small>
  }
  const openai = cache?.provider==='openai' ? cache : undefined
  const key = openai?.key
  const explicit = t('Explícito','Explicit','Explícito')
  const automatic = t('Automático','Automatic','Automático')
  const options: {label:string, value?:PromptCacheSettings}[] = [
    {label:t('Padrão do provedor','Provider default','Predeterminado del proveedor'),value:key ? {provider:'openai',key} : undefined}
  ]
  if (support === 'claude') {
    for (const mode of ['explicit','automatic'] as const) for (const ttl of ['5m','1h'] as const) {
      options.push({label:(mode==='explicit'?explicit:automatic)+' · '+(ttl==='5m'?'5 min':'1 h'),value:{provider:'anthropic',mode,ttl}})
    }
  } else if (support === 'breakpoints') {
    for (const mode of ['explicit','implicit'] as const) for (const ttl of ['30m','12h'] as const) {
      options.push({label:(mode==='explicit'?explicit:automatic)+' · '+(ttl==='30m'?'30 min':'12 h'),value:{provider:'openai',mode,ttl,key}})
    }
  } else {
    if (support!=='extendedOnly') options.push({label:t('Em memória','In memory','En memoria'),value:{provider:'openai',retention:'in_memory',key}})
    if (support!=='memoryOnly') options.push({label:t('Até 24 h','Up to 24 h','Hasta 24 h'),value:{provider:'openai',retention:'24h',key}})
  }
  const selected = options.findIndex(({value})=>{
    if (value?.provider==='openai') return openai && value.retention===openai.retention && value.mode===openai.mode && value.ttl===openai.ttl
    return value?.provider==='anthropic' && cache?.provider==='anthropic' && value.mode===cache.mode && value.ttl===cache.ttl
  })
  return <div className="field">
    <label className="field">{title}
      <select value={Math.max(0,selected)} onChange={e=>apply(options[e.target.selectedIndex].value)}>
        {options.map(({label},i)=><option key={label} value={i}>{label}</option>)}
      </select>
    </label>
    {cache && cache.provider!=='gemini' && cache.mode==='explicit' &&
      <small>{settings.system ? t('Marca o fim das instruções do sistema.','Marks the end of the system instructions.','Marca el final de las instrucciones del sistema.') :
        t('Sem instruções, marca a primeira mensagem do contexto, incluindo anexos.',
          'Without instructions, marks the first message in context, including attachments.',
          'Sin instrucciones, marca el primer mensaje del contexto, incluidos los archivos adjuntos.')}</small>}
    {selected>0 && (support==='claude' || support==='breakpoints') &&
      <small>{t('Gravações podem custar mais e ficar fora da estimativa. O reaproveitamento depende do tamanho e da repetição do prefixo.',
        'Writes may cost extra and be excluded from estimates. Reuse depends on prefix length and exact matches.',
        'Las escrituras pueden costar más y quedar fuera de la estimación. La reutilización depende del tamaño y la coincidencia del prefijo.')}</small>}
    {settings.provider==='openai' && <CacheIdentifier key={settings.model} value={key} change={key=>
      apply(key || openai?.mode || openai?.retention ? {provider:'openai',...openai,key:key || undefined} : undefined)}/>}
  </div>
}
