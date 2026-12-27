// After building lume-search and lume-logic, reuse Cargo's locked, offline package sources.
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const target = 'wasm32-wasip1'
const cwd = import.meta.dirname
function dependencies(manifest, target) {
  const { packages, resolve } = JSON.parse(execFileSync(process.env.CARGO || 'cargo', [
    'metadata', '--manifest-path', manifest, '--format-version', '1', '--locked', '--offline', '--filter-platform', target,
  ], { cwd, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }))

  // Follow only normal target dependencies. Build tools and proc macros run on the host.
  const nodes = new Map(resolve.nodes.map(n => [n.id, n]))
  const byId = new Map(packages.map(p => [p.id, p]))
  const ids = new Set([resolve.root])
  for (const id of ids) {
    for (const dep of nodes.get(id).deps) {
      if (dep.dep_kinds.some(k => k.kind === null) &&
          !byId.get(dep.pkg).targets.some(t => t.kind.includes('proc-macro'))) ids.add(dep.pkg)
    }
  }
  ids.delete(resolve.root)
  return [...ids].sort().map(id => byId.get(id))
}
const crates = [...new Map([
  ...dependencies('Cargo.toml', target),
  ...dependencies('logic/Cargo.toml', 'wasm32-unknown-unknown'),
].map(p => [p.id, p])).values()]
const read = (p, file) => readFileSync(join(dirname(p.manifest_path), file), 'utf8')
  .replaceAll('\r\n', '\n').replace(/[ \t]+$/gm, '').trimEnd()
const compact = text => text.replace(/\s+/g, ' ').trim()
const tantivy = crates.find(p => p.name === 'tantivy')
const apache = read(crates.find(p => p.name === 'datasketches'), 'LICENSE')
const terms = text => compact(text.split('END OF TERMS AND CONDITIONS')[0])

const sections = new Map()
function include(title, body, label) {
  const key = title + '\n' + compact(body)
  if (!sections.has(key)) sections.set(key, { title, body, labels: [] })
  sections.get(key).labels.push(label)
}

for (const p of crates) {
  const label = p.name + ' ' + p.version
  const files = readdirSync(dirname(p.manifest_path))
  const options = (p.license ?? '').split(/ OR |\s*\/\s*/)
  const mit = ['LICENSE-MIT', 'MIT-LICENSE.txt', 'LICENSE'].find(f => files.includes(f))
  if ((options.includes('MIT') || p.name === 'unicode-ident') && (mit || p.repository === tantivy.repository)) {
    // Several subcrates of the Tantivy repository share its top-level license.
    const license = mit ? read(p, mit) : read(tantivy, 'LICENSE')
    const start = license.indexOf('Permission is hereby granted')
    if (start < 0) throw Error('Review MIT terms for ' + label)
    const credit = license.slice(0, start).replace(/^(The MIT License \(MIT\)|MIT License)\n/, '').trim()
    include('MIT', license.slice(start), credit ? label + '\n  ' + credit.replaceAll('\n', '\n  ') : label)
  } else if (options.includes('Apache-2.0')) {
    // htmlescape 0.3.1 declares Apache-2.0 in Cargo.toml but ships no license file.
    const license = label === 'htmlescape 0.3.1' ? apache : read(p, 'LICENSE')
    if (terms(license) !== terms(apache)) throw Error('Review Apache terms for ' + label)
    const credit = license.match(/^\s*Copyright (?!\[yyyy\]).+$/m)?.[0].trim()
    include('Apache-2.0', apache, credit ? label + '\n  ' + credit : label)
  } else if (p.license === 'Zlib') {
    include('Zlib', read(p, 'LICENSE'), label)
  } else throw Error('Review license for ' + label + ' (' + p.license + ')')

  // crossbeam-channel's LICENSE-THIRD-PARTY covers only its examples and tests.
  for (const f of ['NOTICE', 'AUTHORS', 'COPYRIGHT']) {
    if (files.includes(f)) include(f, read(p, f), label)
  }
  if (p.name === 'unicode-ident') include('Unicode', read(p, 'LICENSE-UNICODE'), label)
  if (p.name === 'regex-syntax') include('Unicode', read(p, 'src/unicode_tables/LICENSE-UNICODE'), label)
}

const output = [
  'Lume — Bibliotecas Rust da busca local e do histórico (' + target + ' e wasm32-unknown-unknown)',
  'Gerado por node native/notices.mjs a partir de native/Cargo.lock e native/logic/Cargo.lock.\n' +
    'Para cada pacote, consta uma das licenças oferecidas. Textos iguais aparecem uma vez.',
  ...[...sections.values()].map(({ title, body, labels }) =>
    '== ' + title + ' ==\n\n' + labels.map(label => '- ' + label).sort().join('\n') + '\n\n' + body),
].join('\n\n') + '\n'
const file = join(cwd, 'THIRD_PARTY.txt')
if (process.argv.includes('--check')) {
  if (readFileSync(file, 'utf8') !== output) throw Error('Regenerate with node native/notices.mjs')
} else writeFileSync(file, output)
console.log('native/THIRD_PARTY.txt', crates.length, 'crates,', Buffer.byteLength(output), 'bytes')
