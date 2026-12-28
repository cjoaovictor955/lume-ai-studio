import {TextArea} from '../ui/PanelGrip.tsx'
import { useEffect, useMemo, useRef, useState, type Ref } from 'react'
import { Play, Plus, Square } from 'lucide-react'
import type { Settings } from '../../shared/types.ts'
import { modelTitle, newAnswer, number, type Answer, type Keys } from '../chat/chat.ts'
import { profiles } from '../models/connections.ts'
import { usePromptFields } from '../chat/PromptFields.tsx'
import { templateLabel } from '../chat/fields.ts'
import { t } from '../ui/i18n.ts'
import { duration } from '../chat/timing.ts'
import { appendGuide, guideLabels, previewPlan, previewStats, testInstructions, type GuideFields, type PreviewResult } from './vcsPreview.ts'
import { differenceContext } from './vcsDifference.ts'
import './vcsTools.css'

export function Guide({system, apply, pending}: {system: string, apply: (text: string) => void, pending?: Ref<HTMLButtonElement>}) {
  const [fields, set] = useState<GuideFields>({})
  const labels = guideLabels()
  const hints = {
    role: t('Quem é o assistente?', 'Who is the assistant?', '¿Quién es el asistente?'),
    task: t('O que deve fazer?', 'What should it do?', '¿Qué debe hacer?'),
    context: t('Para quem e em que situação?', 'For whom and in what situation?', '¿Para quién y en qué situación?'),
    format: t('Como deve responder?', 'How should it respond?', '¿Cómo debe responder?'),
  }
  const next = appendGuide(system, fields)
  return <details className="vcs-guide">
    <summary>{t('Guia de instruções', 'Instruction guide', 'Guía de instrucciones')}</summary>
    <small>{t('Preencha os campos que quiser e revise o texto antes de inserir.',
      'Fill in any fields and review the text before inserting it.',
      'Rellena los campos que quieras y revisa el texto antes de insertarlo.')}</small>
    <div className="duo">
      {(Object.keys(labels) as (keyof GuideFields)[]).map(key =>
        <label className="field" key={key}>{labels[key]}
          <TextArea slot="VcsTools1" rows={2} value={fields[key] ?? ''} placeholder={hints[key]}
            onChange={e => set({...fields, [key]: e.target.value})}/>
        </label>)}
    </div>
    {next !== system && <>
      <small>{t('Prévia do guia · Clique em “Adicionar às instruções” antes de salvar.',
        'Guide preview · Click “Append to instructions” before saving.',
        'Vista previa · Pulsa «Añadir a las instrucciones» antes de guardar.')}</small>
      <pre className="vcs-readout" tabIndex={0}>{next}</pre>
      <button type="button" ref={pending} className="vcs-insert" onClick={() => {apply(next); set({})}}>
        <Plus size={16} aria-hidden/>{t('Adicionar às instruções', 'Append to instructions', 'Añadir a las instrucciones')}
      </button>
    </>}
  </details>
}

type Run = PreviewResult & {
  title: string, prompt: string, system: string, expected: string, stats: ReturnType<typeof previewStats>
}

function Reasoning({answer}: {answer: Answer}) {
  if (!answer.summary) return null
  return <details>
    <summary>{t('Resumo do raciocínio', 'Reasoning summary', 'Resumen del razonamiento')}
      {answer.reasoningMs > 0 && !answer.stage && ' · ≈ ' + duration(answer.reasoningMs)}</summary>
    <div className="vcs-readout" tabIndex={0}>{answer.summary}</div>
  </details>
}

export function Difference({text, baseline, previous=false, captions}: {text:string, baseline:string, previous?:boolean, captions?:[string,string]}) {
  const diff=useMemo(()=>differenceContext(text,baseline),[text,baseline])
  if(!diff && captions)return <small>{t('Instruções idênticas','Identical instructions','Instrucciones idénticas')}</small>
  if(!diff)return <small>{previous
    ? t('Respostas idênticas','Identical responses','Respuestas idénticas')
    : t('Igual ao gabarito', 'Matches the answer key', 'Coincide con la respuesta esperada')}</small>
  const labels=captions??[previous ? t('Anterior','Previous','Anterior') : t('Gabarito','Answer key','Respuesta esperada'),
    t('Resposta','Response','Respuesta')]
  return <div className="vcs-difference">
    <small>{t('Primeira diferença', 'First difference', 'Primera diferencia')} · {t('linha ', 'line ', 'línea ')}{diff.line}
      {t(', coluna ', ', column ', ', columna ')}{diff.column}</small>
    {[diff.expected,diff.actual].map(({prefix,char,suffix},i)=><div key={i}>
      <small>{labels[i]}</small>
      <code>{prefix}<mark>{char==='\n'?'↵':char==='\t'?'⇥':char===' '?'␣':char||t('fim','end','fin')}</mark>{suffix}</code>
    </div>)}
  </div>
}

function Result({run}: {run: Run}) {
  const { text, warning, expected, stats } = run
  const { tokens } = stats
  return <div className="vcs-output">
    <small>{run.title}{run.servedModel && run.servedModel !== run.model && ' → ' + run.servedModel} · {duration(run.elapsed)}</small>
    <small className="vcs-usage">
      <span>{t('Entrada', 'Input', 'Entrada')} {tokens.input}</span>
      {tokens.cached !== '—' && <span>{t('Cache', 'Cache', 'Caché')} {tokens.cached}</span>}
      <span>{t('Saída', 'Output', 'Salida')} {tokens.output}</span>
      {tokens.reasoning !== '—' && <span>{t('Raciocínio', 'Reasoning', 'Razonamiento')} {tokens.reasoning}</span>}
      <b>USD {stats.cost}</b>
    </small>
    {stats.partial && <small>{t('* Dados parciais', '* Partial data', '* Datos parciales')}</small>}
    {stats.unknownCache && <small>{t('Cache não informado. Estimativa sem desconto.', 'Cache unknown. Estimated without discount.', 'Caché sin informar. Estimación sin descuento.')}</small>}
    {stats.ratesUnavailable && <small>{t('Tarifas locais indisponíveis.', 'Local rates unavailable.', 'Tarifas locales no disponibles.')}</small>}
    <Reasoning answer={run}/>
    <div className="vcs-readout" tabIndex={0}>{text}</div>
    {warning && <small role="alert">{warning}</small>}
    {expected && <Difference text={text} baseline={expected}/>}
    {expected && <details>
      <summary>{t('Gabarito deste teste', 'Answer key for this run', 'Respuesta esperada en esta prueba')}</summary>
      <pre className="vcs-readout" tabIndex={0}>{expected}</pre>
    </details>}
    <details>
      <summary>{t('Texto enviado', 'Sent text', 'Texto enviado')}</summary>
      {run.system && <pre className="vcs-readout" tabIndex={0}>{run.system}</pre>}
      <pre className="vcs-readout" tabIndex={0}>{run.prompt}</pre>
    </details>
  </div>
}

export function Preview({settings, access, starters, suffix, active = true}: {
  settings: Settings, access: Keys, starters: string[], suffix: string, active?: boolean
}) {
  const [prompt, write] = useState('')
  const fill = usePromptFields(prompt,write)
  const [expected, expect] = useState('')
  const [results, setResults] = useState<Run[]>([])
  const [live, stream] = useState<Answer>()
  const [error, fail] = useState('')
  const controller = useRef<AbortController | null>(null)
  const running = live !== undefined
  const {request, input, error: blocked} = useMemo(() => previewPlan(settings, access, prompt), [settings, access, prompt])
  const profile = settings.provider === 'studio' && profiles().find(p => p.id === settings.model)
  const title = profile ? [profile.name, profile.model, profile.base].join(' · ') : modelTitle(settings.model)+(settings.pro?' Pro':'')
  const choices = [...new Set(starters.filter(s => typeof s === 'string' && s.trim()))]

  useEffect(() => {
    if (!active) stream(undefined)
    return () => {
      controller.current?.abort()
      controller.current = null
    }
  }, [active])

  async function run() {
    if (!active || controller.current || !request) return
    const control = new AbortController()
    controller.current = control
    stream(newAnswer(request.model))
    fail('')
    let frame = 0
    let latest: Answer
    try {
      const response = await testInstructions(settings, access, prompt, control.signal, {update(answer) {
        latest = answer
        if (!frame) frame = requestAnimationFrame(() => {
          frame = 0
          if (!control.signal.aborted) stream(latest)
        })
      }})
      control.signal.throwIfAborted()
      const result = {...response, title, prompt, system: settings.system, expected, stats: previewStats(response, suffix)}
      setResults(old => [result, ...old.slice(0, 1)])
    } catch (e) {
      if (controller.current === control) fail(control.signal.aborted
        ? t('Teste cancelado.', 'Test cancelled.', 'Prueba cancelada.')
        : e instanceof Error ? e.message : t('Falha no teste.', 'Test failed.', 'La prueba falló.'))
    } finally {
      cancelAnimationFrame(frame)
      if (controller.current === control) {
        controller.current = null
        stream(undefined)
      }
    }
  }
  return <div className="vcs-preview">
    {fill.dialog}
    <div className="vcs-destination"><strong>{title}</strong>
      <small>{t('O teste envia apenas as instruções e a pergunta. Não usa o histórico, documentos ou ferramentas. Pode haver cobrança.',
        'Only instructions and the question are sent. No history, documents or tools. Charges may apply.',
        'Solo se envían las instrucciones y la pregunta. Sin historial, documentos ni herramientas. Puede tener coste.')}</small>
    </div>
    <details>
      <summary>{t('Conferir instruções', 'Review instructions', 'Revisar instrucciones')}</summary>
      {settings.system ? <pre className="vcs-readout" tabIndex={0}>{settings.system}</pre>
        : <small>{t('Sem instruções do sistema.', 'No system instructions.', 'Sin instrucciones del sistema.')}</small>}
    </details>
    {choices.length > 0 && <div className="vcs-choices">
      {choices.map(value => <button type="button" key={value} disabled={running}
        onClick={() => fill.prepare(value)}>{templateLabel(value,t('rascunho','draft','borrador'))}</button>)}
    </div>}
    <label className="field">{t('Pergunta de teste', 'Test question', 'Pregunta de prueba')}
      <TextArea slot="VcsTools2" rows={3} value={prompt} readOnly={running} onChange={e => write(e.target.value)}/>
    </label>
    <details>
      <summary>{expected ? t('Gabarito ativo', 'Answer key enabled', 'Respuesta esperada activa')
        : t('Gabarito opcional', 'Optional answer key', 'Respuesta esperada opcional')}</summary>
      <label className="field">{t('A comparação local distingue espaços e maiúsculas. O modelo não recebe o gabarito.',
        'Local comparison checks spaces and case. The answer key stays private.',
        'La comparación local distingue espacios y mayúsculas. El modelo no recibe la respuesta esperada.')}
        <TextArea slot="VcsTools3" rows={2} value={expected} readOnly={running} onChange={e => expect(e.target.value)}/>
      </label>
    </details>
    <div className="row vcs-control">
      <small>≈ {number(input)} {t('tokens de entrada', 'input tokens', 'tokens de entrada')}</small>
      {running
        ? <button type="button" className="plain" onClick={() => controller.current?.abort()}>
            <Square size={14} aria-hidden/>{t('Cancelar teste', 'Cancel test', 'Cancelar prueba')}</button>
        : <button type="button" className="vcs-insert" disabled={!request} onClick={() => void run()}>
            <Play size={15} aria-hidden/>{t('Testar instruções', 'Test instructions', 'Probar instrucciones')}</button>}
    </div>
    {blocked && <small>{blocked}</small>}
    {error && <small role="alert">{error}</small>}
    {live && <div className="vcs-output">
      <small className="vcs-stage" data-stage={live.stage} role="status">
        {live.stage === 'reasoning' ? t('Raciocinando', 'Reasoning', 'Razonando')
          : live.stage === 'answer' ? t('Respondendo', 'Responding', 'Respondiendo')
          : t('Testando…', 'Testing…', 'Probando…')}
      </small>
      <Reasoning answer={live}/>
      {live.text && <div className="vcs-readout" tabIndex={0}>{live.text}</div>}
    </div>}
    {!!results.length && <>
      <div className="row vcs-control">
        <strong role="status">{t('Última resposta', 'Last response', 'Última respuesta')}</strong>
        <button type="button" disabled={running} onClick={() => setResults([])}>
          {t('Limpar resultados', 'Clear results', 'Borrar resultados')}</button>
      </div>
      <Result key={results[0].finishedAt} run={results[0]}/>
      {results[1] && <details key={results[1].finishedAt}>
        <summary>{t('Comparar com a anterior', 'Compare with previous', 'Comparar con la anterior')}</summary>
        <Difference text={results[0].text} baseline={results[1].text} previous/>
        <Result run={results[1]}/>
      </details>}
    </>}
  </div>
}
