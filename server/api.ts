import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import type { IncomingMessage, RequestListener, ServerResponse } from 'node:http'
import type { Adapter, ChatRequest, Message, Provider } from '../shared/types.ts'
import {queryBalance,supported} from './providers/balance.ts'
import { catalog } from '../shared/catalog.ts'
import { acceptsCachedContent, validPromptCache } from '../shared/promptCache.ts'
import { resolveModel, acceptsWav, sampling, supportsPro, providers, type Model } from '../shared/models.ts'
import { isRecord, PublicError } from './transport.ts'
import {runSpecial,validSpecial} from './providers/special.ts'
import {runAudio,validAudio} from './providers/audio.ts'
import { images, validPicture } from './providers/images.ts'
import { openai } from './providers/openai.ts'
import { gemini } from './providers/gemini.ts'
import { deepseek, openrouter } from './providers/compatible.ts'
import { groq } from './providers/groq.ts'
import { anthropic } from './providers/anthropic.ts'

const ttl = 4 * 60 * 60 * 1000
type Session = { catalog: Map<string,Model>, keys: Partial<Record<Provider, string>>, expires: number, busy: number }
class TooLarge extends Error {}

function isProvider(name: unknown): name is Provider {
  return typeof name === 'string' && Object.hasOwn(providers, name)
}
function message(value: unknown, i: number): value is Message {
  if (!isRecord(value) || value.role !== (i % 2 ? 'assistant' : 'user') || typeof value.text !== 'string') return false
  if (value.files === undefined) return !!value.text.trim()
  if (!Array.isArray(value.files) || (!value.text.trim() && !value.files.length)) return false
  return value.files.every(file => {
    if (!isRecord(file) || typeof file.name !== 'string' || !file.name || file.name.length > 512 ||
      typeof file.data !== 'string' || !file.data) return false
    if (value.role === 'assistant' && (file.mime === 'text/plain' || file.mime === 'application/pdf')) return false
    if (file.mask!==undefined && (file.mime!=='image/png' || typeof file.mask!=='string' || file.mask.length%4!==0 || !/^iVBORw0KGgo[a-zA-Z0-9+/]+={0,2}$/.test(file.mask))) return false
    if (file.mime === 'text/plain') return true
    return typeof file.mime === 'string' && ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'].includes(file.mime)
      && file.data.length % 4 === 0 && /^[a-zA-Z0-9+/]+={0,2}$/.test(file.data)
  })
}
function validChat(input: unknown, list: Map<string,Model>): input is ChatRequest {
  if (!isRecord(input)) return false
  const model = typeof input.model === 'string' && list.get(input.model) || resolveModel(input.model)
  if (model?.provider !== input.provider || model?.unavailable) return false
  const effort = model?.efforts.find(level => level === input.effort)
  if (!model || typeof input.system !== 'string' || !effort) return false
  if (input.promptCache !== undefined && (!validPromptCache(model, input.promptCache) ||
    (model.provider === 'gemini' && !acceptsCachedContent({system:input.system, code:input.code,
      vcs:input.vcs, capabilities:input.capabilities, lab:input.lab})))) return false
  if (input.pro!==undefined && (typeof input.pro!=='boolean' || (input.pro && !supportsPro(model)))) return false
  for (const flag of ['code', 'web', 'image'] as const) {
    if (typeof input[flag] !== 'boolean' || (input[flag] && !model[flag])) return false
  }
  if (input.provider==='studio' || (input.picture!==undefined && (!model.picture || !validPicture(input.picture)))) return false
  if(input.lab!==undefined && typeof input.lab!=='boolean')return false
  if(input.audioWav!==undefined && (!input.lab || !acceptsWav(model) || typeof input.audioWav!=='string' ||
     !/^UklGR[a-zA-Z0-9+/]+={0,2}$/.test(input.audioWav)))return false
  const caps=input.capabilities
  if(caps!==undefined && (!Array.isArray(caps)||caps.length>64||caps.some(c=>!isRecord(c)||
    typeof c.name!=='string'||!/^lume_[a-z]+_\d+$/.test(c.name)||typeof c.description!=='string'||
    !isRecord(c.parameters)||c.parameters.type!=='object')))return false
  const { maxTokens, temperature, messages,topP,repetition } = input
  const limits=sampling(model,effort)
  if(topP!==undefined && (!limits.topP || typeof topP!=='number' || !(topP>0 && topP<=1))) return false
  if(repetition!==undefined && (!limits.repetition || typeof repetition!=='number' || !(repetition>0 && repetition<=2))) return false
  if (input.memory !== undefined && (model.provider !== 'openai' ||
    !['1g','4g','16g','64g'].some(v => input.memory === v))) return false
  if (input.toolLimit !== undefined && (model.provider !== 'openai' || typeof input.toolLimit !== 'number' ||
    !Number.isInteger(input.toolLimit) || input.toolLimit < 1 || input.toolLimit > 100)) return false
  if (maxTokens !== undefined && (typeof maxTokens !== 'number' || !Number.isInteger(maxTokens) ||
    maxTokens < 16 || maxTokens > model.maxOutput)) return false
  if (temperature !== undefined && (!limits.adjustable ||
    typeof temperature !== 'number' || !(temperature >= 0 && temperature <= 2))) return false
  return Array.isArray(messages) && messages.length % 2 === 1 && messages.every(message)
}

async function jsonBody(req: IncomingMessage, limit: number) {
  const chunks: Buffer[] = []
  let size = 0
  if (Number(req.headers['content-length']) > limit) throw new TooLarge()
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length
    if (size > limit) throw new TooLarge()
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString()) as unknown
}

function send(res: ServerResponse, status: number, value: string | object) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(typeof value === 'string' ? { message: value } : value))
}

export function createApi(
  adapters: Record<Provider, Adapter> = { openai, gemini, anthropic, groq, openrouter, deepseek },
  timeoutMs = 10 * 60_000,
): RequestListener {
  const sessions = new Map<string, Session>()
  const prune = () => {
    for (const [id, s] of sessions) if (s.expires <= Date.now()) sessions.delete(id)
  }
  setInterval(prune, 60_000).unref()
  let active = 0
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    const { host, origin, cookie } = req.headers
    const method = req.method
    if (![ '127.0.0.1:' + req.socket.localPort, 'localhost:' + req.socket.localPort ].includes(host ?? '') ||
      (origin !== undefined || method !== 'GET') && origin !== 'http://' + host || req.headers['x-lume'] !== '1') {
      return send(res, 403, 'Origem inválida. Abra o Lume pelo endereço local.')
    }
    if (!['/api/keys', '/api/chat', '/api/models', '/api/balance', '/api/special', '/api/audio'].includes(req.url ?? '')) return send(res, 404, 'Rota inválida.')
    if (method !== 'GET' && req.headers['content-type']?.split(';')[0] !== 'application/json') {
      return send(res, 415, 'Envie JSON.')
    }
    prune()
    const sid = cookie?.match(/(?:^|;\s*)lume=([a-f0-9]{64})(?:$|;)/)?.[1] ?? ''
    let session = sessions.get(sid)
    if (session) session.expires = Date.now() + ttl
    try {
      if (req.url === '/api/keys') {
        if (method === 'PUT' || method === 'DELETE') {
          const payload = await jsonBody(req, 8192)
          if (!isRecord(payload) || !isProvider(payload.provider)) return send(res, 400, 'Provedor inválido.')
          if (method === 'PUT') {
            if (typeof payload.key !== 'string' || !/^[!-~]{12,4096}$/.test(payload.key)) {
              return send(res, 400, 'Confira a chave. Cole o valor completo, sem espaços.')
            }
            if (!session) {
              if (sessions.size >= 64) return send(res, 429, 'Muitas sessões locais abertas.')
              const id = randomBytes(32).toString('hex')
              session = { catalog: new Map(), keys: {}, expires: Date.now() + ttl, busy: 0 }
              sessions.set(id, session)
              res.setHeader('Set-Cookie', 'lume=' + id + '; Path=/api; HttpOnly; SameSite=Strict')
            }
            session.catalog.clear()
            session.keys[payload.provider] = payload.key
          } else if (session) {
            session.catalog.clear()
            delete session.keys[payload.provider]
            if (!Object.keys(session.keys).length) {
              sessions.delete(sid)
              res.setHeader('Set-Cookie', 'lume=; Path=/api; Max-Age=0; HttpOnly; SameSite=Strict')
            }
          }
        } else if (method !== 'GET') return send(res, 405, 'Método inválido.')
        return send(res, 200, Object.fromEntries(Object.keys(providers).map(p => [p, isProvider(p) && !!session?.keys[p]])))
      }
      if (method !== 'POST') return send(res, 405, 'Método inválido.')
      if (!session) return send(res, 401, 'Adicione sua chave de API para enviar.')
      if (session.busy >= 2 || active >= 6) return send(res, 429, 'Aguarde uma das respostas terminar.')
      active++
      session.busy++
      try {
        if (req.url === '/api/models' || req.url === '/api/balance') {
          const data = await jsonBody(req, 1024)
          if (!isRecord(data) || !isProvider(data.provider)) return send(res,400,'Provedor inválido.')
          const key = session.keys[data.provider]
          if (!key) return send(res,401,'Configure a chave.')
          try {
            if(req.url==='/api/balance'){
              if(!supported(data.provider))return send(res,400,'Provedor inválido.')
              const result=await queryBalance(data.provider,key,AbortSignal.timeout(10000))
              if(session.keys[data.provider]!==key)return send(res,409,'Chave alterada.')
              return send(res,200,result)
            }
            const list = await catalog(data.provider,key,AbortSignal.timeout(20000))
            if (session.keys[data.provider] !== key) return send(res,409,'Chave alterada.')
            for (const m of list) session.catalog.set(m.id,m)
            return send(res,200,list)
          } catch { return send(res,502,'Falha ao consultar o catálogo.') }
        }
        if(req.url==='/api/special'){
          const key=session.keys.openai
          if(!key)return send(res,401,'Configure a chave da OpenAI.')
          const data=await jsonBody(req,15*1024*1024)
          if(!validSpecial(data))return send(res,400,'Entrada inválida.')
          const abort=new AbortController()
          res.once('close',()=>abort.abort())
          try{
            const result=await runSpecial(data,key,AbortSignal.any([abort.signal,AbortSignal.timeout(timeoutMs)]))
            if(session.keys.openai!==key)return send(res,409,'Chave alterada.')
            return send(res,200,result)
          }catch(error){
            if(!res.destroyed)send(res,502,error instanceof PublicError?error.message:'Falha ao processar o pedido.')
            return
          }
        }
        if(req.url==='/api/audio'){
          const key=session.keys.openai
          if(!key)return send(res,401,'Configure a chave da OpenAI.')
          const data=await jsonBody(req,34*1024*1024)
          if(!validAudio(data))return send(res,400,'Pedido de áudio inválido.')
          const abort=new AbortController()
          res.once('close',()=>abort.abort())
          try{
            const result=await runAudio(data,key,AbortSignal.any([abort.signal,AbortSignal.timeout(timeoutMs)]))
            if(session.keys.openai!==key)return send(res,409,'Chave alterada.')
            return send(res,200,result)
          }catch(error){
            if(!res.destroyed)send(res,502,error instanceof PublicError?error.message:'Não foi possível processar o áudio.')
            return
          }
        }
        const input = await jsonBody(req, 32 * 1024 * 1024)
        if (!validChat(input, session.catalog) || input.provider==='studio') return send(res, 400, 'Confira a conversa, os anexos e as opções do modelo.')
        const key = session.keys[input.provider]
        if (!key) return send(res, 401, 'Adicione a chave do provedor escolhido.')
        const controller = new AbortController()
        res.once('close', () => controller.abort())
        const deadline = AbortSignal.timeout(timeoutMs)
        const signal = AbortSignal.any([controller.signal, deadline])
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'X-Accel-Buffering': 'no' })
        res.flushHeaders()
        try {
          const adapter=resolveModel(input.model)?.picture ? images : adapters[input.provider]
          for await (const event of adapter(input, key, signal)) {
            signal.throwIfAborted()
            const line = JSON.stringify(event) + '\n'
            if (event.type === 'done') { res.end(line); return }
            if (!res.write(line)) await once(res, 'drain', { signal })
          }
          throw new PublicError('A transmissão foi interrompida antes da conclusão.')
        } catch (error) {
          if (res.destroyed || res.writableEnded) return
          const message = deadline.aborted ? 'O provedor excedeu o tempo de resposta.' :
            error instanceof PublicError ? error.message : 'Falha de comunicação com o provedor. Confira a conexão e tente novamente.'
          res.end(JSON.stringify({ type: 'error', message }) + '\n')
        }
      } finally {
        active--
        session.busy--
      }
    } catch (error) {
      if (res.destroyed || res.headersSent) return
      if (error instanceof TooLarge) send(res, 413, 'Pedido muito grande. Reduza os anexos ou abra uma nova conversa.')
      else if (error instanceof SyntaxError) send(res, 400, 'JSON inválido.')
      else send(res, 500, 'Erro no servidor local.')
    }
  }
}
