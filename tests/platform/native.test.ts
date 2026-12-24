import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as modules from '../../native/modules.ts'
import { hasSelection, rankByScore, speedStats } from '../../src/platform/native.ts'

function checkSpeed(stats: typeof speedStats) {
  for (const count of [1, 2, 3, 4, 10, 101, 3600, 3601, 3602]) {
    const bins = Array.from({ length: count }, (_, i) => i % 3 ? (i * 947) % 401 : 0)
    const rates = bins.map(n => n / 3.5).sort((a, b) => a - b)
    assert.deepEqual(stats(Object.freeze(bins)), {
      median: (rates[Math.floor(count / 2)] + rates[Math.floor((count - 1) / 2)]) / 2,
      peak: rates[count - 1],
    })
  }
  assert.deepEqual(stats([0, 0, 0]), { median: 0, peak: 0 })
  assert.deepEqual(stats([35, 70, 0, 105]), { median: 15, peak: 30 })
}

function checkMask(testMask: typeof hasSelection) {
  const data=new Uint8ClampedArray(65540).fill(255)
  data[0]=0
  assert.equal(testMask(data),false)
  data[data.length-1]=254
  assert.equal(testMask(data),true)
  assert.equal(testMask(new Uint8ClampedArray()),false)
  assert.throws(()=>testMask(data.subarray(1)))
}

function checkRanking(rank: typeof rankByScore) {
  const previous = rank(Uint8Array.of(3, 0, 3, 1, 3, 0))
  for (const count of [0, 1, 20, 257, 65_536, 65_537]) {
    const scores = Uint8Array.from({ length: count }, (_, i) => i * 71 % 256)
    const expected = Array.from(scores.keys()).sort((a, b) => scores[b] - scores[a] || b - a)
    assert.deepEqual([...rank(scores)], expected)
  }
  assert.deepEqual([...previous], [4, 2, 0, 3, 5, 1])
}

test('C++ e Rust carregam uma vez, preservam os cálculos e aceitam excedentes via TypeScript', t => {
  const instances = t.mock.method(WebAssembly, 'Instance')
  checkSpeed(speedStats)
  checkRanking(rankByScore)
  checkMask(hasSelection)
  assert.equal(instances.mock.callCount(), 2)
})

test('Módulos não dependem de imports e recusam acesso além da área reservada', () => {
  for (const encoded of Object.values(modules)) {
    const module = new WebAssembly.Module(Buffer.from(encoded, 'base64'))
    assert.deepEqual(WebAssembly.Module.imports(module), [])
    const { run, capacity } = new WebAssembly.Instance(module).exports
    assert.ok(typeof run === 'function' && typeof capacity === 'function')
    assert.equal(run(capacity()), 1)
    assert.equal(run(capacity() + 1), 0)
    assert.equal(run(-1), 0)
  }
})

test('Bloqueio de WebAssembly mantém a ordenação e a medição sem insistir na compilação', async t => {
  const blocked = t.mock.method(WebAssembly, 'Module', function () {
    throw new WebAssembly.CompileError('blocked')
  })
  const path = '../../src/platform/native.ts?blocked'
  const fallback: typeof import('../../src/platform/native.ts') = await import(path)
  checkMask(fallback.hasSelection)
  checkSpeed(fallback.speedStats)
  checkRanking(fallback.rankByScore)
  assert.equal(blocked.mock.callCount(), 2)
})
