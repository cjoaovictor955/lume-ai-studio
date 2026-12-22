import { memo, useEffect, useRef } from 'react'

// Sample ribbons across their width so the threads converge into luminous folds.
function draw(canvas: HTMLCanvasElement, light: boolean) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const scale = 2.5
  canvas.width = 680 * scale
  canvas.height = 180 * scale
  ctx.scale(scale, scale)
  ctx.globalCompositeOperation = light ? 'source-over' : 'lighter'
  const color = ctx.createLinearGradient(0, 0, 680, 0)
  const stops = light
    ? ['#208aff00', '#1075ff', '#303cff', '#6634fe', '#9738f5', '#bb4bec00']
    : ['#285fff00', '#167cfe', '#3ea4ff', '#6561ff', '#984af7', '#f45cff00']
  ;[0, 0.25, 0.39, 0.55, 0.71, 1].forEach((stop, i) => color.addColorStop(stop, stops[i]))
  ctx.strokeStyle = color

  for (let pass = 0; pass < 3; pass++) {
    for (let line = 0; line <= 86; line++) {
      const f = line / 86
      const theta = f * Math.PI
      ctx.beginPath()
      for (let x = 0; x <= 680; x++) {
        const t = (x - 340) / 330
        const envelope = Math.exp(-4.9 * t * t)
        const phase = t * 8
        let amp = 0
        if (pass === 0) amp = (29 + 29 * f) * Math.sin(phase + 1.2 - theta * .87) +
          13 * Math.sin(phase * 1.65 + theta * .33 - 1.5)
        if (pass === 1) amp = (52 - 18 * f) * Math.sin(phase + theta * .82 - 2.85) -
          9 * Math.sin(phase * 1.7 + 2.3 * f)
        if (pass === 2) amp = 55 * Math.cos(phase * .94 - .66 + theta * .45) +
          19 * Math.sin(phase * 1.56 + .9 + 2 * f)
        const y = 94 + envelope * amp + Math.sin(phase - 1) * 6 + (pass - 1) * 3
        if (!x) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      const edge = Math.pow(Math.abs(2 * f - 1), 10)
      ctx.globalAlpha = (pass === 2 ? .055 : .14) + edge * (pass === 2 ? .11 : .4)
      ctx.lineWidth = .64 + edge * .24
      ctx.stroke()
    }
  }
}

export const Wave = memo(function Wave({ light }: { light: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    if (ref.current) draw(ref.current, light)
  }, [light])
  return <div aria-hidden="true" className="wave"><canvas ref={ref} /></div>
})
