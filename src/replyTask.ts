type Host={postMessage:(message:string)=>void}
export function replyTask(native:boolean) {
  if(!native)return
  const host=(window as Window & {chrome?:{webview?:Host}}).chrome?.webview
  function notify(state:'start'|'saved'|'failed') {
    try {
      if(host){host.postMessage('reply:'+state);return true}
      return window.prompt('lume-reply',state)==='ok'
    }catch{return false}
  }
  if(!notify('start'))return
  let finished=false
  return (saved:boolean)=>{
    if(finished)return
    finished=true
    notify(saved?'saved':'failed')
  }
}

// Checkpoint the current text before a tab can be frozen. No automatic resend
// on recovery: repeating a partially completed request may charge the user twice.
export function checkpoints(write:(text:string)=>void) {
  let current='',saved='',last=-Infinity
  function flush(){
    if(current!==saved){write(current);saved=current}
  }
  function visibility(){if(document.hidden)flush()}
  document.addEventListener('visibilitychange',visibility)
  window.addEventListener('pagehide',flush)
  return {
    update(text:string,now:number){
      current=text
      if(now-last>=(document.hidden?450:1500)){flush();last=now}
    },
    dispose(){
      document.removeEventListener('visibilitychange',visibility)
      window.removeEventListener('pagehide',flush)
    }
  }
}
