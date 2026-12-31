import {exercises,validateSuiteRequests,type Sample} from './experiments.ts'
import {locale,t} from '../ui/i18n.ts'
import {logic} from '../platform/logic.ts'
import type {Round} from './session.ts'

export type TestCase=Pick<Sample,'text'|'expected'> & {title:string}
export type Retry=Round & {taskIndex?:number}

// A disabled button must not disclose which model was assigned to A or B.
// Further tasks in the suite still need both models, even after revelation.
export function retryTargets(retry:Retry,targets:string[],remaining:number,revealedThrough:number){
  if(remaining>0 || (retry.blind && retry.batch>revealedThrough))return targets
  return retry.order.slice(retry.offset)
}

export function quickSuite(level:number):TestCase[]{
  return logic().lab_quick_suite(level,locale(),Math.random)
}

export function readSuite(raw:string):TestCase[]{
  return logic().lab_read_suite(raw,exercises.Texto,t('Bateria inválida. Use uma lista JSON com text e, opcionalmente, title e expected.',
    'Invalid suite. Use a JSON array with text and optional title and expected.',
    'Batería no válida. Usa una lista JSON con text y, opcionalmente, title y expected.'))
}

// Check the entire queue before the first paid request. Imported cases never set
// a provider, system prompt, model, tool or attachment.
export function checkSuite(cases:TestCase[],models:string[],resume?:Retry){
  if(resume?.taskIndex===undefined)return validateSuiteRequests(cases,models)
  // Match runRound's saved sample and shuffled order for the unfinished task.
  validateSuiteRequests([resume.sample],resume.order.slice(resume.offset),resume.taskIndex)
  const next=resume.taskIndex+1
  if(next<cases.length)validateSuiteRequests(cases.slice(next),models,next)
}
