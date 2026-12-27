import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { execFileSync } from 'node:child_process'
import { hasCredential } from './windows/credentialScan.mjs'
const files=readdirSync('.cache/app/web').map(n=>[n,readFileSync('.cache/app/web/'+n)])
const apk=resolve('output/Lume.apk')
const jar=resolve(process.env.JAVA_HOME,'bin','jar.exe')
const names=execFileSync(jar,['tf',apk],{encoding:'utf8'}).split(/\r?\n/)
assert.ok(names.includes('classes.dex') && names.includes('AndroidManifest.xml'))
assert.ok(!names.some(n=>/\.p12|\.keystore|\.dpapi|\.env|\.map$/.test(n)))
function verify(data,windows=false) {
  for (const [name,contents] of files) assert.ok(data.includes(contents),name+' not embedded')
  assert.equal(hasCredential(data,windows),false,'credential pattern in binary')
}
const win=readFileSync('output/Lume.exe')
assert.equal(win.readUInt16LE(win.readUInt32LE(60)+4),0x8664)
verify(win,true)
// Nearby matches and a modified SVG table must still fail the scan.
const marker=win.indexOf('alignment-baselinefxtargetYclip-pathlengthAdjustmask-size')
const sample=Buffer.from('sk-'+'x'.repeat(40))
if(marker>=0){
  const table=win.subarray(marker,marker+2295)
  assert(hasCredential(Buffer.concat([sample,table]),true))
  assert(hasCredential(Buffer.concat([table,sample]),true))
  const altered=Buffer.from(table)
  altered[720]=altered[720]===65?66:65
  assert(hasCredential(altered,true))
}else assert(hasCredential(Buffer.concat([win,sample]),true))
console.log('Windows x64 ·',files.length,'resources')
const dir=mkdtempSync('.cache/app/check-')
try {
  for(const [abi,machine] of [['arm64-v8a',183],['armeabi-v7a',40],['x86_64',62]]) {
    const name='lib/'+abi+'/liblume.so'
    execFileSync(jar,['xf',apk,name],{cwd:dir})
    const so=readFileSync(dir+'/'+name)
    assert.equal(so.readUInt32BE(0),0x7f454c46)
    assert.equal(so.readUInt16LE(18),machine)
    assert.ok(so.includes('Java_studio_lume_app_Main_assetView\0'))
    const wide=so[4]===2
    const address=p=>wide?Number(so.readBigUInt64LE(p)):so.readUInt32LE(p)
    const start=address(wide?32:28)
    const stride=so.readUInt16LE(wide?54:42)
    const count=so.readUInt16LE(wide?56:44)
    let segments=0
    for(let i=0;i<count;i++) {
      const at=start+i*stride
      if(so.readUInt32LE(at)===1) {
        assert.ok(address(at+(wide?48:28))>=16384)
        segments++
      }
    }
    assert.ok(segments>0)
    verify(so)
    console.log(abi,'·',files.length,'resources ·',segments,'aligned segments')
  }
} finally {
  rmSync(dir,{recursive:true,force:true,maxRetries:3})
}
