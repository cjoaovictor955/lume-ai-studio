import type { Provider } from '../../shared/types.ts'

interface Entry {
  secret: CryptoKey
  iv: Uint8Array<ArrayBuffer>
  ciphertext: ArrayBuffer
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('lume-credentials', 1)
    open.onupgradeneeded = () => open.result.createObjectStore('providers')
    open.onsuccess = () => resolve(open.result)
    open.onerror = () => reject(open.error)
  })
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('providers', mode)
      const op = action(tx.objectStore('providers'))
      tx.oncomplete = () => resolve(op.result)
      tx.onabort = () => reject(tx.error)
    })
  } finally { db.close() }
}

const associated = (provider: Provider | 'history-sync' | 'connections') => new TextEncoder().encode('lume:' + provider)

// Protect against accidental plaintext exports. Scripts on this origin can still use the key.
export async function seal(provider: Provider | 'history-sync' | 'connections', value: string): Promise<Entry> {
  const secret = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: associated(provider) }, secret, new TextEncoder().encode(value))
  return { secret, iv, ciphertext }
}

export async function unseal(provider: Provider | 'history-sync' | 'connections', entry: Entry) {
  const bytes = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: entry.iv, additionalData: associated(provider) }, entry.secret, entry.ciphertext)
  return new TextDecoder().decode(bytes)
}

export async function savedProviders() {
  if (typeof indexedDB === 'undefined') return []
  return run('readonly', store => store.getAllKeys())
}

export async function persist(provider: Provider | 'history-sync' | 'connections', key?: string) {
  try {
    if (key) {
      const entry = await seal(provider, key)
      await run('readwrite', store => store.put(entry, provider))
    } else {
      await run('readwrite', store => store.delete(provider))
    }
  } catch {
    throw new Error(key ? 'Não foi possível salvar a chave. Desative “Lembrar neste navegador” para usar só nesta aba.'
      : 'Não foi possível remover a chave salva. Verifique as permissões de armazenamento do site.')
  }
}

// Never restore a login another tab has removed or replaced while GIS was open.
export async function rotateLogin(previous:string,updated:string) {
  const key='history-sync'
  const old=await run<Entry|undefined>('readonly',store=>store.get(key))
  if(!old || await unseal(key,old)!==previous)return false
  const next=await seal(key,updated)
  const check=await run<Entry|undefined>('readwrite',store=>{
    const req=store.get(key)
    req.addEventListener('success',()=>{
      if(req.result && String(req.result.iv)===String(old.iv))store.put(next,key)
    })
    return req
  })
  return !!check && String(check.iv)===String(old.iv)
}

export async function unlock(provider: Provider | 'history-sync' | 'connections') {
  if (typeof indexedDB === 'undefined') return
  try {
    const entry = await run<Entry | undefined>('readonly', store => store.get(provider))
    if (entry) return await unseal(provider, entry)
  } catch {
    throw new Error('Não foi possível abrir a chave salva. Verifique o armazenamento ou substitua a chave.')
  }
}
