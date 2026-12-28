export type Provider = 'openai' | 'gemini' | 'anthropic' | 'groq' | 'openrouter' | 'deepseek'
export type Engine = Provider | 'studio'
export type ImageOptions = {
  ratio: 'auto' | '1:1' | '3:2' | '2:3' | '16:9' | '9:16'
  quality: 'auto' | 'low' | 'medium' | 'high'
  resolution?: '1K' | '2K' | '4K'
  complexity?: 'low' | 'medium' | 'high'
  seed?: number
  steps?: number
  strength?: number
  negative?: string
  width?: number
  height?: number
  compression?: number
  variants?: number
  format?: 'png' | 'jpeg' | 'webp'
  transparent?: boolean
  preserve?: boolean
}
export type Effort = 'auto' | 'none' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export interface Settings {
  provider: Engine
  promptCache?: import('./promptCache.ts').PromptCacheSettings
  picture?: ImageOptions
  model: string
  system: string
  effort: Effort
  pro?: boolean
  web: boolean
  code: boolean
  image: boolean
  maxTokens?: number
  temperature?: number
  topP?: number
  repetition?: number
  vcs?: {id:string,name:string,locked:boolean,retrieve?:boolean,automatic?:boolean}
  memory?: '1g' | '4g' | '16g' | '64g'
  toolLimit?: number
  compact?: boolean
  rolling?: boolean
  recallWeb?: boolean
  reuseCode?: boolean
}

export interface Attachment {
  mask?: string // PNG with transparent pixels where the user painted
  name: string
  mime: 'image/png' | 'image/jpeg' | 'image/webp' | 'application/pdf' | 'text/plain'
  data: string // Raw base64 for binary files, decoded UTF-8 for text/plain
}

export interface Message {
  role: 'user' | 'assistant'
  text: string
  files?: Attachment[]
}

export type Capability={name:string,description:string,parameters:Record<string,unknown>}
export interface ChatRequest extends Settings {
  lab?:boolean
  audioWav?:string
  capabilities?:Capability[]
  messages: Message[]
}

export type ChatEvent =
  | {type:'quota',requests?:number,tokens?:number}
  | {type:'invoke',name:string,args:string}
  | {type:'activity',label:string}
  | { type: 'model', id: string }
  | { type: 'text', delta: string }
  | { type: 'summary', delta: string }
  | { type: 'status', stage: 'reasoning' | 'web' | 'code' | 'image' | 'answer' }
  | { type: 'search', query: string }
  | { type: 'source', url: string, title: string, cited?: boolean }
  | { type: 'code', code: string, output?: string }
  | { type: 'image', file: Attachment, expense?:import('./media.ts').Expense }
  | { type: 'usage', input: number, output: number, reasoning?: number, cached?: number, costUsd?:number, byok?:boolean, webCalls?:number, media?:import('./media.ts').Meter }
  | { type: 'warning', message: string }
  | { type: 'error', message: string }
  | { type: 'done', partialUsage?: boolean }

export type Adapter = (request: ChatRequest, key: string, signal: AbortSignal) => AsyncGenerator<ChatEvent>
