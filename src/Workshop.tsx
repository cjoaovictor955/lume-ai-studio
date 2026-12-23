import {useEffect,useState,useMemo} from 'react'
import {Plus, Pencil, Trash2, ChevronRight, FileText} from 'lucide-react'
import {getModel, sampling, withModel, engines} from '../shared/models.ts'
import type {Settings} from '../shared/types.ts'
import {Dialog,IconButton,Switch} from './common.tsx'
import {EffortSlider,ModelList} from './Panels.tsx'
import {profiles} from './connections.ts'
import {acceptFiles,readFile,restoreSettings,storedSettings,type Keys,type Conversation} from './chat.ts'
import {artifacts,connectMcp,documentFile,list,passages,replace,tool,type Extension,type Doc} from './extensions.ts'
import {joinDraft,useTemplate} from './drafts.ts'

type Agent={id:string,name:string,description:string,settings:Settings,locked:boolean,retrieve?:boolean,docs:Doc[],skills?:string[],plugins?:string[]}
type Props={suffix:string,chat:Conversation,draft:string,access:Keys,close:()=>void,apply:(s:Settings)=>void,
  insert:(s:string)=>void,attach:(files:File[])=>void}
const tabs=['VCS','Documentos','Skills','Plugins','MCP','Artefatos'] as const
type Tab=typeof tabs[number]
const message=(e:unknown)=>e instanceof Error?e.message:'Falha ao salvar. Confira o espaço disponível.'
export default function Workshop(p:Props) {
  const key='lume.vcs.1'+p.suffix
  const [agents,set]=useState(()=>list<Agent>(key))
  const [edit,select]=useState<Agent>()
  const [choosing,choose]=useState(false)
  const [tab,go]=useState<Tab>('VCS')
  const [error,fail]=useState('')
  const active=p.chat.settings.vcs
  const [selected,pick]=useState(active?.id??agents[0]?.id)
  const target=agents.find(a=>a.id===selected)
  const [saving,busy]=useState(false)
  const [pending,stage]=useState(new Map<string,File>())
  function save(next:Agent[]) {
    replace(key,agents,next)
    set(next)
    fail('')
  }
  function cancel() {
    if(saving)return
    if(!edit) return p.close()
    if(!window.confirm('Sair do editor sem salvar?')) return
    select(undefined);stage(new Map());fail('')
  }
  if(edit) {
    const agent=edit
    const s=agent.settings, model=getModel(s.model)
    const caps=sampling(model,s.effort)
    const update=(patch:Partial<Agent>)=>select({...agent,...patch})
    const change=(patch:Partial<Settings>)=>update({settings:withModel(model,{...s,...patch})})
    const old=agents.find(a=>a.id===agent.id)
    if(choosing) return <Dialog key="model" heading="Modelo do VCS" close={()=>choose(false)}>
      {profiles().filter(m=>m.kind==='chat').map(m=><button key={m.id} className="brand-option" onClick={()=>{
        update({settings:withModel(getModel(m.id),s)}); choose(false)
      }}>{m.name} · {m.model}</button>)}
      <ModelList current={model} defaultId={s.model} access={p.access} select={m=>{
        update({settings:withModel(m,s)}); choose(false)
      }} setDefault={m=>{update({settings:withModel(m,s)});choose(false)}}/>
    </Dialog>
    async function finish() {
      if(saving)return
      busy(true)
      const value={...agent,name:agent.name.trim(),settings:storedSettings(s)}
      try {
        for(const doc of agent.docs) if(pending.has(doc.id)) await documentFile(p.suffix,doc.id,pending.get(doc.id))
        save([value,...agents.filter(a=>a.id!==agent.id)])
        pick(value.id);stage(new Map());select(undefined)
        for(const doc of old?.docs??[]) if(!agent.docs.some(d=>d.id===doc.id)) await documentFile(p.suffix,doc.id,null)
      } catch(e){fail(message(e))} finally {busy(false)}
    }
    return <Dialog key="editor" heading={old?'Editar VCS':'Criar VCS'} close={cancel} className="workshop">
      <form inert={saving} onSubmit={e=>{e.preventDefault();void finish()}}>
        <div className="duo">
          <label className="field">Nome<input data-focus required value={agent.name} onChange={e=>update({name:e.target.value})} placeholder="Meu assistente"/></label>
          <label className="field">Descrição<input value={agent.description} onChange={e=>update({description:e.target.value})} placeholder="Para que serve?"/></label>
        </div>
        <label className="field">Instruções do sistema<textarea rows={7} value={s.system} onChange={e=>change({system:e.target.value})}/></label>
        <small>{s.system.length.toLocaleString('pt-BR')} caracteres · Somente este texto vai no campo de sistema. Em branco, o campo é omitido.</small>
        <button type="button" className="brand-option" onClick={()=>choose(true)}>{engines[s.provider]} · {model.label}<ChevronRight size={16}/></button>
        <EffortSlider model={model} value={s.effort} change={effort=>change({effort})}/>
        {model.efforts.length>1 && <Switch title="Travar raciocínio" on={agent.locked} change={locked=>update({locked})}/>}
        <details open><summary>Geração</summary>
          <div className="duo">
          {([['maxTokens','Tokens de saída',16,model.maxOutput,1,true],['temperature','Temperatura',0,2,0.01,caps.adjustable],
            ['topP','Top-P',0.01,1,0.01,caps.adjustable],['repetition','Penalidade de repetição',0.01,2,0.01,caps.repetition]] as const)
            .map(([k,name,min,max,step,visible])=>visible && <label className="field" key={k}>{name}
              <input type="number" min={min} max={max} step={step} placeholder="Automático" value={s[k]??''}
                onChange={e=>change({[k]:e.target.value?Number(e.target.value):undefined})}/></label>)}
          <label className="field">Contexto<select value={s.compact?'compact':s.rolling?'rolling':'ask'}
            onChange={e=>change({compact:e.target.value==='compact',rolling:e.target.value==='rolling'})}>
            <option value="ask">Perguntar</option><option value="rolling">Rolagem infinita</option><option value="compact">Compactar</option></select></label>
          </div>
          <small>Os limites e parâmetros aceitos dependem do modelo e do servidor. Deixe em branco para usar os padrões.</small>
          {([['web','Busca web'],['code','Código'],['image','Imagens']] as const).map(([k,name])=>model[k] &&
            <Switch key={k} title={name} on={s[k]} change={v=>change({[k]:v})}/>)}
        </details>
        <details open><summary>Documentos · {agent.docs.length}</summary>
          <small>Os arquivos ficam no aparelho. Adicione uma cópia local em cada dispositivo. PDFs e imagens podem ser anexados na aba Documentos.</small>
          <Switch title="Sugerir referências antes de enviar" text="Busca nos textos por palavras da pergunta. Você revisa os trechos antes de enviar." on={!!agent.retrieve} change={retrieve=>update({retrieve})}/>
          {agent.docs.map(d=><div key={d.id} className="row"><span>{d.name}</span><button type="button" onClick={()=>update({docs:agent.docs.filter(f=>f!==d)})}>Remover</button></div>)}
          <input aria-label="Adicionar documentos" type="file" multiple accept={acceptFiles} onChange={e=>{
            const next=new Map(pending)
            const added=Array.from(e.target.files??[]).map(file=>{const id=crypto.randomUUID();next.set(id,file);return {id,name:file.name}})
            stage(next);update({docs:[...agent.docs,...added]}); e.target.value=''
          }}/>
        </details>
        <details><summary>Skills e plugins favoritos</summary>
          <small>Escolha os atalhos do VCS. Você decide quando aplicar cada um.</small>
          {(['skills','plugins'] as const).map(k=><div key={k}><h3>{k}</h3>
            {list<Extension>('lume.'+k+'.1'+p.suffix).map(x=><Switch key={x.id} title={x.name} on={!!agent[k]?.includes(x.id)}
              change={on=>update({[k]:on?[...agent[k]??[],x.id]:agent[k]?.filter(id=>id!==x.id)})}/>)}</div>)}
        </details>
        {error && <p role="alert">{error}</p>}
        <div className="buttons"><button type="button" onClick={cancel}>Cancelar</button>
          <button className="primary" disabled={!agent.name.trim() || model.picture || model.unavailable}>Salvar VCS</button></div>
      </form>
    </Dialog>
  }
  function useAgent(a:Agent) {
    p.apply({...restoreSettings(a.settings),vcs:{id:a.id,name:a.name,locked:a.locked,retrieve:!!a.retrieve && !!a.docs.length}})
  }
  return <Dialog key="home" heading="Oficina" close={p.close} className="workshop">
    <div className="work-tabs">{tabs.map(name=><button key={name} aria-pressed={tab===name} onClick={()=>{go(name);fail('')}}>{name}</button>)}</div>
    {error && <p role="alert">{error}</p>}
    {tab==='VCS' && <>
      <div className="row"><h3>{active?'Em uso · '+active.name:'Assistentes personalizados'}</h3><div className="space"/>
        <button className="primary" onClick={()=>select({id:crypto.randomUUID(),name:'',description:'',docs:[],locked:false,retrieve:true,
          settings:withModel(getModel(p.chat.settings.picture?undefined:p.chat.settings.model))})}><Plus size={16}/>Criar VCS</button></div>
      <small>Usar aplica uma cópia das instruções e dos parâmetros. O histórico continua no chat. Reaplique para receber mudanças.</small>
      {active && <button onClick={()=>p.apply(withModel(getModel(p.chat.settings.model)))}>Voltar ao chat normal e restaurar parâmetros</button>}
      {agents.map(a=><div key={a.id} className="work-card">
        <strong>{a.name}</strong><small>{a.description}</small><small>{getModel(a.settings.model).label} · {a.docs.length} documentos</small>
        <div className="row">
          <button onClick={()=>useAgent(a)} disabled={getModel(a.settings.model).unavailable}>Usar neste chat</button>
          <IconButton label={'Editar '+a.name} onClick={()=>select({...a,settings:restoreSettings(a.settings)})}><Pencil size={16}/></IconButton>
          <IconButton label={'Excluir '+a.name} onClick={async()=>{
            if(!confirm('Excluir o VCS e seus documentos locais? As conversas continuam salvas.'))return
            try{save(agents.filter(v=>v!==a));for(const d of a.docs) await documentFile(p.suffix,d.id,null)}catch(e){fail(message(e))}
          }}><Trash2 size={16}/></IconButton>
        </div>
      </div>)}
    </>}
    {tab!=='VCS' && tab!=='Artefatos' && agents.length>0 && <label className="field">VCS para consultar
      <select value={target?.id??''} onChange={e=>pick(e.target.value)}><option value="">Geral</option>{agents.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select>
    </label>}
    {tab!=='VCS' && <Bench key={tab+selected} {...p} tab={tab} target={target}/>}
  </Dialog>
}

function Bench({suffix,chat,tab,target,draft,insert,attach}:Props & {tab:Tab,target?:Agent}) {
  const kind=tab==='Skills'?'skills':'plugins'
  const key='lume.'+kind+'.1'+suffix
  const [items,setItems]=useState(()=>list<Extension>(key))
  const [error,fail]=useState('')
  const outputs=useMemo(()=>tab==='Artefatos'?artifacts(chat.turns.map(t=>t.answer.text)):[],[chat.turns,tab])
  const [out,show]=useState('')
  const [query,search]=useState(draft)
  const [busy,wait]=useState(false)
  const [abort]=useState(()=>new AbortController())
  useEffect(()=>()=>abort.abort(),[abort])
  const serverKey='lume.mcp.1'+suffix+'.'+(target?.id??'global')
  const [url,change]=useState(()=>localStorage.getItem(serverKey)??'')
  const [client,connect]=useState<Awaited<ReturnType<typeof connectMcp>>>()
  const [which,pick]=useState(0)
  const selected=client?.tools[which]
  const [args,write]=useState('{}')
  const [manifest,edit]=useState(tab==='Plugins'?'{"name":"Ordenar e remover duplicatas","steps":["trim","unique","sort"]}':'')
  const pins=target?.[kind]??[]
  async function run(fn:()=>Promise<void>) {
    if(busy)return
    wait(true);fail('')
    try{await fn()}catch(e){fail(message(e))}finally{wait(false)}
  }
  function save(next:Extension[]) {replace(key,items,next);setItems(next)}
  async function file(d:Doc) {
    const value=await documentFile(suffix,d.id)
    if(!value) throw Error('Documento ausente neste aparelho. Adicione a cópia local no editor do VCS.')
    return value
  }
  return <>
    {tab==='Documentos' && <>
      <label className="field">Encontrar trechos<input value={query} onChange={e=>search(e.target.value)} placeholder="Palavras ou pergunta"/></label>
      <small>Busca local em textos UTF-8. Use Anexar para PDFs e imagens. Revise o resultado antes de enviar.</small>
      {!target?.docs.length && <p>Adicione arquivos no editor de um VCS.</p>}
      {target?.docs.map(d=><div key={d.id} className="work-card"><strong>{d.name}</strong><div className="row">
        <button disabled={busy} onClick={()=>run(async()=>{
          const found=await passages(await file(d),query,abort.signal)
          if(!found.length)throw Error('Nenhum trecho encontrado.')
          show(d.name+'\n\n'+found.join('\n\n…\n\n'))
        })}>Buscar trechos</button>
        <button disabled={busy} onClick={()=>run(async()=>{const f=await file(d);abort.signal.throwIfAborted();attach([f])})}>Anexar</button></div></div>)}
    </>}
    {tab==='Artefatos' && <>
      <small>Abra, edite, baixe ou reutilize um bloco. A resposta original fica intacta.</small>
      {!chat.turns.length && <p>Os textos e blocos de código aparecem aqui após a primeira resposta.</p>}
      <select aria-label="Abrir artefato" value="" onChange={e=>show(outputs[Number(e.target.value)].text)}><option value="">Abrir resposta ou código…</option>
        {outputs.map((a,i)=><option key={a.name} value={i}>{a.name}</option>)}</select>
    </>}
    {(tab==='Plugins'||tab==='Skills') && <>
      <small>{tab==='Skills'?'Importe um SKILL.md. As instruções entram no rascunho quando você escolher.':'Plugins locais em JSON. Etapas disponíveis — trim, sort, unique, uppercase, lowercase e template com {{rascunho}}.'}</small>
      <input aria-label={'Importar '+tab} type="file" accept={tab==='Skills'?'.md,.txt':'.json'} onChange={e=>{
        const f=e.target.files?.[0];if(f)void run(async()=>edit((await readFile(f)).data))
      }}/>
      <textarea rows={4} aria-label={tab} value={manifest} onChange={e=>edit(e.target.value)}/>
      <button disabled={busy||!manifest.trim()} onClick={()=>run(async()=>{
        const name=tab==='Plugins'?tool(manifest,'').name:manifest.match(/^name:\s*(.+)$/m)?.[1]??manifest.split('\n')[0].slice(0,70)
        if(!name.trim())throw Error('Dê um título à Skill na primeira linha.')
        save([{id:crypto.randomUUID(),name,text:manifest},...items]);edit('')
      })}>Adicionar à biblioteca</button>
      {[...items].sort((a,b)=>Number(pins.includes(b.id))-Number(pins.includes(a.id))).map(x=><div className="row" key={x.id}>
        <button onClick={()=>run(async()=>show(tab==='Skills'?useTemplate(x.text,draft):tool(x.text,draft).output))}>{pins.includes(x.id)?'★ ':''}{x.name}</button>
        <IconButton label={'Remover '+x.name} onClick={()=>run(async()=>{if(confirm('Remover '+x.name+'?'))save(items.filter(i=>i!==x))})}><Trash2 size={15}/></IconButton>
      </div>)}
    </>}
    {tab==='MCP' && <>
      <label className="field">Servidor HTTP<input disabled={busy} type="url" value={url} onChange={e=>{change(e.target.value);connect(undefined)}} placeholder="https://servidor/mcp"/></label>
      <small>URL local ao aparelho. Use um endereço sem segredos e com CORS. Somente os argumentos informados serão enviados ao executar.</small>
      <button disabled={busy || !url} onClick={()=>run(async()=>{
        const client=await connectMcp(url,abort.signal)
        localStorage.setItem(serverKey,url);connect(client);pick(0)
      })}>Conectar e listar ferramentas</button>
      {client && !selected && <small>Nenhuma ferramenta disponível.</small>}
      {client && selected && <>
        <select aria-label="Ferramenta" value={which} onChange={e=>{pick(Number(e.target.value));write('{}')}}>{client.tools.map((t,i)=><option key={i} value={i}>{t.name}</option>)}</select>
        <small>{selected.description}</small><details><summary>Esquema</summary><pre>{JSON.stringify(selected.inputSchema,null,2)}</pre></details>
        <label className="field">Argumentos JSON<textarea value={args} rows={4} onChange={e=>write(e.target.value)}/></label>
        <button disabled={busy} onClick={()=>run(async()=>{
          if(confirm('Executar '+selected.name+' em '+url+' com estes argumentos?\n'+args)) show(await client.call(selected.name,args))
        })}>Executar ferramenta</button>
      </>}
    </>}
    {busy && <small role="status">Processando…</small>}
    {error && <p role="alert">{error}</p>}
    {out!=='' && <>
      <label className="field">Resultado editável<textarea rows={9} value={out} onChange={e=>show(e.target.value)}/></label>
      <div className="row">
        <button onClick={()=>{
          const link=document.createElement('a')
          link.href=URL.createObjectURL(new Blob([out],{type:'text/plain'}));link.download='lume-artefato.txt'
          document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),1000)
        }}><FileText size={15}/>Baixar</button>
        <button className="primary" onClick={()=>insert(tab==='Skills'||tab==='Plugins'?out:joinDraft(draft,out))}>
          {tab==='Plugins'?'Aplicar no editor':'Inserir no editor'}</button>
      </div>
    </>}
  </>
}
