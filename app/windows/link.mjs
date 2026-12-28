import {execFileSync} from 'node:child_process'
import {copyFileSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {homedir} from 'node:os'

// Match MSVC /MT and keep paths from the build machine out of panic messages.
// Encoded flags preserve paths containing whitespace without shell quoting.
const flags=['-C','target-feature=+crt-static','--remap-path-prefix='+homedir()+'=lume']
const env={...process.env,CARGO_ENCODED_RUSTFLAGS:flags.join('\x1f')}
const version=readFileSync('app/windows/Cargo.toml','utf8').match(/^version = "(\d+\.\d+\.\d+)"$/m)?.[1]
if(!version)throw Error('Missing app version')
const resources=readFileSync('app/windows/icon.rc','utf8').replaceAll('LUME_VERSION',version)
  .replaceAll('LUME_PARTS',version.replaceAll('.',',')+',0')
writeFileSync('.cache/app/icon.rc',resources)
execFileSync('rc',['/nologo','/fo','.cache/app/icon.res','.cache/app/icon.rc'],{stdio:'inherit'})
const inputs=['install.obj','windows.obj','assets.obj','icon.res'].map(name=>resolve('.cache/app',name))
inputs.push(resolve(env.WEBVIEW2,'build/native/x64/WebView2LoaderStatic.lib'))
const libs=['ws2_32','user32','ole32','shell32','gdi32','comctl32','winhttp','dwmapi','shlwapi','version','advapi32','oleaut32']
const args=[...inputs,...libs.map(name=>name+'.lib'),'/DYNAMICBASE','/NXCOMPAT','/guard:cf']
const build=execFileSync(env.CARGO||'cargo',['rustc','--locked','--release','--manifest-path','app/windows/Cargo.toml',
  '--features','webview','--bin','lume-windows','--message-format=json-render-diagnostics','--',
  ...args.flatMap(arg=>['-C','link-arg='+arg])],{env,encoding:'utf8',stdio:['ignore','pipe','inherit'],maxBuffer:16*1024*1024})
const output=build.trim().split(/\r?\n/).map(line=>JSON.parse(line))
  .find(m=>m.reason==='compiler-artifact' && m.target.name==='lume-windows' && m.executable)
if(!output)throw Error('Missing Windows executable')
copyFileSync(output.executable,'output/Lume.exe')
