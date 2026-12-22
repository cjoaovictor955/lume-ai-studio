// Android WebView cannot pass blob: and data: URLs to the system download manager.
if (/Android/i.test(navigator.userAgent)) document.addEventListener('click',async event=>{
  const link=event.target.closest('a[download]')
  if (!link || !/^(blob:|data:)/.test(link.href)) return
  event.preventDefault()
  try {
    const ext=link.download.split('.').pop().toLowerCase()
    let data=link.href
    if(data.startsWith('blob:')) {
      const blob=await (await fetch(data)).blob()
      data=await new Promise((resolve,reject)=>{
        const reader=new FileReader()
        reader.onload=()=>resolve(reader.result)
        reader.onerror=reject
        reader.readAsDataURL(blob)
      })
    }
    if(prompt('lume-save',ext+','+data.slice(data.indexOf(',')+1))!=='ok') throw Error()
  }catch{alert('Não foi possível exportar o arquivo. Tente reduzir o tamanho.')}
},true)
