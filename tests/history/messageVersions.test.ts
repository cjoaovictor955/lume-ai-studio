import assert from 'node:assert/strict'
import test from 'node:test'
import {getModel,withModel} from '../../shared/models.ts'
import {conversation,newAnswer,opening,stableTopic,title,type Conversation} from '../../src/chat/chat.ts'
import {logic} from '../../src/platform/logic.ts'
import {versionIndex,versionLink,versionSlot} from '../../src/history/messageVersions.ts'
import {branchTree,editAnswer,fork,organizedHistory,revisionBranch,versionGroups} from '../../src/history/versions.ts'
import {swipeAction} from '../../src/ui/useSwipes.ts'
import {empty,summarize,sidebarRows} from '../../src/history/workspace.ts'

function messages(count=2){
  const chat=conversation(withModel(getModel()))
  for(let i=0;i<count;i++)chat.turns.push({
    prompt:{role:'user',text:'Pergunta '+i},answer:{...newAnswer(chat.settings.model),text:'Resposta '+i}
  })
  return chat
}
const index=(...chats:Conversation[])=>versionIndex(chats.map(c=>summarize(empty(c))!))

test('Salvar só configurações não equivale a uma mensagem pendente',()=>{
  const chat=messages(0)
  chat.settings.system='Instruções'
  const state=empty(chat)
  assert.equal(summarize(state)?.configuredOnly,true)
  for(const draft of [{text:'Hoje'},{citation:'Trecho'},{partial:'Parcial'}]){
    const row=summarize({...state,...draft})
    assert.equal(row?.draft,true)
    assert.ok(!row?.configuredOnly)
  }
})

test('Agrupa edições e regenerações em ordem de criação sem incluir VCS ou ramos manuais',()=>{
  const a=messages()
  const b=editAnswer(a,0,'Ajuste',false)
  const c=editAnswer(b,0,'Trecho',true)
  const d=revisionBranch(a,0,'Nova resposta','answer',0)
  assert.equal(versionLink(d),null)
  d.turns.push({...a.turns[0],answer:{...a.turns[0].answer,text:'Nova'}})
  b.branch!.created=10
  c.branch!.created=20
  d.branch!.created=30
  b.updated=999
  const manual=fork(a,0,'Branch',1,true)
  const vcs=fork(a,0,'Nova resposta')
  const at=index(d,manual,c,vcs,b,a)
  assert.equal(at(a.id,0)?.answer?.count,4)
  assert.equal(at(a.id,0)?.answer?.next?.id,b.id)
  assert.equal(at(b.id,0)?.answer?.next?.id,c.id)
  assert.equal(at(c.id,0)?.answer?.previous?.id,b.id)
  assert.equal(at(d.id,0)?.answer?.previous?.id,c.id)
  assert.equal(at(d.id,0)?.answer?.next,undefined)
  assert.equal(at(manual.id,0),undefined)
  assert.equal(at(vcs.id,0),undefined)
  assert.equal(at(a.id,1),undefined)
  assert.equal(a.turns[0].answer.text,'Resposta 0')
})

test('A pergunta editada volta à resposta de origem. A regeneração pertence só à pergunta escolhida',()=>{
  const a=messages(), b=editAnswer(a,1,'Dois',false)
  const c=revisionBranch(b,1,'Edit','prompt',1)
  c.turns.push({...b.turns[1],prompt:{role:'user',text:'Outra?'}})
  const d=editAnswer(c,1,'Quatro',true)
  const at=index(a,b,c,d)
  assert.equal(at(c.id,1)?.prompt?.previous?.id,b.id)
  assert.equal(at(d.id,1)?.prompt?.previous?.id,b.id)
  assert.equal(at(b.id,1,d.id)?.prompt?.next?.id,d.id)
  assert.equal(at(b.id,1)?.answer?.count,2)
  assert.equal(at(b.id,1)?.prompt?.position,1)
  assert.equal(at(d.id,1)?.prompt?.position,2)
  assert.equal(at(d.id,1)?.answer?.previous?.id,c.id)
  assert.equal(at(a.id,1)?.prompt?.next?.id,c.id)
})

test('A edição sem histórico na página anterior volta ao turno correto, sem copiar mensagens omitidas',()=>{
  const a=messages(23)
  const b=revisionBranch(a,6,'Edit','prompt',0)
  b.turns.push(a.turns[6])
  const c=editAnswer(a,19,'Nova',false)
  const at=index(a,b,c)
  assert.deepEqual(at(b.id,0)?.prompt?.previous,{id:a.id,index:6,side:'prompt'})
  assert.deepEqual(at(c.id,6)?.prompt?.next,{id:b.id,index:0,side:'prompt'})
  assert.equal(at(a.id,0),undefined)
  assert.equal(at(b.id,6),undefined)
})

test('Versões antigas localizadas e remoção da conversa original não oferecem destinos ausentes',()=>{
  const a=messages()
  const old=['Edited question','Pregunta editada','Pergunta editada'].map(kind=>{
    const version=fork(a,1,kind)
    delete version.branch!.change
    delete version.branch!.manual
    return version
  })
  assert.ok(old.every(chat=>versionLink(chat)?.side==='prompt'))
  const orphan=index(old[0])
  assert.equal(orphan(old[0].id,1),undefined)
  const siblings=index(...old)
  for(const v of old){
    const group=siblings(v.id,1)?.prompt
    assert.equal(group?.count,3)
    assert.notEqual(group?.previous?.id,a.id)
    assert.notEqual(group?.next?.id,a.id)
  }
  old[1].branch!.parent=old[1].id
  assert.equal(versionLink(old[1]),null)
})

test('Prévia avança só uma versão e retorna à continuação exata sem trocar o ramo ativo',()=>{
  const original=messages(6)
  const v2=editAnswer(original,1,'Resposta dois',false)
  const v3=editAnswer(v2,1,'Resposta três',false)
  v2.branch!.created=10
  v3.branch!.created=20
  const active=editAnswer(original,5,'Continuação independente',false)
  const at=index(original,v2,v3,active,fork(original,1,'Ramo',2,true))
  const slot={id:active.id,index:1}
  const second=versionSlot(at,slot)?.answer?.next
  assert.equal(second?.id,v2.id)
  const third=versionSlot(at,slot,second)?.answer?.next
  assert.equal(third?.id,v3.id)
  assert.equal(versionSlot(at,slot,third)?.answer?.previous?.id,v2.id)
  assert.deepEqual(versionSlot(at,slot,second)?.answer?.previous,{...slot,side:'answer'})
  assert.equal(active.turns[5].answer.text,'Continuação independente')
})

test('Só o comando manual cria outro item, inclusive quando parte de uma versão',()=>{
  const root=messages(3)
  root.name='Meu título'
  root.starred=true
  const edit=editAnswer(root,1,'Novo texto',false)
  const manual=fork(edit,1,'Ramo',2,true)
  const retry=editAnswer(manual,0,'Versão do ramo',true)
  const nested=fork(retry,0,'Branch',1,true)
  const list=[retry,edit,manual,root,nested]
  for(const [i,c] of list.entries())c.updated=99-i
  const original=structuredClone(list)
  assert.equal(edit.name,root.name)
  assert.equal(edit.starred,true)
  assert.equal(manual.starred,undefined)
  const rows=list.map(c=>summarize(empty(c))!)
  for(const group of [versionGroups(list,retry.id),versionGroups(rows,retry.id)]){
    assert.deepEqual(group.visible.map(c=>c.id),[retry.id,edit.id,nested.id])
    assert.equal(group.base(retry.id)?.id,manual.id)
    assert.equal(group.head(root.id)?.id,edit.id)
    assert.ok(group.multiple(edit.id))
    assert.ok(!group.multiple(nested.id))
  }
  const tree=branchTree(retry,list)
  assert.deepEqual(tree.map(r=>[r.chat.id,r.level,r.branch?.kind]),[
    [edit.id,0,undefined],[retry.id,1,'Ramo'],[nested.id,2,'Branch']])
  assert.deepEqual(list,original)
  assert.equal(index(...list)(edit.id,1)?.answer?.count,2)
  assert.equal(index(...list)(retry.id,0)?.answer?.count,2)
  assert.equal(index(...list)(nested.id,0),undefined)
})

test('Falhas antigas não substituem o chat completo, nem escondem ramos órfãos',()=>{
  const root=messages(2)
  const interrupted=revisionBranch(root,1,'Nova resposta','answer',1)
  interrupted.updated=root.updated+1
  const manual=fork(interrupted,0,'Ramo',1,true)
  const list=[interrupted,root,manual]
  const rows=list.map(c=>summarize(empty(c))!)
  for(const group of [versionGroups(list),versionGroups(rows)]){
    assert.equal(group.head(interrupted.id)?.id,root.id)
    assert.deepEqual(group.visible.map(c=>c.id),[root.id,manual.id])
  }
  const edit=editAnswer(manual,0,'Texto',false)
  assert.equal(branchTree(edit,[root,edit]).length,2)
  manual.branch!.parent=manual.id
  assert.equal(branchTree(root,list).length,2)
  const older=editAnswer(root,0,'Um',false)
  const newer=editAnswer(older,0,'Dois',false)
  assert.equal(versionGroups([root,newer]).visible.length,1)
})

test('Editar ou regenerar preserva o assunto original mesmo ao remover um nome manual antigo',()=>{
  const original=messages()
  original.turns[0].prompt.text='Planejamento da viagem à Patagônia'
  const topic=title(original)
  const renamed={...original,name:'Férias de julho'}
  for(const edit of [
    revisionBranch(renamed,1,'Pergunta editada','prompt',0),
    revisionBranch(renamed,0,'Nova resposta','answer',0),
    editAnswer(renamed,0,'Texto revisto',false),
    editAnswer(renamed,0,'Outro trecho',true)
  ]){
    if(!edit.turns.length)edit.turns.push({...original.turns[1],prompt:{role:'user',text:'Mude a última linha'}})
    assert.equal(title(edit),renamed.name)
    assert.equal(title(stableTopic({...edit,name:undefined})),topic)
  }
  assert.equal(renamed.autoTitle,undefined)
})

test('Uma saudação editada pode ganhar o primeiro assunto sem congelar o título provisório',()=>{
  const greeting=messages(1)
  greeting.turns[0].prompt.text='Olá'
  const fresh=revisionBranch(greeting,0,'Pergunta editada','prompt',0)
  assert.equal(fresh.autoTitle,undefined)
  fresh.turns.push({...greeting.turns[0],prompt:{role:'user',text:'Planejamento da viagem de férias'}})
  const edit=stableTopic(fresh)
  assert.match(title(edit),/viagem/i)
  const rows=[edit,greeting].map(c=>summarize(empty(c))!)
  assert.equal(title(organizedHistory([edit,greeting])[0]),title(edit))
  assert.equal(sidebarRows(versionGroups(rows,edit.id))[0].label,title(edit))
  for(const placeholder of ['Nova conversa','New chat','Nuevo chat','Olá!','Olá']){
    const old={...greeting,autoTitle:placeholder}
    assert.equal(title(organizedHistory([edit,old])[0]),title(edit))
    const legacy=[rows[0],{...rows[1],label:placeholder}]
    assert.equal(sidebarRows(versionGroups(legacy,edit.id))[0].label,title(edit))
    const pinned={...legacy[1],organizedAt:1,starred:true}
    const visible=sidebarRows(versionGroups([rows[0],pinned],edit.id))[0]
    assert.equal(visible.label,title(edit))
    assert.equal(visible.starred,true)
    const [listed]=organizedHistory([edit,{...old,organizedAt:1,starred:true}])
    assert.equal(listed.autoTitle,edit.autoTitle)
    assert.equal(listed.starred,true)
    const manual={...pinned,named:true}
    assert.equal(sidebarRows(versionGroups([rows[0],manual],edit.id))[0].label,placeholder)
  }
})

test('Uma edição antiga sem nome mantém o título original na lateral e no histórico, sem herdar pasta ou favoritos',()=>{
  const original={...messages(),autoTitle:'Roteiro na Patagônia',folder:'roteiros'}
  const edit={...editAnswer(original,1,'Ajuste',false),autoTitle:'Reescreva o final',folder:'viagens',starred:true}
  const named={...editAnswer(original,1,'Outro',false),name:'Título escolhido'}
  const branch=fork(original,0,'Ramo',1,true)
  const list=[edit,original,named,branch]
  const rows=list.map(c=>summarize(empty(c))!)
  const projected=organizedHistory(list)
  assert.deepEqual(projected.map(title),[original.autoTitle,original.autoTitle,named.name,branch.name])
  assert.equal(projected[0].starred,true)
  assert.equal(projected[0].folder,'viagens')
  for(const chat of list){
    const shown=sidebarRows(versionGroups(rows,chat.id)).find(c=>c.id===chat.id)!
    assert.equal(shown.label,chat===edit?original.autoTitle:title(chat))
    assert.equal(shown.starred,chat.starred)
  }
  assert.equal(edit.autoTitle,'Reescreva o final')
  assert.equal(organizedHistory([edit])[0],edit)
  assert.equal(sidebarRows(versionGroups(rows.slice(0,1)))[0].label,edit.autoTitle)
})

test('Índice legado só compartilha título após verificar o nome e nunca usa conteúdo de rascunho',()=>{
  const root={...messages(),autoTitle:'Plano da viagem'}
  const original=summarize(empty(root))!
  const edit=editAnswer(root,0,'Novo',false)
  const old={...summarize(empty(edit))!,label:'Resuma o texto',version:'legado'}
  delete old.named
  const native=logic()
  const label=()=>sidebarRows(versionGroups([old,original],edit.id))[0].label
  assert.equal(label(),'Resuma o texto')
  const batch=native.backfill_batches(Array.from({length:45},(_,i)=>({...old,id:String(i)})))
  assert.equal(batch.flat().length,40)
  const current={...old}
  assert.equal(native.need_backfill(old,current),true)
  assert.equal(native.backfill(old,current,edit,{opening}),true)
  assert.equal(native.need_backfill(old,current),false)
  assert.equal(old.version,'legado')
  assert.equal(old.label,'Resuma o texto')
  assert.equal(label(),root.autoTitle)
  const draft={...original,draft:true,opening:'',label:'Ainda não enviado'}
  assert.equal(sidebarRows(versionGroups([old,draft],edit.id))[0].label,old.label)
})

test('Organização sincronizada mantém o título, a pasta e a estrela entre versões sem mover o rascunho',()=>{
  const a=messages(), b=editAnswer(a,0,'Revisão',false)
  const other=fork(a,0,'Ramo',1,true)
  const updated={...a,name:'Novo nome',folder:'x',starred:true,organizedAt:50}
  const rows=[summarize({...empty(updated),text:'apenas aqui'})!,summarize(empty(b))!]
  const group=versionGroups(rows,b.id)
  assert.equal(group.metadata(b.id)?.label,'Novo nome')
  assert.ok(group.hasDraft(b.id))
  assert.ok(!group.head(b.id)?.draft)
  const [visible]=sidebarRows(group)
  assert.deepEqual([visible.id,visible.label,visible.starred,visible.draft,visible.branch],[b.id,'Novo nome',true,false,false])
  assert.equal(sidebarRows(versionGroups(rows,a.id))[0].draft,true)
  const [,edit,manual]=organizedHistory([updated,b,other])
  assert.deepEqual([edit.name,edit.folder,edit.starred],['Novo nome','x',true])
  assert.equal(manual.name,other.name)
  assert.equal(b.name,undefined)
})

test('Caminhos anteriores à 1.14 continuam independentes na árvore, na lateral e ao renomear',()=>{
  const root=messages(6)
  root.name='Projeto A'
  root.organizedAt=50
  const old=[root]
  for(let i=1;i<=6;i++){
    const path=fork(old[i-1],5,i<4?'Nova resposta':'Pergunta editada')
    delete path.branch!.change
    if(i<6)delete path.branch!.manual
    path.name='Edição · alternativa '+i
    old.push(path)
  }
  const next=editAnswer(old[3],4,'Nova resposta atual',false)
  const list=[next,...old]
  const tree=branchTree(next,list)
  assert.equal(tree.length,7)
  assert.deepEqual(new Set(branchTree(next,list,true).map(row=>row.chat.id)),new Set(list.map(c=>c.id)))
  assert.deepEqual(tree.map(r=>r.level),[0,1,2,3,4,5,6])
  assert.equal(tree[3].chat.id,next.id)
  assert.equal(tree[4].branch?.parent,next.id)
  const indexRows=list.map(c=>summarize(empty(c))!)
  const group=versionGroups(indexRows,next.id)
  assert.equal(group.visible.length,7)
  assert.equal(group.base(next.id)?.id,old[3].id)
  assert.equal(group.metadata(next.id),undefined)
  assert.deepEqual(organizedHistory(list).map(c=>c.name),list.map(c=>c.name))
})

test('Gestos ignoram deslocamento vertical, toque curto e seleção prolongada. A borda abre o menu móvel',()=>{
  const start={x:110,y:150,time:200,id:7,index:15,area:'answer' as const,chat:'a'}
  assert.equal(swipeAction(start,140,150,310,true),undefined)
  assert.equal(swipeAction(start,201,210,410,true),undefined)
  assert.equal(swipeAction(start,201,150,1500,true),undefined)
  assert.deepEqual(swipeAction(start,30,160,440,true),{zone:'answer',direction:'left',index:15})
  assert.equal(swipeAction({...start,area:'prompt'},199,160,440,true)?.zone,'prompt')
  assert.equal(swipeAction({...start,x:33},123,160,440,true)?.zone,'menu')
  assert.equal(swipeAction({...start,x:33},123,160,440,false)?.zone,'answer')
  assert.equal(swipeAction({...start,area:'drawer'},14,160,440,true)?.zone,'drawer')
  assert.equal(swipeAction({...start,area:'intro'},14,160,440,true)?.zone,'search')
  assert.equal(swipeAction({...start,area:'log'},14,160,440,true),undefined)
})
