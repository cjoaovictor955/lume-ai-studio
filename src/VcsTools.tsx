import { useEffect, useRef, useState } from 'react'
import { Play, Plus, Square } from 'lucide-react'
import type { Settings } from '../shared/types.ts'
import { modelTitle, number, type Keys } from './chat.ts'
import { profiles } from './connections.ts'
import { useTemplate } from './drafts.ts'
import { t } from './i18n.ts'
import { duration } from './timing.ts'
import { appendGuide, guideLabels, previewPlan, testInstructions, type GuideFields, type PreviewResult } from './vcsPreview.ts'
import './vcsTools.css'

export function Guide({system, apply}: {system: string, apply: (text: string) => void}) {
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
          <textarea rows={2} value={fields[key] ?? ''} placeholder={hints[key]}
            onChange={e => set({...fields, [key]: e.target.value})}/>
        </label>)}
    </div>
    {next !== system && <>
      <small>{t('Instruções após inserir', 'Instructions after insertion', 'Instrucciones tras insertar')}</small>
      <pre className="vcs-readout" tabIndex={0}>{next}</pre>
      <button type="button" className="vcs-insert" onClick={() => {apply(next); set({})}}>
        <Plus size={16} aria-hidden/>{t('Adicionar às instruções', 'Append to instructions', 'Añadir a las instrucciones')}
      </button>
    </>}
  </details>
}

type Run = PreviewResult & { title: string, prompt: string, system: string, expected: string }

function Result({run}: {run: Run}) {
  const { usage, text, warning, expected } = run
  return <div className="vcs-output">
    <small>{run.title}{run.servedModel && ' → ' + run.servedModel} · {duration(run.elapsed)}
      {usage && ' · ' + number(usage.input) + t(' de entrada · ', ' input · ', ' de entrada · ') +
        number(usage.output) + t(' de saída', ' output', ' de salida')}</small>
    <div className="vcs-readout" tabIndex={0}>{text}</div>
    {warning && <small role="alert">{warning}</small>}
    {expected.trim() && <strong>{text === expected
      ? t('Igual ao gabarito', 'Matches the answer key', 'Coincide con la respuesta esperada')
      : t('Diferente do gabarito', 'Differs from the answer key', 'Difiere de la respuesta esperada')}</strong>}
    <details>
      <summary>{t('Texto enviado', 'Sent text', 'Texto enviado')}</summary>
      {run.system && <pre className="vcs-readout" tabIndex={0}>{run.system}</pre>}
      <pre className="vcs-readout" tabIndex={0}>{run.prompt}</pre>
    </details>
  </div>
}

export function Preview({settings, access, starters, active = true}: {
  settings: Settings, access: Keys, starters: string[], active?: boolean
}) {
  const [prompt, write] = useState('')
  const [expected, expect] = useState('')
  const [results, setResults] = useState<Run[]>([])
  const [live, stream] = useState<string>()
  const [error, fail] = useState('')
  const controller = useRef<AbortController | null>(null)
  const running = live !== undefined
  const {request, input, error: blocked} = previewPlan(settings, access, prompt)
  const profile = settings.provider === 'studio' && profiles().find(p => p.id === settings.model)
  const title = profile ? [profile.name, profile.model, profile.base].join(' · ') : modelTitle(settings.model)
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
    stream('')
    fail('')
    let frame = 0
    let latest = ''
    try {
      const response = await testInstructions(settings, access, prompt, control.signal, text => {
        latest = text
        if (!frame) frame = requestAnimationFrame(() => {
          frame = 0
          if (!control.signal.aborted) stream(latest)
        })
      })
      control.signal.throwIfAborted()
      const result = {...response, title, prompt, system: settings.system, expected}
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
        onClick={() => write(current => useTemplate(value, current))}>{value}</button>)}
    </div>}
    <label className="field">{t('Pergunta de teste', 'Test question', 'Pregunta de prueba')}
      <textarea rows={3} value={prompt} readOnly={running} onChange={e => write(e.target.value)}/>
    </label>
    <details>
      <summary>{t('Gabarito opcional', 'Optional answer key', 'Respuesta esperada opcional')}</summary>
      <label className="field">{t('Comparação exata no dispositivo. O modelo não recebe este texto.',
        'Exact comparison on this device. This text stays private.',
        'Comparación exacta en este dispositivo. El modelo no recibe este texto.')}
        <textarea rows={2} value={expected} readOnly={running} onChange={e => expect(e.target.value)}/>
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
    {running && <div className="vcs-output">
      <small role="status">{t('Testando…', 'Testing…', 'Probando…')}</small>
      {live && <div className="vcs-readout" tabIndex={0}>{live}</div>}
    </div>}
    {!!results.length && <>
      <div className="row vcs-control">
        <strong role="status">{t('Última resposta', 'Last response', 'Última respuesta')}</strong>
        <button type="button" disabled={running} onClick={() => setResults([])}>
          {t('Limpar resultados', 'Clear results', 'Borrar resultados')}</button>
      </div>
      <Result run={results[0]}/>
      {results[1] && <details>
        <summary>{t('Comparar com a anterior', 'Compare with previous', 'Comparar con la anterior')}</summary>
        <Result run={results[1]}/>
      </details>}
    </>}
  </div>
}
