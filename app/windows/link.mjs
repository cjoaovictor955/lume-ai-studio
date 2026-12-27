import {execFileSync} from 'node:child_process'
import {copyFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {homedir} from 'node:os'

// Match MSVC /MT and keep paths from the build machine out of panic messages.
// Encoded flags preserve paths containing whitespace without shell quoting.
const flags=['-C','target-feature=+crt-static','--remap-path-prefix='+homedir()+'=lume']
const env={...process.env,CARGO_ENCODED_RUSTFLAGS:flags.join('\x1f')}
const inputs=['windows.obj','assets.obj','icon.res'].map(name=>resolve('.cache/app',name))
inputs.push(resolve(env.WEBVIEW2,'build/native/x64/WebView2LoaderStatic.lib'))
const libs=['ws2_32','user32','ole32','shell32','gdi32','shlwapi','version','advapi32','oleaut32']
const args=[...inputs,...libs.map(name=>name+'.lib'),'/DYNAMICBASE','/NXCOMPAT','/guard:cf']
const build=execFileSync(env.CARGO||'cargo',['rustc','--locked','--release','--manifest-path','app/windows/Cargo.toml',
  '--features','webview','--bin','lume-windows','--message-format=json-render-diagnostics','--',
  ...args.flatMap(arg=>['-C','link-arg='+arg])],{env,encoding:'utf8',stdio:['ignore','pipe','inherit'],maxBuffer:16*1024*1024})
const output=build.trim().split(/\r?\n/).map(line=>JSON.parse(line))
  .find(m=>m.reason==='compiler-artifact' && m.target.name==='lume-windows' && m.executable)
if(!output)throw Error('Missing Windows executable')
copyFileSync(output.executable,'output/Lume.exe')
