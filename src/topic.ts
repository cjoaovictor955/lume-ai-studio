// A short local topic, independent of response metadata, account and API.
const greeting=/^(?:(?:oi|ol[áa]|bom dia|boa (?:tarde|noite)|hey|hello|hi|hola|por favor|please|obrigad[oa]|tudo bem|como vai|sim|ok|claro|obrigado|beleza)(?=[!?,. :\s-]|$)[!?,. :\s-]*)+/iu
const lead=/^(?:(?:eu )?(?:quero|preciso|gostaria)(?: de| que)? |(?:voc[eê]|tu) |(?:seria )?poss[ií]vel |(?:pode|poderia|consegue|me|ajudar|ajude|a|com|sobre|uma?|o|os|as|can|could|you|help|me|with|the|explain|please) )+/iu
export function topic(turns:{prompt:{text:string},answer:{text:string}}[]){
  for(const turn of turns.slice(0,5)){
    const text=turn.prompt.text.slice(0,1800).replace(/~~~[\s\S]*?(?:~~~|$)|\x60{3}[\s\S]*?(?:\x60{3}|$)|^>.*$/gm,' ')
      .replace(/https?:\/\/\S+|(?:sk-|gsk_)\S{12,}/gi,' ').replace(/[*#\x60]/g,'').trim()
    const subject=text.split(/[!?\n]+|\. +/).map(v=>v.trim().replace(greeting,'').replace(lead,'').trim())
      .filter(v=>v.length>2 && !/^(olá|oi|hello|tudo bem|como vai|hola|por favor|preciso de ajuda|ajuda)$/i.test(v))
    let idea:string|undefined=subject.find(v=>v.length>=9)??subject[0]
    if(!idea && text && !greeting.test(text))idea=text
    if(!idea && !text)idea=turn.answer.text.slice(0,400).match(/^#{1,3}\s+(.+)$/m)?.[1]
    if(!idea)continue
    const action=idea.match(/^(crie|criar|faça|fazer|implemente|corrija|corrigir|resolva|melhore|explique|explicar|escreva|gere|desenvolva) (?:um |uma |o |a )?(.+)$/i)
    if(action)idea=(/^(corr|resol)/i.test(action[1])?'Correção de ':/^melhore/i.test(action[1])?'Melhorias em ':'')+action[2]
    const filename=text.match(/\b[\w-]+\.(?:tsx?|jsx?|py|rs|cpp|java|lua|css|html|pdf|json|csv|md)\b/i)?.[0]
    const words=idea.split(/\s+/)
    let headline=words.slice(0,9).join(' ')
    if(headline.length>62)headline=headline.slice(0,62).replace(/\s+\S*$/,'')
    headline=headline.replace(/\s+(?:a|de|do|da|com|para|e|ou|em|the|a|of|and|to|no|na|que|por|um|uma)$/i,'').replace(/[,;:. -]+$/,'')
    if(filename && !headline.includes(filename))headline=headline.split(' ').slice(0,5).join(' ')+' · '+filename
    if(headline)return headline.charAt(0).toUpperCase()+headline.slice(1)
  }
}
