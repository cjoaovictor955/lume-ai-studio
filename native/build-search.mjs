import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

const root = import.meta.dirname
const home = resolve(process.env.CARGO_HOME || join(homedir(), '.cargo'))
const output = execFileSync(process.env.CARGO || 'cargo', [
  'build', '--locked', '--release', '--target', 'wasm32-wasip1', '--message-format=json-render-diagnostics',
], {
  cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
  env: {
    ...process.env,
    CARGO_HOME: home,
    CARGO_TARGET_DIR: resolve(process.env.CARGO_TARGET_DIR || join(root, '..', '.cache', 'cargo')),
    // Avoid shipping machine-specific paths inside dependency panic messages.
    CARGO_ENCODED_RUSTFLAGS: '--remap-path-prefix=' + home + '=registry',
  },
})
const artifact = output.trim().split('\n').map(line => JSON.parse(line))
  .find(event => event.reason === 'compiler-artifact' && event.target.name === 'lume_search')
const path = artifact?.filenames.find(name => name.endsWith('.wasm'))
if (!path) throw Error('Cargo did not produce a search module')
const bytes = readFileSync(path)
const module = new WebAssembly.Module(bytes)
const wasi = new Set(['random_get', 'clock_time_get', 'environ_get', 'environ_sizes_get',
  'fd_write', 'poll_oneoff', 'proc_exit', 'sched_yield'])
for (const entry of WebAssembly.Module.imports(module)) {
  if (entry.module !== 'wasi_snapshot_preview1' || entry.kind !== 'function' || !wasi.has(entry.name)) {
    throw Error('Unexpected Wasm import ' + entry.module + '.' + entry.name)
  }
}
const destination = join(root, 'search.wasm')
if (process.argv.includes('--check')) {
  if (!bytes.equals(readFileSync(destination))) throw Error('Regenerate native/search.wasm')
} else writeFileSync(destination, bytes)
console.log('search.wasm', bytes.length, 'bytes')
