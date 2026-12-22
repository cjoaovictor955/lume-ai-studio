import type { Adapter } from '../shared/types.ts'
import { chatCompletions } from './compatible.ts'

export const groq: Adapter = chatCompletions('groq', ({ maxTokens, effort }, model) => ({
  max_completion_tokens: maxTokens,
  include_reasoning: model.startsWith('openai/gpt-oss-') ? false : undefined,
  reasoning_effort: effort === 'auto' ? undefined : effort,
}))
