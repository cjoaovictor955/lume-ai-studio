import { memo, useEffect, useRef } from 'react'
import {logic} from '../platform/logic.ts'
import './wave.css'

// The coordinates are independent of theme and viewport size. Cache both
// resolutions as reusable drawing commands and release the Wasm copy.
const paths=new Map<boolean,Path2D[]>()
function strands(detailed:boolean){
  const cached=paths.get(detailed)
  if(cached)return cached
  const points=logic().wave_mesh(detailed)
  const stride=points.length/96
  const result=Array.from({length:96},(_,line)=>{
    const path=new Path2D(),end=(line+1)*stride
    path.moveTo(points[line*stride],points[line*stride+1])
    for(let i=line*stride+2;i<end;i+=2)path.lineTo(points[i],points[i+1])
    path.closePath()
    return path
  })
  paths.set(detailed,result)
  return result
}

// Match object-fit:contain. Group small mobile viewport changes into buckets
// to avoid rebuilding both layers on every pixel of a keyboard resize.
export function waveSize(width: number, height: number, density: number) {
  const widthPx = Math.min(width, height * 16 / 5) * Math.min(2, Math.max(1, density))
  if (!Number.isFinite(widthPx) || widthPx <= 0) return
  const steps = Math.min(32, Math.ceil(widthPx / 32))
  return {width:steps*32,height:steps*10}
}

// Two groups of filaments move independently in CSS. No drawing loop.
function draw(canvas: HTMLCanvasElement, light: boolean, front: boolean, width:number, height:number) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  canvas.width = width
  canvas.height = height
  ctx.scale(width/576, height/180)
  ctx.globalCompositeOperation = light ? 'source-over' : 'lighter'
  const color = ctx.createLinearGradient(75, 0, 501, 0)
  const palette = light ? ['#138bbd', '#1765ed', '#5147fd', '#8536d7', '#b130a7']
    : ['#16cfec', '#3873ff', '#7262ff', '#ae49ff', '#ff78cf']
  palette.forEach((c,i) => color.addColorStop(i/4, c))
  ctx.strokeStyle = color
  ctx.fillStyle = color
  const tau = Math.PI*2
  const mesh = strands(width>=768)
  const first = front ? 48 : 0
  for (let line=first; line<first+48; line++) {
    const f = line/96
    const twist = f*tau
    ctx.globalAlpha = (light ? .08 : .15) + .32*Math.pow(Math.abs(Math.cos(twist)), 8)
    ctx.lineWidth = line%8===0 ? 1.1 : .59
    ctx.stroke(mesh[line])
  }
  // A few bright highlights use the same palette and stay out of the two loops.
  const highlights = front ? [[85,63,4],[466,34,6],[384,148,3],[165,20,2]] : []
  for (const [x,y,r] of highlights) {
    ctx.globalAlpha = .85
    ctx.beginPath()
    ctx.moveTo(x,y-r)
    ctx.quadraticCurveTo(x,y,x+r,y)
    ctx.quadraticCurveTo(x,y,x,y+r)
    ctx.quadraticCurveTo(x,y,x-r,y)
    ctx.quadraticCurveTo(x,y,x,y-r)
    ctx.fill()
  }
  for (let i=front?1:2; i<=145; i+=2) {
    const x = (Math.sin(i*781.4)*.5+.5)*560+8
    const y = 90 + 78*Math.sin(1.24*i)*Math.cos(73*i)
    ctx.globalAlpha = .14+(i%6)*.08
    ctx.beginPath()
    ctx.arc(x,y,i%7===0?1:.55,0,tau)
    ctx.fill()
  }
}

export const Wave = memo(function Wave({ light }: { light: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const box = ref.current!
    const layers = box.querySelectorAll('canvas')
    let painted = 0
    function paint() {
      const size = waveSize(box.clientWidth, box.clientHeight, window.devicePixelRatio || 1)
      if (!size || size.width === painted) return
      layers.forEach((layer, i) => draw(layer, light, i===1, size.width, size.height))
      painted = size.width
    }
    function restore() {
      painted = 0
      paint()
    }
    const observer = new ResizeObserver(paint)
    observer.observe(box)
    layers.forEach(layer => layer.addEventListener('contextrestored',restore))
    return () => {
      observer.disconnect()
      layers.forEach(layer => layer.removeEventListener('contextrestored',restore))
    }
  }, [light])
  return <div aria-hidden="true" className="wave" ref={ref}><canvas/><canvas/>
    <svg viewBox="0 0 576 180" preserveAspectRatio="xMidYMid meet">
      <path pathLength="100" d="M288 90C197 -6 105 16 113 77S203 175 288 90S464 -6 463 84S375 175 288 90Z"/>
      <path pathLength="100" d="M288 90C194 -4 131 36 125 91S199 161 288 90S451 13 455 91S371 166 288 90Z"/>
    </svg></div>
})
