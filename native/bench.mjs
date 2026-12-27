import assert from 'node:assert/strict'
import { cpus } from 'node:os'
import { rankByScore, speedStats } from '../src/platform/native.ts'

// Baselines from textMeter.finish() and rank() before the Wasm migration.
function originalSpeed(bins) {
  const rates = bins.map(chars => chars / 3.5).sort((a, b) => a - b)
  const median = (rates[Math.floor(rates.length / 2)] + rates[Math.floor((rates.length - 1) / 2)]) / 2
  return { median, peak: rates[rates.length - 1] }
}

function originalOrder(scores) {
  const groups = Array.from({ length: 21 }, () => [])
  for (let i = scores.length - 1; i >= 0; i--) groups[scores[i]].push(i)
  return groups.reverse().flat()
}

function nativeOrder(scores) {
  const input = new Uint8Array(scores.length)
  for (let i = scores.length - 1; i >= 0; i--) input[i] = scores[i]
  return rankByScore(input)
}

function measure(fn, iterations) {
  let sum = 0
  const start = performance.now()
  for (let i = 0; i < iterations; i++) sum += fn()
  const elapsed = performance.now() - start
  assert.ok(Number.isFinite(sum))
  return elapsed * 1000 / iterations
}

function compare(label, iterations, baseline, native) {
  const samples = [[], []]
  const functions = [baseline, native]
  for (let round = 0; round < 45; round++) {
    for (const index of [round % 2, 1 - round % 2]) {
      const value = measure(functions[index], iterations)
      if (round >= 5) samples[index].push(value)
    }
  }
  console.log(label, ...samples.map(values => {
    values.sort((a, b) => a - b)
    return values[19].toFixed(3) + '/' + values[37].toFixed(3)
  }))
}

console.log(process.version, process.platform, process.arch, cpus()[0].model)
console.log('First call (µs), speed / rank',
  measure(() => speedStats([35, 70, 0, 105]).median, 1).toFixed(2),
  measure(() => nativeOrder([0, 1, 2, 1])[0], 1).toFixed(2))
console.log('p50/p95 of batch means (µs/call), original / Wasm')
for (const size of [4, 60, 3601]) {
  const bins = Array.from({ length: size }, (_, i) => i % 3 ? (i * 947) % 401 : 0)
  assert.deepEqual(speedStats(bins), originalSpeed(bins))
  compare('speed ' + size, Math.ceil(12000 / size), () => originalSpeed(bins).median, () => speedStats(bins).median)
}
for (const size of [20, 240, 10000]) {
  const scores = Array.from({ length: size }, (_, i) => i * 71 % 21)
  assert.deepEqual([...nativeOrder(scores)], originalOrder(scores))
  compare('order ' + size, Math.ceil(30000 / size), () => originalOrder(scores)[0], () => nativeOrder(scores)[0])
}
