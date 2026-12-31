import type {Usage} from '../../shared/media.ts'
import {logic} from '../platform/logic.ts'

// USD per million tokens unless priced by time or character. Standard service.
// https://developers.openai.com/api/docs/pricing
export const perMinute:Record<string,number>={'gpt-transcribe':.0045,'gpt-live-transcribe':.017,'whisper-1':.006,
  'gpt-4o-mini-transcribe':.003,'gpt-4o-transcribe':.006,'gpt-4o-mini-tts':.015}
export function mediaCost(id:string,u:Usage):number|undefined {
  return logic().pricing_media_cost(id,u,perMinute)
}
