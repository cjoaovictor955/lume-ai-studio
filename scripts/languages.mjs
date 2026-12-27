import {execFileSync} from 'node:child_process'
import {readFileSync,writeFileSync} from 'node:fs'
import {extname,resolve} from 'node:path'

const root=resolve(import.meta.dirname,'..')
const languages=new Map(Object.entries({
  '.ts':'TypeScript','.tsx':'TypeScript','.css':'CSS','.js':'JavaScript','.mjs':'JavaScript',
  '.rs':'Rust','.cpp':'C++','.hpp':'C++','.c':'C','.h':'C','.java':'Java',
  '.ps1':'PowerShell','.cmd':'Batch','.html':'HTML'
}))

function git(args,input) {
  return execFileSync('git',args,{cwd:root,input,encoding:'utf8',maxBuffer:16*1024*1024,
    timeout:30000,windowsHide:true,stdio:'pipe'})
}

function count(ref) {
  // Use object IDs, so neither local edits nor checkout line endings affect sizes.
  const tree=ref && git(['rev-parse','--verify','--end-of-options',ref+'^{tree}']).trim()
  const listing=tree ? git(['ls-tree','-r','-z','--format=%(objectmode) %(objectname) 0%x09%(path)',tree])
    : git(['ls-files','-s','-z'])
  const files=[]
  for(const record of listing.split('\0')) {
    if(!record)continue
    const tab=record.indexOf('\t')
    const [mode,oid,stage]=record.slice(0,tab).split(' ')
    if(tab<0 || stage!=='0')throw Error('Verifique se há conflitos no índice Git.')
    const path=record.slice(tab+1)
    if(!mode.startsWith('100') || path.startsWith('docs/') || path==='native/modules.ts')continue
    const language=languages.get(extname(path).toLowerCase())
    if(language)files.push({oid,language})
  }
  if(!files.length)throw Error('Nenhum arquivo de código encontrado.')
  const sizes=git(['cat-file','--batch-check=%(objectsize)'],files.map(f=>f.oid).join('\n')+'\n')
    .trim().split(/\r?\n/).map(Number)
  if(sizes.length!==files.length || !sizes.every(Number.isSafeInteger))throw Error('Tamanhos Git inválidos.')
  const totals=new Map()
  files.forEach(({language},i)=>totals.set(language,(totals.get(language)??0)+sizes[i]))
  const rows=[...totals].sort((a,b)=>b[1]-a[1] || a[0].localeCompare(b[0],'en'))
  return {rows,total:sizes.reduce((a,b)=>a+b,0)}
}

function table(ref) {
  const {rows,total}=count(ref)
  if(!total)throw Error('Os arquivos de código estão vazios.')
  const bytes=n=>n.toLocaleString('pt-BR')
  const percent=n=>(100*n/total).toFixed(2).replace('.',',')+'%'
  return ['| Linguagem | Bytes | Participação |','| --- | ---: | ---: |',
    ...rows.map(([name,size])=>'| '+name+' | '+bytes(size)+' | '+percent(size)+' |'),
    '| **Total** | **'+bytes(total)+'** | **100%** |'].join('\n')
}

function update(check) {
  const path=resolve(root,'README.md')
  const text=readFileSync(path,'utf8')
  const start='<!-- languages:start -->',end='<!-- languages:end -->'
  const before=text.split(start),after=text.split(end)
  if(before.length!==2 || after.length!==2 || !before[1].includes(end))
    throw Error('Marcadores inválidos na seção de linguagens.')
  const eol=text.includes('\r\n')?'\r\n':'\n'
  const next=before[0]+start+eol+table().replaceAll('\n',eol)+eol+end+after[1]
  if(text===next)return
  if(check)throw Error('Tabela desatualizada. Execute node scripts/languages.mjs --write.')
  writeFileSync(path,next)
}

try {
  const [mode,...refs]=process.argv.slice(2)
  if(mode===undefined)console.log(table())
  else if((mode==='--write' || mode==='--check') && !refs.length)update(mode==='--check')
  else if(mode==='--compare' && refs.length>=1 && refs.length<=2 && refs.every(Boolean)){
    for(const ref of [refs[0],refs[1]])console.log((ref??'Índice Git')+'\n'+table(ref))
  } else throw Error('Use node scripts/languages.mjs [--write | --check | --compare REF [REF]].')
} catch(error) {
  if('status' in error)console.error('Falha no Git. Confira o índice e as referências fornecidas.')
  else if(error.path)console.error('Falha de acesso ao arquivo.',error.code)
  else console.error(error.message)
  process.exitCode=1
}
