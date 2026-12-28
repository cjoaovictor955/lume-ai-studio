// Rasterize the same scalable app mark for Win32 and Android. Run from the repository root.
import {readFile,writeFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

const browser=await chromium.launch({channel:process.env.LUME_CHROMIUM||'chrome'})
const source=await readFile('public/lume.svg','utf8')
const sizes=[16,20,24,32,40,48,64,128,256]
const header=Buffer.alloc(6+16*sizes.length)
header.writeUInt16LE(1,2)
header.writeUInt16LE(sizes.length,4)
const icons=[]
let offset=header.length
try{
  const page=await browser.newPage()
  await page.setContent('<style>body{margin:0}svg{display:block;width:100%;height:100%}</style>'+source)
  for(const [i,size] of sizes.entries()){
    await page.setViewportSize({width:size,height:size})
    const bytes=await page.screenshot({omitBackground:true})
    if(bytes[25]!==6)throw Error('Expected a transparent RGBA mark')
    const record=6+16*i
    header[record]=header[record+1]=size%256
    header.writeUInt16LE(1,record+4)
    header.writeUInt16LE(32,record+6)
    header.writeUInt32LE(bytes.length,record+8)
    header.writeUInt32LE(offset,record+12)
    offset+=bytes.length
    icons.push(bytes)
  }
}finally{await browser.close()}
await writeFile('app/windows/lume.ico',Buffer.concat([header,...icons]))
await writeFile('app/android/lume.png',icons.at(-1))
