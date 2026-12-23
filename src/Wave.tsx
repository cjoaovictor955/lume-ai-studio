import { memo, useEffect, useRef } from 'react'

// Draw the filaments once. Their projection creates the bright folds where lines overlap.
function draw(canvas: HTMLCanvasElement, light: boolean) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  canvas.width = 1440
  canvas.height = 450
  ctx.scale(2.5, 2.5)
  ctx.globalCompositeOperation = light ? 'source-over' : 'lighter'
  const color = ctx.createLinearGradient(75, 0, 501, 0)
  const palette = light ? ['#138bbd', '#1765ed', '#5147fd', '#8536d7', '#b130a7']
    : ['#16cfec', '#3873ff', '#7262ff', '#ae49ff', '#ff78cf']
  palette.forEach((c,i) => color.addColorStop(i/4, c))
  ctx.strokeStyle = color
  ctx.fillStyle = color
  const tau = Math.PI*2
  for (let line=0; line<=120; line++) {
    const f = line/120
    const twist = f*tau
    ctx.beginPath()
    for (let j=0; j<=320; j++) {
      const t = tau*j/320
      const radius = Math.cos(3*t + twist)
      const x = 288 + (158+24*radius)*Math.cos(t) + 14*Math.sin(twist)
      const y = 90 + 46*Math.sin(2*t+.22) + 22*Math.sin(3*t+twist) - 13*Math.cos(t+.8*twist)
      if (!j) ctx.moveTo(x,y)
      else ctx.lineTo(x,y)
    }
    ctx.closePath()
    ctx.globalAlpha = (light ? .065 : .12) + .26*Math.pow(Math.abs(Math.cos(twist)), 8)
    ctx.lineWidth = line%10===0 ? 1.1 : .59
    ctx.stroke()
  }
  // A few bright highlights use the same palette and stay out of the two loops.
  for (const [x,y,r] of [[85,63,4],[466,34,6],[384,148,3],[165,20,2]]) {
    ctx.globalAlpha = .85
    ctx.beginPath()
    ctx.moveTo(x,y-r)
    ctx.quadraticCurveTo(x,y,x+r,y)
    ctx.quadraticCurveTo(x,y,x,y+r)
    ctx.quadraticCurveTo(x,y,x-r,y)
    ctx.quadraticCurveTo(x,y,x,y-r)
    ctx.fill()
  }
  for (let i=1; i<=145; i++) {
    const x = (Math.sin(i*781.4)*.5+.5)*560+8
    const y = 90 + 78*Math.sin(1.24*i)*Math.cos(73*i)
    ctx.globalAlpha = .14+(i%6)*.08
    ctx.beginPath()
    ctx.arc(x,y,i%7===0?1:.55,0,tau)
    ctx.fill()
  }
}

export const Wave = memo(function Wave({ light }: { light: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (ref.current) draw(ref.current, light)
  }, [light])
  return <div aria-hidden="true" className="wave"><canvas ref={ref} /></div>
})
