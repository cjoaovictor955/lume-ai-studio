import {t} from './i18n.ts'
import {useLayoutEffect,useRef,useState,type CSSProperties} from 'react'
import {RotateCcw} from 'lucide-react'
import {Dialog,IconButton,Switch} from './common.tsx'
import {contrast,normalizeHex,readableText} from './palette.ts'
const fonts=['Inter Variable','system-ui','Georgia','Consolas','Arial']
const colors={
  accent:()=>t('Destaque', 'Accent', 'Acento'),
  button:()=>t('Enviar', 'Send', 'Enviar'),
  base:()=>t('Fundo', 'Background', 'Fondo'),
  rail:()=>t('Barra lateral', 'Sidebar', 'Barra lateral'),
  panel:()=>t('Mensagens', 'Messages', 'Mensajes'),
  sheet:()=>t('Janelas', 'Windows', 'Ventanas'),
  field:()=>t('Campos', 'Fields', 'Campos'),
  ink:()=>t('Títulos', 'Headings', 'Títulos'),
  body:()=>t('Respostas', 'Replies', 'Respuestas'),
  soft:()=>t('Ícones', 'Icons', 'Iconos'),
  muted:()=>t('Texto secundário', 'Secondary text', 'Texto secundario'),
  border:()=>t('Bordas', 'Borders', 'Bordes'),
}
const flags={
  wave:()=>t('Animação inicial', 'Intro animation', 'Animación inicial'),
  swipes:()=>t('Gestos de deslizar','Swipe gestures','Gestos de deslizamiento'),
  handles:()=>t('Ajustar tamanhos por arraste','Drag to resize','Ajustar tamaños al arrastrar'),
  quick:()=>t('Atalhos iniciais', 'Home shortcuts', 'Atajos de inicio'),
  stats:()=>t('Métricas das respostas', 'Reply metrics', 'Métricas de las respuestas'),
  bubbles:()=>t('Balões de pergunta', 'Question bubbles', 'Burbujas de preguntas'),
  tools:()=>t('Ações sempre visíveis', 'Always show actions', 'Acciones siempre visibles'),
  dense:()=>t('Barra lateral compacta', 'Compact sidebar', 'Barra lateral compacta'),
}
const ranges={
  size:[()=>t('Texto', 'Text', 'Texto'),13,24,1],
  width:[()=>t('Largura', 'Width', 'Ancho'),480,1280,10],
  radius:[()=>t('Cantos', 'Corners', 'Esquinas'),0,34,1],
  leading:[()=>t('Entrelinhas', 'Line spacing', 'Interlineado'),1.2,2.2,.05],
  gap:[()=>t('Espaço entre mensagens', 'Message spacing', 'Espacio entre mensajes'),4,64,2],
} as const
export const original={title:'Como posso ajudar?',placeholder:'Mensagem…',font:fonts[0],size:16,width:690,fluid:true,radius:22,leading:1.65,gap:28,
  wave:true,motion:true,swipes:true,handles:true,quick:true,stats:true,bubbles:true,tools:false,dense:false,palette:{} as Record<string,string>}
export type Look=typeof original
export function appearance(raw:string|null) {
  const result={...original,palette:{} as Record<string,string>}
  try {
    const data=JSON.parse(raw??'{}')
    for(const k of Object.keys(flags) as (keyof typeof flags)[]) if(typeof data[k]==='boolean') result[k]=data[k]
    for(const k of Object.keys(ranges) as (keyof typeof ranges)[]) {
      const [,min,max]=ranges[k]
      if(Number.isFinite(data[k]) && data[k]>=min && data[k]<=max)result[k]=data[k]
    }
    if(typeof data.motion==='boolean')result.motion=data.motion
    result.fluid=typeof data.fluid==='boolean'?data.fluid:result.width===original.width
    for(const k of ['title','placeholder'] as const) if(typeof data[k]==='string')result[k]=data[k]
    if(fonts.includes(data.font))result.font=data.font
    for(const k of Object.keys(colors))if(/^#[0-9a-f]{6}$/i.test(data.palette?.[k]))result.palette[k]=data.palette[k]
  }catch{ /* A broken theme must never prevent opening the reset control. */ }
  return result
}
export function themeStyle(v:Look) {
  return {fontFamily:v.font+', system-ui, sans-serif','--width':v.fluid?'92%':v.width+'px','--reading':v.size+'px','--curve':v.radius+'px',
    '--leading':v.leading,'--gap':v.gap+'px',...Object.fromEntries(Object.entries(v.palette).map(([k,val])=>['--'+k,val]))} as CSSProperties
}
export type MotionMode='system'|'on'|'off'
export function motionMode(raw:string|null,legacy:boolean):MotionMode {
  return raw==='on'||raw==='off'||raw==='system'?raw:legacy?'system':'off'
}
export function Personal({value,preview,apply,close,mode,setMode,reduced}:{mode:MotionMode,setMode:(mode:MotionMode)=>void,reduced:boolean,value:Look,preview:(v:Look)=>void,apply:(v:Look,reset:boolean)=>void,close:()=>void}) {
  const [reset,setReset]=useState(false)
  const [start]=useState(value)
  const [initialMode]=useState(mode)
  const sample=useRef<HTMLDivElement>(null)
  const [resolved,setResolved]=useState<Record<string,string>>({})
  useLayoutEffect(()=>{
    const root=sample.current?.closest('.app')
    if(!root)return
    const style=getComputedStyle(root)
    setResolved(Object.fromEntries(Object.keys(colors).map(k=>[k,normalizeHex(style.getPropertyValue('--'+k))])))
  },[value.palette])
  const dim=resolved.base && contrast(resolved.base,resolved.body)<4.5
  const cancel=()=>{preview(start);close()}
  const patch=(p:Partial<Look>)=>preview({...value,...p})
  const title=value.title===original.title?t(original.title,'How can I help?','¿Cómo puedo ayudarte?'):value.title
  const placeholder=value.placeholder===original.placeholder?t(original.placeholder,'Message…','Mensaje…'):value.placeholder
  return <Dialog className="workshop personal" heading={t('Personalizar', 'Customize', 'Personalizar')} close={cancel}>
    <div className="work-tabs">
      <button onClick={()=>{preview(original);setMode('system')}}>{t('Padrão', 'Default', 'Predeterminado')}</button>
      <button onClick={()=>patch({palette:{base:'#000000',rail:'#070707',panel:'#161616',sheet:'#151419',field:'#0d0c10',border:'#2e2a35',accent:'#c0adff',button:'#c0adff',body:'#e5e1ed',ink:'#ffffff',soft:'#cdc5da',muted:'#a19aa9'}})}>OLED</button>
      <button onClick={()=>patch({palette:{base:'#101c20',rail:'#0e181c',panel:'#1d3035',sheet:'#18282d',field:'#101b1f',border:'#2b434b',muted:'#a3bfc3',body:'#e0efed',ink:'#ffffff',soft:'#c1dfda',accent:'#85e5cc',button:'#85e5cc'}})}>{t('Maré', 'Tide', 'Marea')}</button>
      <button onClick={()=>patch({font:'Georgia',quick:false,wave:false,stats:false,gap:40,size:18,width:720,fluid:false})}>{t('Leitura', 'Reading', 'Lectura')}</button>
    </div>
    <div ref={sample} className="work-sample" style={themeStyle({...value,palette:resolved})}>
      <strong>{title}</strong>
      <span className={value.bubbles?'sample-question':''}>{t('Como fica o texto?', 'How does the text look?', '¿Cómo se ve el texto?')}</span>
      <p>{t('Uma prévia da sua conversa.', 'A preview of your chat.', 'Una vista previa de tu conversación.')}</p>
    </div>
    {dim && <div className="row contrast-note" role="status">
      {t('Pouco contraste nas respostas.', 'Low contrast in replies.', 'Poco contraste en las respuestas.')}
      <button onClick={()=>patch({palette:{...value.palette,body:readableText(resolved.base)}})}>{t('Ajustar texto','Adjust text','Ajustar texto')}</button>
    </div>}
    <label className="field">{t('Animações neste dispositivo','Animations on this device','Animaciones en este dispositivo')}
      <select value={mode} onChange={e=>setMode(motionMode(e.target.value,true))}>
        <option value="system">{reduced?t('Seguir o sistema · movimento reduzido','Follow system · reduced motion','Seguir el sistema · movimiento reducido'):t('Seguir o sistema · animado','Follow system · animated','Seguir el sistema · animado')}</option>
        <option value="on">{t('Sempre animar','Always animate','Animar siempre')}</option>
        <option value="off">{t('Desativar','Off','Desactivar')}</option>
      </select>
    </label>
    <label className="field">{t('Saudação', 'Greeting', 'Saludo')}<input value={title} onChange={e=>patch({title:e.target.value})}/></label>
    <label className="field">{t('Dica do editor', 'Editor hint', 'Sugerencia del editor')}<input value={placeholder} onChange={e=>patch({placeholder:e.target.value})}/></label>
    <details open><summary>{t('Tipografia e espaço', 'Typography and spacing', 'Tipografía y espaciado')}</summary>
      <Switch title={t('Usar a largura disponível','Use available width','Usar el ancho disponible')}
        on={value.fluid} change={fluid=>patch({fluid})}/>
      <div className="duo"><label className="field">{t('Fonte', 'Font', 'Fuente')}<select value={value.font} onChange={e=>patch({font:e.target.value})}>
        {fonts.map(f=><option key={f}>{f}</option>)}</select></label>
        {(Object.keys(ranges) as (keyof typeof ranges)[]).map(k=>{
          if(k==='width' && value.fluid)return null
          const [label,min,max,step]=ranges[k]
          return <label key={k} className="field">{label()} · {value[k]}<input type="range" min={min} max={max} step={step}
            value={value[k]} onChange={e=>patch({[k]:Number(e.target.value)})}/></label>
        })}
      </div></details>
    <details><summary>{t('Paleta de cores', 'Color palette', 'Paleta de colores')}</summary>
      <div className="duo">{Object.entries(colors).map(([k,label])=><div className="tone" key={k}>
        <label><input type="color" value={value.palette[k]??resolved[k]??'#000000'} onChange={e=>patch({palette:{...value.palette,[k]:e.target.value}})}/>{label()}</label>
        {value.palette[k] && <IconButton label={t('Restaurar ','Reset ','Restaurar ')+label()} onClick={()=>{
          const palette={...value.palette}
          delete palette[k]
          patch({palette})
        }}><RotateCcw size={14}/></IconButton>}
      </div>)}</div>
      <button onClick={()=>patch({palette:{}})}>{t('Usar cores do tema', 'Use theme colors', 'Usar colores del tema')}</button>
    </details>
    <details><summary>{t('Elementos e movimento', 'Elements and motion', 'Elementos y movimiento')}</summary>
      {(Object.keys(flags) as (keyof typeof flags)[]).map(k=><Switch title={flags[k]()} key={k} on={value[k]} change={v=>patch({[k]:v})}/>)}
      <label className="row"><input type="checkbox" checked={reset} onChange={e=>setReset(e.target.checked)}/>
        {t('Restaurar tamanhos neste dispositivo ao salvar','Reset sizes on this device when saving','Restablecer tamaños en este dispositivo al guardar')}
      </label>
      {value.swipes && <small>{t(
        'Deslize sobre a mensagem para alternar versões. Com uma só versão, deslize à esquerda para editar ou à direita para citar a resposta.',
        'Swipe on a message to switch versions. With one version, swipe left to edit or right to quote the reply.',
        'Desliza sobre el mensaje para cambiar de versión. Si solo hay una, desliza a la izquierda para editar o a la derecha para citar la respuesta.'
      )}</small>}
    </details>
    <div className="buttons sticky-actions">
      <IconButton disabled={!reset && value===start && mode===initialMode} label={t('Desfazer alterações','Undo changes','Deshacer cambios')} onClick={()=>{preview(start);setMode(initialMode);setReset(false)}}><RotateCcw size={16}/></IconButton>
      <button onClick={cancel}>{t('Cancelar', 'Cancel', 'Cancelar')}</button><button className="primary" onClick={()=>apply(value,reset)}>{t('Salvar visual', 'Save appearance', 'Guardar apariencia')}</button>
    </div>
  </Dialog>
}
