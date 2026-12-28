import {useState} from 'react'
import {ArrowUpRight,BookOpen,Braces,Bug,CheckCheck,ClipboardList,FileText,FlaskConical,FolderOpen,Lightbulb,Users} from 'lucide-react'
import {Dialog} from '../ui/common.tsx'
import {t} from '../ui/i18n.ts'

export function ProjectWelcome(){
  return <div className="xp-welcome">
    <div className="project-folder" aria-hidden="true">
      <i/><i/><span><Braces size={22}/></span>
    </div>
    <strong>{t('Arquivos do projeto','Project files','Archivos del proyecto')}</strong>
    <p>{t('Abra seus arquivos e escolha quais trechos enviar à equipe.',
      'Open files and choose which excerpts to send to the team.',
      'Abre archivos y elige qué fragmentos compartir con el equipo.')}</p>
  </div>
}

export function Starters({code,write}:{code:boolean,write:(text:string)=>void}){
  const examples=code?[
    [Bug,t('Corrigir um bug','Fix a bug','Corregir un error'),t('Diagnóstico e correção','Diagnosis and fix','Diagnóstico y solución'),
      t('Investigue o erro nos trechos selecionados. Mostre como reproduzir, proponha a menor correção e um teste de regressão.\n\nComportamento observado: ',
        'Investigate the selected code. Show how to reproduce the issue, suggest a minimal fix and a regression test.\n\nObserved behavior: ',
        'Investiga el error. Muestra cómo reproducirlo, propone una corrección mínima y una prueba de regresión.\n\nComportamiento observado: ')],
    [Braces,t('Revisar código','Review code','Revisar código'),t('Riscos e melhorias','Risks and improvements','Riesgos y mejoras'),
      t('Revise os trechos selecionados por ordem de gravidade. Indique arquivo, linha, impacto e correção. Diferencie falhas confirmadas de hipóteses.',
        'Review the selected code in severity order. Include file, line, impact and fix. Separate confirmed bugs from hypotheses.',
        'Revisa los fragmentos por gravedad. Indica archivo, línea, impacto y solución. Distingue fallos confirmados de hipótesis.')],
    [FlaskConical,t('Criar testes','Write tests','Crear pruebas'),t('Casos e cobertura','Cases and coverage','Casos y cobertura'),
      t('Escreva testes para os trechos selecionados usando o padrão do projeto. Cubra o fluxo principal, os limites e as falhas. Inclua o comando para rodar.',
        'Write tests for the selected code following the project conventions. Include typical, boundary and failure cases and the test command.',
        'Escribe pruebas para los fragmentos con las convenciones del proyecto. Incluye casos normales, límites, fallos y el comando de ejecución.')]
  ] as const:[
    [ClipboardList,t('Plano de ação','Action plan','Plan de acción'),t('Etapas e responsáveis','Steps and owners','Pasos y responsables'),
      t('Organize o trabalho em etapas, responsáveis, dependências e prazos. Marque informações em aberto e termine com uma lista de tarefas.\n\nObjetivo: ',
        'Plan the steps, owners, dependencies and deadlines. Flag open questions and end with a checklist.\n\nObjective: ',
        'Organiza etapas, responsables, dependencias y plazos. Señala dudas y termina con una lista de tareas.\n\nObjetivo: ')],
    [FileText,t('Resumo executivo','Executive summary','Resumen ejecutivo'),t('Decisões e próximos passos','Decisions and next steps','Decisiones y próximos pasos'),
      t('Escreva um resumo executivo com base nas fontes incluídas. Destaque decisões, evidências, riscos e próximos passos.',
        'Write an executive summary from the included sources. Highlight decisions, evidence, risks and next steps.',
        'Redacta un resumen ejecutivo con las fuentes incluidas. Destaca decisiones, pruebas, riesgos y próximos pasos.')],
    [Lightbulb,t('Comparar opções','Compare options','Comparar opciones'),t('Critérios e recomendação','Criteria and recommendation','Criterios y recomendación'),
      t('Compare as alternativas pelos mesmos critérios. Explique vantagens, custos e riscos, e recomende uma opção.\n\nAlternativas: ',
        'Compare the alternatives using the same criteria. Explain benefits, costs and risks, and recommend an option.\n\nOptions: ',
        'Compara las alternativas con los mismos criterios. Explica ventajas, costes y riesgos y recomienda una opción.\n\nOpciones: ')]
  ] as const
  return <div className="desk-starters" role="group" aria-label={t('Começar com um modelo','Start from a template','Empezar con una plantilla')}>
    {examples.map(([Icon,label,hint,text])=><button key={label} onClick={()=>write(text)}>
      <Icon size={18}/><span>{label}<small>{hint}</small></span><ArrowUpRight size={14}/>
    </button>)}
  </div>
}

export function Guide({code,show}:{code:boolean,show:(key:'board'|'files'|'team')=>void}){
  const [open,set]=useState(false)
  const title=t('Como usar','How to use','Cómo usar')+' '+(code?'Code':'Work')
  return <>
    <button className="desk-guide" onClick={()=>set(true)}><BookOpen size={15}/>{title}</button>
    {open&&<Dialog heading={title} close={()=>set(false)} className="desk-help">
      <p>{code?t('Abra arquivos e selecione as linhas relevantes. A equipe só recebe os trechos incluídos no pedido.',
        'Open files and select relevant lines. Only included excerpts go to the team.',
        'Abre archivos y selecciona las líneas relevantes. Solo se envían los fragmentos incluidos.'):
        t('Escolha um projeto e liste as tarefas. Inclua as pendências no pedido para gerar uma entrega a partir da lista.',
        'Choose a project and list its tasks. Add open tasks to your request to create a deliverable.',
        'Elige un proyecto y enumera las tareas. Incluye las pendientes en la solicitud para crear una entrega.')}</p>
      <button onClick={()=>{set(false);show(code?'files':'board')}}>{code?<FolderOpen size={16}/>:<CheckCheck size={16}/>}{code?t('Ver arquivos','View files','Ver archivos'):t('Ver tarefas','View tasks','Ver tareas')}</button>
      <p>{t('Escolha o modelo, a função e as Skills de cada agente. Confira as etapas e o limite de chamadas antes de executar.',
        'Choose a model, role and skills for each agent. Review the steps and call limit before running.',
        'Elige modelo, función y habilidades de cada agente. Revisa etapas y límite de llamadas antes de ejecutar.')}</p>
      <button onClick={()=>{set(false);show('team')}}><Users size={16}/>{t('Configurar equipe','Set up team','Configurar equipo')}</button>
      <p>{code?t('Ative “Propor alterações e comandos” para revisar e copiar sugestões. A execução local exige o aplicativo Windows e autorização.',
        'Enable “Suggest edits and commands” to review and copy suggestions. Local execution requires the Windows app and your approval.',
        'Activa “Proponer cambios y comandos” para revisar y copiar propuestas. La ejecución local requiere la aplicación Windows y tu autorización.'):
        t('Depois de executar, abra uma entrega pelo histórico. Você pode baixá-la ou incluir uma resposta como fonte do próximo pedido.',
        'After running, open a deliverable from history. Download it or add a response as a source for your next request.',
        'Tras ejecutar, abre una entrega en el historial. Descárgala o añade una respuesta como fuente de la próxima solicitud.')}</p>
    </Dialog>}
  </>
}
