import { joinDraft } from './drafts.ts'

type Field = { name:string, options:string[] }
type Part = string | {index:number} | {draft:true}
export interface PromptForm {fields:Field[], parts:Part[], includesDraft:boolean}

// The '?' marker keeps ordinary {{variables}}, JSON and code literal.
// Compile once. A value from the draft or a form field is never parsed again.
export function parseFields(source:string):PromptForm {
  const fields:Field[] = []
  const indexes = new Map<string, number>()
  const parts:Part[] = []
  let cursor = 0, includesDraft = false
  for (const match of source.matchAll(/\{\{(rascunho|\?[^{}\r\n]{1,512})\}\}/gu)) {
    const raw = match[1]
    let part:Part
    if (raw === 'rascunho') {
      part = {draft:true}
      includesDraft = true
    } else {
      const [name,...choices] = raw.slice(1).split('|').map(value=>value.trim())
      if (!name || choices.includes('')) continue
      let index = indexes.get(name)
      if (index === undefined) {
        index = fields.length
        fields.push({name,options:[...new Set(choices)]})
        indexes.set(name,index)
      }
      part = {index}
    }
    parts.push(source.slice(cursor,match.index),part)
    cursor = match.index + match[0].length
  }
  parts.push(source.slice(cursor))
  return {fields,parts,includesDraft}
}

export function fillFields(form:PromptForm, draft:string, values:string[]) {
  const text = form.parts.map(part => typeof part==='string' ? part :
    'draft' in part ? draft : values[part.index] || '‹'+form.fields[part.index].name+'›').join('')
  return form.includesDraft ? text : joinDraft(draft,text)
}

export function templateLabel(text:string, draftLabel:string) {
  const form=parseFields(text)
  return fillFields(form,form.includesDraft?draftLabel:'',[])
}
