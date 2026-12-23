import {useState,type CSSProperties} from 'react'
import {Dialog,Switch} from './common.tsx'
const fonts=['Inter Variable','system-ui','Georgia','Consolas','Arial']
const colors={accent:'Destaque',button:'Enviar',base:'Fundo',rail:'Barra lateral',panel:'Mensagens',sheet:'Janelas',field:'Campos',ink:'Títulos',body:'Respostas',soft:'Ícones',muted:'Texto secundário',border:'Bordas'}
const flags={wave:'Animação inicial',motion:'Transições',quick:'Atalhos iniciais',stats:'Métricas das respostas',bubbles:'Balões de pergunta',tools:'Ações sempre visíveis',dense:'Barra lateral compacta'}
const ranges={size:['Texto',13,24,1],width:['Largura',480,1280,10],radius:['Cantos',0,34,1],leading:['Entrelinhas',1.2,2.2,.05],gap:['Espaço entre mensagens',4,64,2]}
export const original={title:'Como posso ajudar?',placeholder:'Mensagem…',font:fonts[0],size:16,width:690,radius:22,leading:1.65,gap:28,
  wave:true,motion:true,quick:true,stats:true,bubbles:true,tools:false,dense:false,palette:{} as Record<string,string>}
export type Look=typeof original
export function appearance(raw:string|null) {
  const result={...original,palette:{} as Record<string,string>}
  try {
    const data=JSON.parse(raw??'{}')
    for(const k of Object.keys(flags) as (keyof typeof flags)[]) if(typeof data[k]==='boolean') result[k]=data[k]
    for(const k of Object.keys(ranges) as (keyof typeof ranges)[]) {
      const [min,max]=ranges[k].slice(1)
      if(Number.isFinite(data[k]) && data[k]>=min && data[k]<=max)result[k]=data[k]
    }
    for(const k of ['title','placeholder'] as const) if(typeof data[k]==='string')result[k]=data[k]
    if(fonts.includes(data.font))result.font=data.font
    for(const k of Object.keys(colors))if(/^#[0-9a-f]{6}$/i.test(data.palette?.[k]))result.palette[k]=data.palette[k]
  }catch{ /* A broken theme must never prevent opening the reset control. */ }
  return result
}
export function themeStyle(v:Look) {
  return {fontFamily:v.font+', system-ui, sans-serif','--width':v.width+'px','--reading':v.size+'px','--curve':v.radius+'px',
    '--leading':v.leading,'--gap':v.gap+'px',...Object.fromEntries(Object.entries(v.palette).map(([k,val])=>['--'+k,val]))} as CSSProperties
}
export function Personal({value,preview,apply,close}:{value:Look,preview:(v:Look)=>void,apply:(v:Look)=>void,close:()=>void}) {
  const [start]=useState(value)
  const cancel=()=>{preview(start);close()}
  const patch=(p:Partial<Look>)=>preview({...value,...p})
  return <Dialog className="workshop personal" heading="Personalizar" close={cancel}>
    <div className="work-tabs">
      <button onClick={()=>preview(original)}>Padrão</button>
      <button onClick={()=>patch({palette:{base:'#000000',rail:'#070707',panel:'#161616',accent:'#c0adff',button:'#c0adff',body:'#e5e1ed',ink:'#ffffff',soft:'#cdc5da',muted:'#a19aa9'}})}>OLED</button>
      <button onClick={()=>patch({palette:{base:'#101c20',rail:'#0e181c',panel:'#1d3035',body:'#e0efed',ink:'#ffffff',soft:'#c1dfda',accent:'#85e5cc',button:'#85e5cc'}})}>Maré</button>
      <button onClick={()=>patch({font:'Georgia',quick:false,wave:false,stats:false,gap:40,size:18,width:720})}>Leitura</button>
    </div>
    <div className="work-sample" style={themeStyle(value)}><strong>{value.title}</strong><p>Uma prévia da sua conversa.</p></div>
    <label className="field">Saudação<input value={value.title} onChange={e=>patch({title:e.target.value})}/></label>
    <label className="field">Dica do editor<input value={value.placeholder} onChange={e=>patch({placeholder:e.target.value})}/></label>
    <details open><summary>Tipografia e espaço</summary>
      <div className="duo"><label className="field">Fonte<select value={value.font} onChange={e=>patch({font:e.target.value})}>
        {fonts.map(f=><option key={f}>{f}</option>)}</select></label>
        {(Object.keys(ranges) as (keyof typeof ranges)[]).map(k=>{
          const [label,min,max,step]=ranges[k]
          return <label key={k} className="field">{label} · {value[k]}<input type="range" min={min} max={max} step={step}
            value={value[k]} onChange={e=>patch({[k]:Number(e.target.value)})}/></label>
        })}
      </div></details>
    <details><summary>Paleta de cores</summary>
      <div className="duo">{Object.entries(colors).map(([k,label])=><label className="row" key={k}>
        <input type="color" value={value.palette[k]??getComputedStyle(document.querySelector('.app')!).getPropertyValue('--'+k).trim()} onChange={e=>patch({palette:{...value.palette,[k]:e.target.value}})}/>{label}</label>)}</div>
      <button onClick={()=>patch({palette:{}})}>Usar cores do tema</button>
    </details>
    <details><summary>Elementos e movimento</summary>
      {(Object.keys(flags) as (keyof typeof flags)[]).map(k=><Switch title={flags[k]} key={k} on={value[k]} change={v=>patch({[k]:v})}/>)}
    </details>
    <div className="buttons"><button onClick={cancel}>Cancelar</button><button className="primary" onClick={()=>apply(value)}>Salvar visual</button></div>
  </Dialog>
}
