// Color inputs require full hex even for CSS shorthand such as #fff.
export function normalizeHex(input:string) {
  const hex=input.trim()
  if(/^#[0-9a-f]{3}$/i.test(hex)) return '#'+[...hex.slice(1)].map(c=>c+c).join('')
  return /^#[0-9a-f]{6}$/i.test(hex)?hex:'#000000'
}

function luminance(color:string) {
  const hex=normalizeHex(color)
  const [r,g,b]=[1,3,5].map(i=>{
    const v=parseInt(hex.slice(i,i+2),16)/255
    return v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4
  })
  return 0.2126*r+0.7152*g+0.0722*b
}

export function contrast(background:string,text:string) {
  const a=luminance(background),b=luminance(text)
  return (Math.max(a,b)+.05)/(Math.min(a,b)+.05)
}

export function readableText(background:string) {
  return contrast(background,'#fff')>=contrast(background,'#000')?'#ffffff':'#000000'
}
