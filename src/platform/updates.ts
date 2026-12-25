export const version='1.16.0'
const repo='cjoaovictor955/lume-ai-studio'
export type Release={version:string,url:string,hash:string}
type Asset={name:string,digest:string,browser_download_url:string,size:number}

export const minute=60_000
export function checkDue(last:number,now:number,foreground:boolean,failures=0) {
  const elapsed=now-last
  const minutes=failures>0 ? Math.min(5,2**(failures-1)) : foreground?1:5
  return !Number.isFinite(last) || !last || elapsed<0 || elapsed>=minutes*minute
}

function isNewer(latest:unknown):latest is string {
  if(typeof latest!=='string' || !/^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(latest)) throw Error('Versão inválida.')
  const current=version.split('.').map(Number)
  return (latest.split('.').map((n,i)=>Number(n)-current[i]).find(d=>d!==0)??0)>0
}

export async function siteUpdate():Promise<Release|undefined> {
  const res=await fetch('./version.json',{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)})
  if(!res.ok) throw Error('Versão indisponível.')
  const next=(await res.json())?.version
  if(!isNewer(next)) return
  const url=new URL(location.href)
  url.searchParams.set('v',next)
  return {version:next,url:url.href,hash:''}
}

export function newerRelease(data:unknown,windows:boolean):Release|undefined {
  const r=data as {tag_name?:string,draft?:boolean,prerelease?:boolean,assets?:Asset[]}
  if(r?.draft!==false || r.prerelease!==false || typeof r.tag_name!=='string' ||
    !r.tag_name.startsWith('v')) throw Error('Versão inválida.')
  const latest=r.tag_name.slice(1)
  if(!isNewer(latest)) return
  const name=windows?'Lume.exe':'Lume.apk'
  const url='https://github.com/'+repo+'/releases/download/'+r.tag_name+'/'+name
  const file=r.assets?.find(item=>item.name===name)
  if(file?.browser_download_url!==url || !/^sha256:[a-f0-9]{64}$/.test(file.digest) ||
    !Number.isSafeInteger(file.size) || !(file.size>0 && file.size<=64*1024*1024)) throw Error('Arquivo de atualização inválido.')
  return {version:latest,url,hash:file.digest.slice(7)}
}

export async function latestRelease(windows:boolean) {
  const response=await fetch('https://api.github.com/repos/'+repo+'/releases/latest',{
    credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)
  })
  if(!response.ok) throw Error('GitHub indisponível.')
  return newerRelease(await response.json(),windows)
}
