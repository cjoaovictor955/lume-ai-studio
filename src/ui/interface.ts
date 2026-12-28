import {t} from './i18n.ts'

// Keyboard behavior follows the input device, including phones in landscape.
// A narrow desktop window must keep the desktop shortcut.
export function touchComposer(userAgent:string,coarse:boolean) {
  return coarse || /Android|iPhone|iPad|iPod|Windows Phone/i.test(userAgent)
}

export function sendOnEnter(event:Pick<KeyboardEvent,'key'|'isComposing'|'shiftKey'|'ctrlKey'|'metaKey'|'repeat'>,touch:boolean,enabled:boolean) {
  return !touch && event.key==='Enter' && !event.isComposing && !event.repeat && !event.shiftKey &&
    (enabled || event.ctrlKey || event.metaKey)
}

// Use text nodes for all messages, including untrusted MCP descriptions and arguments.
export function ask(message:string,action=t('Continuar','Continue','Continuar'),heading=t('Confirmar alteração','Confirm change','Confirmar cambio')):Promise<boolean>{
  const root=document.querySelector('.app')
  if(!root || root.querySelector('.lume-question'))return Promise.resolve(false)
  return new Promise(resolve=>{
    const dialog=document.createElement('dialog')
    dialog.className='lume-question'
    const title=document.createElement('h2')
    title.textContent=heading
    title.id='question-heading'
    dialog.setAttribute('aria-labelledby',title.id)
    const text=document.createElement('p')
    text.textContent=message
    text.id='question-body'
    dialog.setAttribute('aria-describedby',text.id)
    const body=document.createElement('div')
    body.className='dialog-body'
    const buttons=document.createElement('div')
    buttons.className='buttons'
    function finish(value:boolean){
      dialog.close()
      dialog.remove()
      resolve(value)
    }
    function button(label:string,answer:boolean){
      const b=document.createElement('button')
      b.type='button'
      b.textContent=label
      b.addEventListener('click',()=>finish(answer))
      buttons.appendChild(b)
      return b
    }
    const cancel=action?button(t('Cancelar','Cancel','Cancelar'),false):undefined
    const accept=button(action||t('Entendi','Got it','Entendido'),true)
    accept.className=/^(Excluir|Descartar|Remover|Delete|Discard|Remove|Eliminar|Quitar)/.test(action)?'discard':'primary'
    dialog.addEventListener('cancel',e=>{e.preventDefault();finish(false)})
    dialog.addEventListener('click',e=>{if(e.target===dialog)finish(false)})
    body.append(title,text,buttons)
    dialog.append(body)
    root.append(dialog)
    dialog.showModal()
    ;(cancel??accept).focus()
  })
}

export function placeHint(anchor:Pick<DOMRect,'left'|'top'|'width'|'bottom'>,w:number,h:number,vw:number,vh:number) {
  const x=anchor.left+anchor.width/2
  const above=anchor.top>=h+18 || vh-anchor.bottom<anchor.top
  const left=Math.max(8,Math.min(vw-w-8,x-w/2))
  const top=Math.max(8,Math.min(vh-h-8,above?anchor.top-h-9:anchor.bottom+9))
  return {above,left,top,arrow:Math.max(12,Math.min(w-12,x-left))}
}

// One delegated hint for the entire UI, even when chat history is virtualized.
export function bindHints(){
  const root=document.querySelector('.app')!
  const hint=document.createElement('div')
  hint.className='lume-hint'
  hint.id='lume-hint'
  hint.setAttribute('role','tooltip')
  if(typeof hint.showPopover==='function')hint.popover='manual'
  let anchor:HTMLElement|undefined,owner:HTMLElement|undefined
  let timer=0
  const dismiss=()=>{
    clearTimeout(timer)
    observer.disconnect()
    if(owner?.getAttribute('aria-describedby')===hint.id)owner.removeAttribute('aria-describedby')
    owner=anchor=undefined
    hint.remove()
  }
  const position=()=>{
    if(!anchor?.isConnected || !anchor.getClientRects().length || !anchor.dataset.hint){dismiss();return}
    const label=anchor.dataset.hint
    // A visible label already describes the action. Keep hints for icons and truncated titles.
    const caption=anchor.querySelector<HTMLElement>(':scope > span')
    if(caption && caption.textContent?.trim()===label && caption.offsetWidth && caption.scrollWidth<=caption.clientWidth){
      dismiss()
      return
    }
    hint.textContent=label
    if(!hint.isConnected){
      const region=anchor.closest('dialog')??root
      region.appendChild(hint)
      if(hint.popover)hint.showPopover()
    }
    if(owner && !owner.hasAttribute('aria-describedby') && owner.getAttribute('aria-label')!==label)
      owner.setAttribute('aria-describedby',hint.id)
    const pos=placeHint(anchor.getBoundingClientRect(),hint.offsetWidth,hint.offsetHeight,innerWidth,innerHeight)
    hint.style.left=pos.left+'px'
    hint.style.top=pos.top+'px'
    hint.style.setProperty('--tip',pos.arrow+'px')
    hint.dataset.side=pos.above?'top':'bottom'
  }
  function start(e:PointerEvent|FocusEvent){
    const node=e.target
    if(!(node instanceof HTMLElement || node instanceof SVGElement))return
    const keyboard=e.type==='focusin'
    if(keyboard?!node.matches(':focus-visible'):(e as PointerEvent).pointerType==='touch')return
    // Opening the mobile drawer focuses its toggle above the new-chat action.
    if(keyboard && node.matches('.rail-toggle') && root.getAttribute('data-drawer')==='true' &&
        (!(e.relatedTarget instanceof Node) || !node.closest('.rail')?.contains(e.relatedTarget)))return
    // showModal can focus the close icon before the first input. Its hint
    // would cover the tabs until the reader moves focus by hand.
    if(keyboard && node.closest('.dialog-title')){
      const from=e.relatedTarget
      if(!(from instanceof Node) || !node.closest('dialog')?.contains(from))return
    }
    const next=node.closest<HTMLElement>('[data-hint]')
    if(!next?.dataset.hint)return
    if(next===anchor && hint.isConnected){clearTimeout(timer);return}
    dismiss()
    anchor=next
    observer.observe(root,{childList:true,subtree:true,attributes:true,attributeFilter:['data-hint']})
    owner=keyboard && node instanceof HTMLElement?node:next
    timer=window.setTimeout(position,keyboard?80:350)
  }
  function leave(e:PointerEvent|FocusEvent){
    if(!anchor)return
    const next=e.relatedTarget
    if(next instanceof Node && anchor.contains(next))return
    clearTimeout(timer)
    timer=window.setTimeout(dismiss,120)
  }
  const key=(e:KeyboardEvent)=>{
    if(e.key==='Escape' && hint.isConnected){
      // A hint on a modal's close button must not consume the native cancel event.
      const modal=anchor?.closest('dialog[open]')
      dismiss()
      if(!modal){e.preventDefault();e.stopImmediatePropagation()}
    }else if(e.key==='Tab')dismiss()
  }
  const observer=new MutationObserver(()=>{
    if(!anchor)return
    if(!anchor.isConnected) dismiss()
    else if(hint.isConnected && hint.textContent!==anchor.dataset.hint)position()
  })
  document.addEventListener('pointerover',start)
  document.addEventListener('pointerout',leave)
  document.addEventListener('focusin',start)
  document.addEventListener('focusout',leave)
  document.addEventListener('keydown',key,true)
  document.addEventListener('pointerdown',dismiss,true)
  document.addEventListener('scroll',dismiss,true)
  window.addEventListener('resize',dismiss)
  window.addEventListener('blur',dismiss)
  return ()=>{
    observer.disconnect()
    dismiss()
    document.removeEventListener('pointerover',start)
    document.removeEventListener('pointerout',leave)
    document.removeEventListener('focusin',start)
    document.removeEventListener('focusout',leave)
    document.removeEventListener('keydown',key,true)
    document.removeEventListener('pointerdown',dismiss,true)
    document.removeEventListener('scroll',dismiss,true)
    window.removeEventListener('resize',dismiss)
    window.removeEventListener('blur',dismiss)
  }
}
