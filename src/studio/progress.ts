type Host=Window & {chrome?:{webview?:{postMessage:(message:string)=>void}}}

// Progress is optional. A disconnected WebView must never interrupt execution.
export function teamProgress(completed:number,total:number):void{
  if(typeof window==='undefined'||window.location.href!=='https://lume.invalid/index.html')return
  if(!Number.isInteger(total)||!Number.isInteger(completed)||total<0||total>999999||
    completed<0||completed>999999||(total>0&&completed>total))return
  try{
    (window as Host).chrome?.webview?.postMessage('team:progress:'+(total?completed:0)+':'+total)
  }catch{ /* The host may already be closing. */ }
}
