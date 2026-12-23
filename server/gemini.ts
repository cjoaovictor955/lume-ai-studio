import { resolveModel } from '../shared/models.ts'
import type { Adapter, Attachment, ChatEvent } from '../shared/types.ts'
import { cacheRead, isRecord, PublicError, streamJSON } from './transport.ts'

// Unknown catalog models can reject thinkingConfig. Only opt in on chat models
// with default thinking documented at https://ai.google.dev/gemini-api/docs/thinking#thinking-levels
const thinkingModels = new Set([
  'gemini-4-carbon', 'gemini-4-neon', 'gemini-helium', 'gemini-4-hydrogen', 'gemini-3.8-flash', 'gemini-3.6-flash',
  'gemini-3.5-flash-lite', 'gemini-3.1-pro-preview', 'gemini-3.1-flash-lite',
  'gemini-3-flash-preview', 'gemini-3-pro-preview',
])

function partForFile({ name, mime, data }: Attachment) {
  return mime === 'text/plain'
    ? { text: `Arquivo ${name}\n${data}` }
    : { inlineData: { mimeType: mime, data } }
}

function count(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined
}

export const gemini: Adapter = async function* (request, key, signal) {
  const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/'
  const apiId = resolveModel(request.model)?.apiId ?? request.model
  const url = endpoint + encodeURIComponent(apiId) + ':streamGenerateContent?alt=sse'
  const body = {
    systemInstruction: request.system ? { parts: [{ text: request.system }] } : undefined,
    contents: request.messages.map(({ role, text, files },i) => ({
      role: role === 'assistant' ? 'model' : 'user',
      parts: [...(files ?? []).map(partForFile),
        ...(request.audioWav && i===request.messages.length-1?[{inlineData:{mimeType:'audio/wav',data:request.audioWav}}]:[]), ...(text ? [{ text }] : [])],
    })),
    tools: request.capabilities?.length ? [{functionDeclarations:request.capabilities.map(fn=>({
      name:fn.name,description:fn.description,parametersJsonSchema:fn.parameters
    }))}] : request.code ? [{ codeExecution: {} }] : undefined,
    generationConfig: {
      maxOutputTokens: request.maxTokens,
      thinkingConfig: thinkingModels.has(apiId) ? {
        includeThoughts: true,
        thinkingLevel: request.effort === 'auto' ? undefined : request.effort.toUpperCase(),
      } : undefined,
    },
  }

  let stage: 'reasoning' | 'answer' | 'code' | undefined
  let code = ''
  let finish: string | undefined
  let usage: ChatEvent | undefined
  let hasAnswer = false,hasCall=false
  for await (const chunk of streamJSON(url, { 'x-goog-api-key': key }, body, signal)) {
    if (!isRecord(chunk) || chunk.error) throw new PublicError('O Gemini interrompeu a resposta.')
    if (isRecord(chunk.promptFeedback) && chunk.promptFeedback.blockReason) {
      throw new PublicError('O Gemini bloqueou este pedido. Revise a mensagem e os anexos.')
    }
    const meta = chunk.usageMetadata
    if (isRecord(meta)) {
      const prompt = count(meta.promptTokenCount)
      const tokens = count(meta.candidatesTokenCount)
      const reasoning = count(meta.thoughtsTokenCount)
      if (prompt !== undefined && tokens !== undefined) {
        // Cached tokens are already included in promptTokenCount.
        const input = prompt + (count(meta.toolUsePromptTokenCount) ?? 0)
        usage = { type: 'usage', input, ...cacheRead(meta.cachedContentTokenCount,input), output: tokens + (reasoning ?? 0), reasoning }
      }
    }
    const candidate = Array.isArray(chunk.candidates) ? chunk.candidates[0] : undefined
    if (!isRecord(candidate)) continue
    if (typeof candidate.finishReason === 'string') finish = candidate.finishReason
    if (!isRecord(candidate.content) || !Array.isArray(candidate.content.parts)) continue
    for (const part of candidate.content.parts) {
      if (!isRecord(part)) continue
      if(isRecord(part.functionCall) && typeof part.functionCall.name==='string') {
        hasCall=true
        yield {type:'invoke',name:part.functionCall.name,args:JSON.stringify(part.functionCall.args??{})}
      }
      if (typeof part.text === 'string' && part.text) {
        const thinking = part.thought === true
        const next = thinking ? 'reasoning' : 'answer'
        if (stage !== next) yield { type: 'status', stage: next }
        stage = next
        if (!thinking && part.text.trim()) hasAnswer = true
        yield { type: thinking ? 'summary' : 'text', delta: part.text }
      }
      if (isRecord(part.executableCode) && typeof part.executableCode.code === 'string') {
        if (stage !== 'code') yield { type: 'status', stage: 'code' }
        stage = 'code'
        code += part.executableCode.code
      }
      if (isRecord(part.codeExecutionResult)) {
        const { outcome, output } = part.codeExecutionResult
        yield { type: 'code', code, output: typeof output === 'string' ? output : undefined }
        code = ''
        if (outcome !== 'OUTCOME_OK') {
          yield { type: 'warning', message: 'O Gemini não concluiu a execução do código.' }
        }
      }
    }
  }

  if (!finish) return // The proxy treats a stream without a terminal event as interrupted.
  if (code) yield { type: 'code', code }
  if (usage) yield usage
  if (finish === 'MAX_TOKENS' || finish === 'CONTINUATION') {
    const message = 'O Gemini atingiu o limite de saída. Aumente o limite ou reduza o raciocínio.'
    if (!hasAnswer) throw new PublicError(message)
    yield { type: 'warning', message }
  } else if (finish !== 'STOP' || (!hasAnswer && !hasCall)) {
    throw new PublicError('O Gemini não concluiu a resposta. Revise o pedido.')
  }
  yield { type: 'done' }
}
