import {t} from '../ui/i18n.ts'

export type ConversationCopy={title:string,turns:{prompt:string,answer:string}[]}

function record(value:unknown):value is Record<string,unknown>{
  return value!==null && typeof value==='object' && !Array.isArray(value)
}

function content(message:unknown,role:'user'|'assistant'){
  if(!record(message) || message.role!==role || typeof message.content!=='string'){
    throw Error(t('Cada interação precisa de pergunta e resposta em texto, nessa ordem.',
      'Each exchange needs a text question followed by a text answer.',
      'Cada interacción requiere una pregunta y una respuesta en texto, en ese orden.'))
  }
  return message.content
}

// Only the text fields emitted by drive/exports.rs belong in a new conversation.
export async function readJsonCopy(file:Blob):Promise<ConversationCopy>{
  const bytes=await file.arrayBuffer()
  let source:string
  try {source=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
  catch {throw Error(t('Use um arquivo JSON em UTF-8.','Use a UTF-8 JSON file.','Usa un archivo JSON en UTF-8.'))}
  if(!source.trim())throw Error(t('O arquivo está vazio.','The file is empty.','El archivo está vacío.'))
  let data:unknown
  try {data=JSON.parse(source)}
  catch {throw Error(t('JSON inválido ou incompleto. Baixe a cópia novamente.',
    'Invalid or incomplete JSON. Download the copy again.',
    'JSON no válido o incompleto. Vuelve a descargar la copia.'))}
  if(!record(data) || typeof data.title!=='string' || !Array.isArray(data.messages)){
    throw Error(t('Escolha uma cópia JSON do Lume baixada da pasta Lume no Drive.',
      'Choose a Lume JSON copy downloaded from the Lume folder in Drive.',
      'Elige una copia JSON de Lume descargada de la carpeta Lume en Drive.'))
  }
  if(data.version!==1)throw Error(t('Use uma cópia JSON do Lume na versão 1.',
    'Use a version 1 Lume JSON copy.','Usa una copia JSON de Lume de la versión 1.'))
  const {messages}=data
  const turns:ConversationCopy['turns']=[]
  const empty=()=>Error(t('Conversa ou interação sem texto para abrir.',
    'The chat or an exchange has no text to open.','La conversación o una interacción no tiene texto para abrir.'))
  if(!messages.length)throw empty()
  for(let i=0;i<messages.length;i+=2){
    const prompt=content(messages[i],'user')
    const answer=content(messages[i+1],'assistant')
    // A media-only question or answer can leave one side blank in the export.
    if(!prompt.trim() && !answer.trim())throw empty()
    turns.push({prompt,answer})
  }
  const title=data.title.replace(/[\s\p{Cc}\p{Bidi_Control}]+/gu,' ').trim()
  return {title,turns}
}
