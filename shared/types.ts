export type Provider = 'openai' | 'gemini' | 'anthropic' | 'groq' | 'openrouter' | 'deepseek'
export type Effort = 'auto' | 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface Settings {
  provider: Provider
  model: string
  system: string
  effort: Effort
  web: boolean
  code: boolean
  image: boolean
  maxTokens?: number
  temperature?: number
  memory?: '1g' | '4g' | '16g' | '64g'
  toolLimit?: number
  compact?: boolean
  rolling?: boolean
  recallWeb?: boolean
  reuseCode?: boolean
}

export interface Attachment {
  name: string
  mime: 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf' | 'text/plain'
  data: string // Raw base64 for binary files, decoded UTF-8 for text/plain
}

export interface Message {
  role: 'user' | 'assistant'
  text: string
  files?: Attachment[]
}

export interface ChatRequest extends Settings {
  messages: Message[]
}

export type ChatEvent =
  | { type: 'model', id: string }
  | { type: 'text', delta: string }
  | { type: 'summary', delta: string }
  | { type: 'status', stage: 'reasoning' | 'web' | 'code' | 'image' | 'answer' }
  | { type: 'search', query: string }
  | { type: 'source', url: string, title: string, cited?: boolean }
  | { type: 'code', code: string, output?: string }
  | { type: 'image', file: Attachment }
  | { type: 'usage', input: number, output: number, reasoning?: number }
  | { type: 'warning', message: string }
  | { type: 'error', message: string }
  | { type: 'done' }

export type Adapter = (request: ChatRequest, key: string, signal: AbortSignal) => AsyncGenerator<ChatEvent>
