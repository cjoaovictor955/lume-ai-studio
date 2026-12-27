import {logic} from './logic.ts'

export const version='1.23.0-rc.1'
export type Release={version:string,url:string,hash:string}

export const minute=60_000
export function checkDue(last:number,now:number,foreground:boolean,failures=0) {
  return logic().update_due(last,now,foreground,failures)
}

export async function siteUpdate():Promise<Release|undefined> {
  const res=await fetch('./version.json',{credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)})
  if(!res.ok) throw Error('Versão indisponível.')
  const next=(await res.json())?.version
  if(!logic().site_newer(next,version)) return
  const url=new URL(location.href)
  url.searchParams.set('v',next)
  return {version:next,url:url.href,hash:''}
}

export function newerRelease(data:unknown,windows:boolean):Release|undefined {
  return logic().release_for(data,windows,version)
}

export async function latestRelease(windows:boolean) {
  const response=await fetch(logic().release_endpoint(),{
    credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)
  })
  if(!response.ok) throw Error('GitHub indisponível.')
  return newerRelease(await response.json(),windows)
}
