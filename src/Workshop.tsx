import {ask} from './interface.ts'
import {useEffect,useState,useMemo} from 'react'
import {Documents,PickFiles} from './Documents.tsx'
import {permission,permissionKey,readOnly,actionBounds} from './automation.ts'
import {Blocks,FolderOpen,BookOpen,Plug,Network,PanelsTopLeft,Plus, Pencil, Trash2, ChevronRight, FileText} from 'lucide-react'
import {getModel, sampling, withModel, engines} from '../shared/models.ts'
import type {Settings} from '../shared/types.ts'
import {Dialog,IconButton,Switch} from './common.tsx'
import {EffortSlider,ModelList} from './Panels.tsx'
import {profiles} from './connections.ts'
import {readFile,restoreSettings,storedSettings,type Keys,type Conversation} from './chat.ts'
import {artifacts,connectMcp,documentFile,list,passages,replace,tool,type Extension,type Doc} from './extensions.ts'
import {joinDraft,useTemplate} from './drafts.ts'

type Agent={id:string,name:string,description:string,settings:Settings,locked:boolean,automatic?:boolean,automate?:boolean,actionLimit?:number,roundLimit?:number,deep?:boolean,retrieve?:boolean,docs:Doc[],skills?:string[],plugins?:string[]}
type Props={suffix:string,chat:Conversation,draft:string,access:Keys,close:()=>void,apply:(s:Settings)=>void,
  insert:(s:string)=>void,attach:(files:File[])=>void}
const tabs=['VCS','Documentos','Skills','Plugins','MCP','Artefatos'] as const
type Tab=typeof tabs[number]
const icons=[Blocks,FolderOpen,BookOpen,Plug,Network,PanelsTopLeft]
const sections=['Perfil','Modelo','Documentos','Ações']
const message=(e:unknown)=>e instanceof Error?e.message:'Falha ao salvar. Confira o espaço disponível.'
export default function Workshop(p:Props) {
  const key='lume.vcs.1'+p.suffix
  const [agents,set]=useState(()=>list<Agent>(key))
  const [edit,select]=useState<Agent>()
  const [original,remember]=useState('')
  const [discard,askDiscard]=useState(false)
  function begin(a:Agent) {
    remember(JSON.stringify(a))
    select(a)
  }
  const [choosing,choose]=useState(false)
  const [tab,go]=useState<Tab>('VCS')
  const [error,fail]=useState('')
  const active=p.chat.settings.vcs
  const [selected,pick]=useState(active?.id??agents[0]?.id)
  const target=agents.find(a=>a.id===selected)
  const [section,move]=useState(0)
  const [saving,busy]=useState(false)
  const [pending,stage]=useState(new Map<string,File>())
  function save(next:Agent[]) {
    replace(key,agents,next)
    set(next)
    fail('')
  }
  async function discardUnused(previous:Doc[],remaining:Agent[]) {
    // A conflict copy can still refer to the original immutable files.
    const keep=new Set(remaining.flatMap(a=>a.docs.map(d=>d.id)))
    for(const d of previous) if(!keep.has(d.id))await documentFile(p.suffix,d.id,null)
  }
  function cancel() {
    if(saving)return
    if(!edit) return p.close()
    if(JSON.stringify(edit)!==original){askDiscard(true);return}
    exitEditor()
  }
  function exitEditor(){
    askDiscard(false)
    select(undefined);stage(new Map());fail('')
  }
  useEffect(()=>{if(!edit)move(0)},[edit])
  if(edit) {
    const agent=edit
    const s=agent.settings, model=getModel(s.model)
    const caps=sampling(model,s.effort)
    const update=(patch:Partial<Agent>)=>select({...agent,...patch})
    const change=(patch:Partial<Settings>)=>update({settings:withModel(model,{...s,...patch})})
    const old=agents.find(a=>a.id===agent.id)
    if(discard)return <Dialog key="discard" heading="Descartar alterações?" className="discard-editor" close={()=>askDiscard(false)}>
      <p>As alterações em <strong>{agent.name.trim()||'Novo VCS'}</strong> ainda não foram salvas.{pending.size>0?' Os novos anexos também serão descartados.':''}</p>
      <div className="buttons"><button className="discard" onClick={exitEditor}>Descartar</button>
        <button className="primary" data-focus onClick={()=>askDiscard(false)}>Continuar editando</button></div>
    </Dialog>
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
        const next=[value,...agents.filter(a=>a.id!==agent.id)]
        save(next)
        pick(value.id);stage(new Map());select(undefined)
        await discardUnused(old?.docs??[],next)
      } catch(e){fail(message(e))} finally {busy(false)}
    }
    return <Dialog key="editor" heading={old?'Editar VCS':'Criar VCS'} close={cancel} className="workshop">
      <form inert={saving} onInvalidCapture={e=>move(Number((e.target as HTMLElement).closest('section')?.dataset.step??0))} onSubmit={e=>{e.preventDefault();void finish()}}>
        <div className="step-tabs">{sections.map((name,i)=><button key={name} type="button" aria-pressed={i===section}
          onClick={e=>{move(i);e.currentTarget.closest('dialog')?.scrollTo(0,0)}}>{name}{i===2 && agent.docs.length>0?' ('+agent.docs.length+')':''}</button>)}</div>
        <section data-step="0" hidden={section!==0}>
        <div className="duo">
          <label className="field">Nome<input data-focus required value={agent.name} onChange={e=>update({name:e.target.value})} placeholder="Meu assistente"/></label>
          <label className="field">Descrição<input value={agent.description} onChange={e=>update({description:e.target.value})} placeholder="Para que serve?"/></label>
        </div>
        <label className="field">Instruções do sistema<textarea rows={7} value={s.system} onChange={e=>change({system:e.target.value})}/></label>
        <small>{s.system.length.toLocaleString('pt-BR')} caracteres · Somente este texto vai no campo de sistema. Em branco, o campo é omitido.</small>
        </section>
        <section data-step="1" hidden={section!==1}>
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
        </section>
        <section data-step="2" hidden={section!==2}>
          <label className="field">Consulta ao enviar<select value={!agent.retrieve?'off':agent.automatic?'auto':'review'}
            onChange={e=>update({retrieve:e.target.value!=='off',automatic:e.target.value==='auto'})}>
            <option value="auto">Automática</option><option value="review">Revisar antes de enviar</option><option value="off">Desligada</option>
          </select></label>
          {agent.retrieve && <small>{agent.automatic?'O Lume seleciona trechos, páginas ou imagens sem enviar o PDF inteiro.':'Escolha os anexos antes de enviar.'} A leitura de imagens exige um modelo com visão.</small>}
          {agent.retrieve && agent.automatic && <Switch title="Aprofundar consulta" text="Permite ao modelo pedir novos trechos ou páginas. Usa ações e rodadas. Exige chamadas de função." on={!!agent.deep} change={deep=>update({deep})}/>}
          <Documents suffix={p.suffix} docs={agent.docs} pending={pending} change={(docs,next)=>{stage(next);update({docs})}} fail={fail}/>
        </section>
        <section data-step="3" hidden={section!==3}>
          <Switch title="Uso automático" text="O modelo pode chamar as Skills e os plugins selecionados. Cada rodada adicional pode consumir tokens." on={!!agent.automate} change={automate=>update({automate})}/>
          <div className="duo">{(['actionLimit','roundLimit'] as const).map(k=>{
            const rule=actionBounds[k]
            return <label className="field" key={k}>{rule.label}
              <input type="number" min={0} max={rule.max} step={1} placeholder={String(rule.initial)} value={agent[k]??''}
                onChange={e=>update({[k]:e.target.value===''?undefined:e.target.valueAsNumber})}/></label>
          })}</div>
          <small>Por pergunta, até 100 ações e 50 rodadas extras. Zero em qualquer campo desliga as ações automáticas, inclusive MCP e consultas adicionais. Vazio usa os valores sugeridos.</small>
          <small>Importe os itens na Oficina e selecione-os abaixo. A autorização automática de ferramentas MCP fica na aba MCP deste aparelho.</small>
          {(['skills','plugins'] as const).map(k=><div key={k}><h3>{k}</h3>
            {!list<Extension>('lume.'+k+'.1'+p.suffix).length && <small>Nenhum item importado.</small>}
            {list<Extension>('lume.'+k+'.1'+p.suffix).map(x=><Switch key={x.id} title={x.name} on={!!agent[k]?.includes(x.id)}
              change={on=>update({[k]:on?[...agent[k]??[],x.id]:agent[k]?.filter(id=>id!==x.id)})}/>)}</div>)}
        </section>
        {error && <p role="alert">{error}</p>}
        <div className="buttons sticky-actions"><button type="button" onClick={cancel}>Cancelar</button>
          <button className="primary" disabled={!agent.name.trim() || model.picture || model.unavailable}>Salvar VCS</button></div>
      </form>
    </Dialog>
  }
  function useAgent(a:Agent) {
    p.apply({...restoreSettings(a.settings),vcs:{id:a.id,name:a.name,locked:a.locked,automatic:a.automatic===true,retrieve:!!a.retrieve && !!a.docs.length}})
  }
  return <Dialog key="home" heading="Oficina" close={p.close} className="workshop">
    <div className="work-tabs office-nav">{tabs.map((name,i)=>{
      const Icon=icons[i]
      return <button key={name} aria-pressed={tab===name} onClick={()=>{go(name);fail('')}}><Icon size={17}/>{name}</button>
    })}</div>
    {error && <p role="alert">{error}</p>}
    {tab==='VCS' && <>
      <div className="row"><h3>{active?'Em uso · '+active.name:'Assistentes personalizados'}</h3><div className="space"/>
        <button className="primary" onClick={()=>begin({id:crypto.randomUUID(),name:'',description:'',docs:[],locked:false,retrieve:true,automatic:true,
          settings:withModel(getModel(p.chat.settings.picture?undefined:p.chat.settings.model))})}><Plus size={16}/>Criar VCS</button></div>
      <small>Usar aplica uma cópia das instruções e dos parâmetros. O histórico continua no chat. Reaplique para receber mudanças.</small>
      {active && <button onClick={()=>p.apply(withModel(getModel(p.chat.settings.model)))}>Voltar ao chat normal e restaurar parâmetros</button>}
      {!agents.length && <button className="office-empty" onClick={()=>go('Documentos')}><FolderOpen size={19}/><span>Explore a Oficina<small>Documentos, Skills e ferramentas do seu assistente</small></span><ChevronRight size={15}/></button>}
      {agents.map(a=><div key={a.id} className="work-card">
        <strong>{a.name}</strong><small>{a.description}</small><small>{getModel(a.settings.model).label} · {a.docs.length} {a.docs.length===1?'documento':'documentos'}</small>
        <div className="row">
          <button onClick={()=>useAgent(a)} disabled={getModel(a.settings.model).unavailable}>Usar neste chat</button>
          <IconButton label={'Editar '+a.name} onClick={()=>begin({...a,settings:restoreSettings(a.settings)})}><Pencil size={16}/></IconButton>
          <IconButton label={'Excluir '+a.name} onClick={async()=>{
            if(!await ask('Excluir o VCS dos aparelhos sincronizados? Os arquivos locais deste VCS serão removidos. As conversas e as partes já gravadas no Drive serão mantidas.','Excluir','Excluir VCS?'))return
            try{
              const next=agents.filter(v=>v!==a)
              save(next)
              await discardUnused(a.docs,next)
            }catch(e){fail(message(e))}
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
  const [grants,grant]=useState(()=>list<string>(permissionKey(serverKey)))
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
      <small>Busque em textos e PDFs com texto selecionável. Para imagens, use Anexar com um modelo com visão.</small>
      {!target?.docs.length && <p>Adicione arquivos no editor de um VCS.</p>}
      {target?.docs.map(d=><div key={d.id} className="work-card"><strong>{d.name}</strong><div className="row">
        <button disabled={busy || /\.(png|webp|jpe?g)$/i.test(d.name)} onClick={()=>run(async()=>{
          const f=await file(d)
          const found=f.type==='application/pdf' || /\.pdf$/i.test(d.name)?
            await (await import('./pdf.ts')).pdfPassages(f,query,abort.signal,false):await passages(f,query,abort.signal)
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

      <PickFiles label={'Importar '+tab} accept={tab==='Skills'?'.md,.txt':'.json'} more={tab==='Skills'?'Markdown ou texto':'Manifesto JSON'} add={files=>void run(async()=>edit((await readFile(files[0])).data))}/>
      <textarea rows={4} aria-label={tab} value={manifest} onChange={e=>edit(e.target.value)}/>
      <button disabled={busy||!manifest.trim()} onClick={()=>run(async()=>{
        const name=tab==='Plugins'?tool(manifest,'').name:manifest.match(/^name:\s*(.+)$/m)?.[1]??manifest.split('\n')[0].slice(0,70)
        if(!name.trim())throw Error('Dê um título à Skill na primeira linha.')
        save([{id:crypto.randomUUID(),name,text:manifest},...items]);edit('')
      })}>Adicionar à biblioteca</button>
      {[...items].sort((a,b)=>Number(pins.includes(b.id))-Number(pins.includes(a.id))).map(x=><div className="row" key={x.id}>
        <button onClick={()=>run(async()=>show(tab==='Skills'?useTemplate(x.text,draft):tool(x.text,draft).output))}>{pins.includes(x.id)?'★ ':''}{x.name}</button>
        <IconButton label={'Remover '+x.name} onClick={()=>run(async()=>{if(await ask('Remover “'+x.name+'” da biblioteca?','Remover','Remover item?'))save(items.filter(i=>i!==x))})}><Trash2 size={15}/></IconButton>
      </div>)}
    </>}
    {tab==='MCP' && <>
      <label className="field">Servidor HTTP<input disabled={busy} type="url" value={url} onChange={e=>{change(e.target.value);connect(undefined)}} placeholder="https://servidor/mcp"/></label>
      <small>URL local ao aparelho. Use um endereço sem segredos e com CORS. Somente os argumentos informados serão enviados ao executar.</small>
      <button disabled={busy || !url} onClick={()=>run(async()=>{
        const client=await connectMcp(url,abort.signal)
        localStorage.setItem(serverKey,url);connect(client);pick(0)
      })}>Conectar e listar ferramentas</button>
      {!!grants.length && <button disabled={busy} onClick={()=>run(async()=>{localStorage.removeItem(permissionKey(serverKey));grant([])})}>Revogar permissões automáticas ({grants.length})</button>}
      {client && !selected && <small>Nenhuma ferramenta disponível.</small>}
      {client && selected && <>
        <select aria-label="Ferramenta" value={which} onChange={e=>{pick(Number(e.target.value));write('{}')}}>{client.tools.map((t,i)=><option key={i} value={i}>{t.name}</option>)}</select>
        <small>{selected.description}</small><details><summary>Esquema</summary><pre>{JSON.stringify(selected.inputSchema,null,2)}</pre></details>
        {target && readOnly(selected)?<Switch title="Permitir consultas automáticas" text="Neste aparelho e VCS. O servidor deve ser confiável. Argumentos podem conter dados da conversa."
          on={grants.includes(permission(url,selected))} disabled={busy} change={on=>void run(async()=>{
            if(on && !await ask('Permitir ao VCS '+target.name+' consultar '+selected.name+' em '+url+' durante as respostas? O modelo define os argumentos e recebe os resultados. Autorize apenas leituras em servidores confiáveis.','Permitir','Autorizar ferramenta MCP?'))return
            const value=permission(url,selected)
            const next=on?[...grants,value]:grants.filter(x=>x!==value)
            localStorage.setItem(permissionKey(serverKey),JSON.stringify(next))
            grant(next)
          })}/>:<small>{target?'A execução automática exige uma ferramenta declarada somente leitura.':'Selecione um VCS para configurar o uso automático.'}</small>}
        <label className="field">Argumentos JSON<textarea value={args} rows={4} onChange={e=>write(e.target.value)}/></label>
        <button disabled={busy} onClick={()=>run(async()=>{
          if(await ask('Executar '+selected.name+' em '+url+' com estes argumentos?\n'+args,'Executar','Confirmar chamada MCP')) show(await client.call(selected.name,args))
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
