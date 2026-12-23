export const version='1.4.0'
const repo='cjoaovictor955/lume-ai-studio'
export type Release={version:string,url:string,hash:string}
type Asset={name:string,digest:string,browser_download_url:string,size:number}

export function newerRelease(data:unknown,windows:boolean):Release|undefined {
  const r=data as {tag_name?:string,draft?:boolean,prerelease?:boolean,assets?:Asset[]}
  if(r?.draft!==false || r.prerelease!==false || typeof r.tag_name!=='string' ||
    !/^v\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(r.tag_name)) throw Error('Versão inválida.')
  const latest=r.tag_name.slice(1)
  const current=version.split('.').map(Number)
  const delta=latest.split('.').map((n,i)=>Number(n)-current[i]).find(d=>d!==0)
  if(!delta || delta<0) return
  const name=windows?'Lume.exe':'Lume.apk'
  const url='https://github.com/'+repo+'/releases/download/'+r.tag_name+'/'+name
  const file=r.assets?.find(item=>item.name===name)
  if(file?.browser_download_url!==url || !/^sha256:[a-f0-9]{64}$/.test(file.digest) ||
    !(file.size>0 && file.size<=64*1024*1024)) throw Error('Arquivo de atualização inválido.')
  return {version:latest,url,hash:file.digest.slice(7)}
}

export async function latestRelease(windows:boolean) {
  const response=await fetch('https://api.github.com/repos/'+repo+'/releases/latest',{
    credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)
  })
  if(!response.ok) throw Error('GitHub indisponível.')
  return newerRelease(await response.json(),windows)
}
