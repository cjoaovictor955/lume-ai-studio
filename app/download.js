// Android WebView cannot pass blob: and data: URLs to the system download manager.
if (/Android/i.test(navigator.userAgent)) document.addEventListener('click',async event=>{
  const link=event.target.closest?.('a[download]')
  if (!link || !/^(blob:|data:)/.test(link.href)) return
  event.preventDefault()
  try {
    const ext=link.download.split('.').pop().toLowerCase()
    const url=link.href
    const comma=url.indexOf(',')
    let payload
    if(url.startsWith('data:') && comma>0 && /;base64$/i.test(url.slice(0,comma))){
      payload=url.slice(comma+1)
    }else{
      let blob
      if(url.startsWith('blob:')){
        const response=await fetch(url)
        if(!response.ok)throw Error()
        blob=await response.blob()
      }else{
        // The embedding exporter uses URL-encoded JSON, not Base64.
        if(comma<0)throw Error()
        blob=new Blob([decodeURIComponent(url.slice(comma+1))])
      }
      if(blob.size>24*1024*1024)throw Error()
      const data=await new Promise((resolve,reject)=>{
        const reader=new FileReader()
        reader.onload=()=>resolve(reader.result)
        reader.onerror=reader.onabort=reject
        reader.readAsDataURL(blob)
      })
      payload=data.slice(data.indexOf(',')+1)
    }
    if(payload.length>32*1024*1024 || prompt('lume-save',ext+','+payload)!=='ok') throw Error()
  }catch{alert('Não foi possível exportar o arquivo. Tente reduzir o tamanho.')}
},true)
