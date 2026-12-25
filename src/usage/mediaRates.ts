import type {Usage} from '../../shared/media.ts'

// USD per million tokens unless priced by time or character. Standard service.
// https://developers.openai.com/api/docs/pricing
export const perMinute:Record<string,number>={'gpt-transcribe':.0045,'gpt-live-transcribe':.017,'whisper-1':.006,
  'gpt-4o-mini-transcribe':.003,'gpt-4o-transcribe':.006,'gpt-4o-mini-tts':.015}
export function mediaCost(id:string,u:Usage) {
  const m=u.media
  if(!m)return
  const model=id.replace(/^@paint:openai:/,'').replace(/-(?:\d{4}-\d{2}-\d{2}|1106)$/,'')
  if(Object.values(m).some(n=>typeof n==='number' && (!Number.isFinite(n)||n<0||n>Number.MAX_SAFE_INTEGER)))return
  if(m.characters && /^tts-1(-hd)?$/.test(model))return m.characters*(model==='tts-1'?15:30)/1e6
  if(m.seconds!==undefined){
    if(/^gpt-live-1\.[12]$/.test(model)){
      const paused=Math.min(m.paused??0,m.seconds)
      return ((m.seconds-paused)*.05+paused*.02)/60
    }
    const rate=perMinute[model]
    return typeof rate==='number'?m.seconds*rate/60:undefined
  }
  const mini=model.includes('mini')
  const cached=u.cached??0
  const text=u.input-m.audio-m.image,textOut=u.output-m.outAudio-m.outImage
  const cachedText=Math.min(text,cached-m.cachedAudio-m.cachedImage)
  if(text<0||textOut<0||cachedText<0||m.cachedAudio>m.audio||m.cachedImage>m.image)return
  const bill=(ti:number,tc:number,to:number,ai:number,ac:number,ao:number,ii=0,ic=0,io=0)=>
    ((text-cachedText)*ti+cachedText*tc+textOut*to+(m.audio-m.cachedAudio)*ai+m.cachedAudio*ac+m.outAudio*ao+
      (m.image-m.cachedImage)*ii+m.cachedImage*ic+m.outImage*io)/1e6
  if(/^gpt-image-2(?:\.[56]-(sunburst|flare))?$/.test(model))return bill(5,1.25,0,0,0,0,8,2,30)
  if(model==='gpt-image-1')return bill(5,1.25,0,0,0,0,10,2.5,40)
  if(model.startsWith('gpt-realtime'))return mini?bill(.6,.06,2.4,10,.3,20,.8,.08):bill(4,.4,model.startsWith('gpt-realtime-2')?24:16,32,.4,64,5,.5)
  if(model.startsWith('gpt-audio'))return mini?bill(.6,.6,2.4,10,10,20):bill(2.5,2.5,10,32,32,64)
  if(model==='gpt-6.3-astra')return bill(8,.4,40,8,.4,0)
  if(model==='gpt-4o-mini-tts')return bill(.6,.6,0,0,0,12)
  if(/^gpt-4o(-mini)?-transcribe$/.test(model))return mini?bill(1.25,1.25,5,3,3,0):bill(2.5,2.5,10,6,6,0)
}
