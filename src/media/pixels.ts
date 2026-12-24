import type { Attachment } from '../../shared/types.ts'

export async function raster(data:string,mime='image/png') {
  const image=new Image()
  image.src='data:'+mime+';base64,'+data
  await image.decode()
  return image
}
export function surface(image:HTMLImageElement) {
  const canvas=document.createElement('canvas')
  canvas.width=image.naturalWidth
  canvas.height=image.naturalHeight
  const ctx=canvas.getContext('2d')
  if(!ctx) throw Error('Sem memória para editar a imagem.')
  return ctx
}
export function png(ctx:CanvasRenderingContext2D) {
  const output=ctx.canvas.toDataURL('image/png').split(',')[1]
  if(!output) throw Error('Não foi possível salvar a seleção. Reduza as dimensões da imagem.')
  return output
}
export async function webuiMask(data:string) {
  const image=await raster(data)
  const ctx=surface(image)
  ctx.fillStyle='white'
  ctx.fillRect(0,0,ctx.canvas.width,ctx.canvas.height)
  ctx.drawImage(image,0,0)
  return png(ctx)
}
// Keep the source pixels outside the painted region, even if the backend edits beyond its mask.
export async function preserveOutside(source:Attachment,output:Attachment):Promise<Attachment> {
  if(!source.mask) return output
  const [original,mask,generated]=await Promise.all([raster(source.data,source.mime),raster(source.mask),raster(output.data,output.mime)])
  const ctx=surface(original)
  const {width,height}=ctx.canvas
  if(mask.naturalWidth!==width || mask.naturalHeight!==height) throw Error('A máscara não corresponde à imagem.')
  ctx.drawImage(generated,0,0,width,height)
  ctx.globalCompositeOperation='destination-out'
  ctx.drawImage(mask,0,0)
  // Complementary alpha weights also protect transparent and semi-transparent originals.
  const kept=surface(original)
  kept.drawImage(original,0,0)
  kept.globalCompositeOperation='destination-in'
  kept.drawImage(mask,0,0)
  ctx.globalCompositeOperation='lighter'
  ctx.drawImage(kept.canvas,0,0)
  return {mime:'image/png',data:png(ctx),name:output.name.replace(/\.[^.]+$/,'.png')}
}
