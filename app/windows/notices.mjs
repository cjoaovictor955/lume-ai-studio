// After a locked Windows build, use only the locally cached package sources.
import {execFileSync} from 'node:child_process'
import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'

const target='x86_64-pc-windows-msvc'
const cwd=import.meta.dirname
const cargo=(...args)=>execFileSync(process.env.CARGO || 'cargo',[
  ...args,'--locked','--offline','--features','webview','--manifest-path',join(cwd,'Cargo.toml')
],{cwd,encoding:'utf8',maxBuffer:32*1024*1024})
const {packages,resolve}=JSON.parse(cargo('metadata','--format-version','1','--filter-platform',target))
// Metadata also includes optional dependencies activated for other platforms.
// Ask Cargo for the actual normal Windows tree without host proc macros.
const tree=cargo('tree','--target',target,'--edges','normal,no-proc-macro','--prefix','none','--format','{p}')
const keys=new Set(tree.trim().split(/\r?\n/).map(line=>line.split(' ').slice(0,2).join(' ')))
const crates=[]
for(const key of [...keys].sort()){
  const matches=packages.filter(p=>p.name+' v'+p.version===key)
  if(matches.length!==1)throw Error('Unmatched or ambiguous Cargo dependency')
  if(matches[0].id!==resolve.root)crates.push(matches[0])
}
const read=(p,file)=>readFileSync(join(dirname(p.manifest_path),file),'utf8')
  .replaceAll('\r\n','\n').replace(/[ \t]+$/gm,'').trim()
const shared=(name,file)=>read(crates.find(p=>p.name===name),file)
const sections=new Map()
function include(title,body,label){
  if(!body || body.includes('\uFFFD'))throw Error('Review '+title+' for '+label)
  const key=title+'\n'+body.replace(/\s+/g,' ')
  if(!sections.has(key))sections.set(key,{title,body,labels:[]})
  sections.get(key).labels.push(label)
}

// These exact versions declare Apache-2.0 as an option but omit the file
// from their crates.io packages. Recheck the choice on any version change.
const sharedApache=new Set(['accesskit 0.24.1','accesskit_consumer 0.38.0','accesskit_windows 0.34.0',
  'lyon_geom 1.0.20','lyon_path 1.0.19','profiling 1.0.18','svg_fmt 0.4.5'])
const apache=shared('ryu','LICENSE-APACHE')
const mit=shared('zmij','LICENSE-MIT')
// The Taffy archive excludes this file. SeaHash declares MIT in Cargo.toml
// and only identifies authors, including in the upstream 94b632ae tree.
// https://github.com/DioxusLabs/taffy/blob/d0ab9cf7344d702d2d24774d31e5237bde989c14/LICENSE
const mitCredits=new Map([
  ['taffy 0.16.1','Copyright (c) 2018 Visly Inc.\nCopyright (c) 2026 Taffy Authors'],
  ['seahash 4.1.0','Autores indicados no Cargo.toml do SeaHash — ticki e Tom Almeida']
])
// AccessKit references LICENSE.chromium in its Rust sources. Reuse the same
// BSD terms as tiny-skia with the original attribution and nonendorsement name.
// https://github.com/AccessKit/accesskit/blob/a55d3e1a18bb9ef0e4bccc9083fb13c3e0ad8969/LICENSE.chromium
const bsd=shared('tiny-skia','LICENSE')
if(!bsd.includes('Redistribution and use') || !bsd.includes('name of the copyright holder'))
  throw Error('Review AccessKit BSD terms')
const chromium='Copyright 2015 The Chromium Authors. All rights reserved.\n\n'+
  bsd.slice(bsd.indexOf('Redistribution and use')).replace('name of the copyright holder','name of Google Inc.')

for(const p of crates){
  const label=p.name+' '+p.version
  const files=readdirSync(dirname(p.manifest_path))
  const options=(p.license??'').replace(/[()]/g,'').split(/ OR | AND |\s*\/\s*/)
  const file=files.find(f=>/^licen[cs]e-mit(\.md|\.txt)?$/i.test(f)) ??
    files.find(f=>/^licen[cs]e(\.md|\.txt)?$/i.test(f))
  if(options.includes('Apache-2.0') && sharedApache.has(label)){
    include('Apache-2.0',apache,label)
    if(p.name.startsWith('accesskit')){
      const credits=new Set()
      for(const source of readdirSync(join(dirname(p.manifest_path),'src'),{recursive:true})){
        if(!source.endsWith('.rs'))continue
        for(const match of read(p,join('src',source)).matchAll(/^\/\/ (Copyright .+)$/gm))credits.add(match[1])
      }
      include('AccessKit',[...credits].sort().join('\n'),label)
      include('BSD-3-Clause — Chromium',chromium,label)
    }
  }else if(options.includes('MIT')){
    const body=mitCredits.has(label)?mitCredits.get(label)+'\n\n'+mit:file && read(p,file)
    const start=body?.indexOf('Permission is hereby granted')??-1
    if(start<0 || !/to deal.*?without restriction/is.test(body))throw Error('Review MIT license for '+label)
    const credit=body.slice(0,start).replace(/^(The MIT License \(MIT\)|MIT License)\n/,'').trim()
    include('MIT',body.slice(start),credit?label+'\n  '+credit.replaceAll('\n','\n  '):label)
  }else if(options.includes('BSD-3-Clause') || p.license==='BSD-2-Clause'){
    include(options[0],read(p,file??'LICENSE-BSD-3-Clause'),label)
  }else if(p.license==='Unicode-3.0' || p.license==='Zlib'){
    include(p.license,read(p,'LICENSE'),label)
  }else if(options.includes('Apache-2.0') && files.includes('LICENSE-APACHE')){
    const body=read(p,'LICENSE-APACHE')
    if(!body.includes('END OF TERMS AND CONDITIONS'))throw Error('Incomplete Apache license for '+label)
    include('Apache-2.0',body,label)
  }else if(options.includes('CC0-1.0') && file){
    include('CC0-1.0',read(p,file),label)
  }else throw Error('Review license for '+label+' ('+p.license+')')
  if(p.license.includes(' AND ')){
    if(p.license!=='(MIT OR Apache-2.0) AND Unicode-3.0')throw Error('Review additional terms for '+label)
    include('Unicode-3.0',read(p,'LICENSE-UNICODE'),label)
  }
  if(p.name==='regex-syntax')include('Unicode',read(p,'src/unicode_tables/LICENSE-UNICODE'),label)
  for(const extra of files.filter(f=>/^(NOTICE|AUTHORS|COPYRIGHT|COPYING|PATENTS|LICENSE-THIRD-PARTY)(\..*)?$/i.test(f)))
    include(extra,read(p,extra),label)
}

const output=[
  'Lume — Bibliotecas Rust do aplicativo para Windows ('+target+')',
  'Gerado por node app/windows/notices.mjs a partir de app/windows/Cargo.lock.\n'+
    'Para cada pacote, consta uma das licenças oferecidas e os avisos adicionais. Textos iguais aparecem uma vez.',
  ...[...sections.values()].map(({title,body,labels})=>
    '== '+title+' ==\n\n'+labels.sort().map(label=>'- '+label).join('\n')+'\n\n'+body)
].join('\n\n').replace(/[ \t]+$/gm,'')+'\n'
const file=join(cwd,'THIRD_PARTY.txt')
if(process.argv.includes('--check')){
  if(readFileSync(file,'utf8')!==output)throw Error('Regenerate with node app/windows/notices.mjs')
}else writeFileSync(file,output)
console.log('app/windows/THIRD_PARTY.txt',crates.length,'crates,',Buffer.byteLength(output),'bytes')
