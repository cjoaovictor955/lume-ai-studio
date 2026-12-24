import { test } from 'node:test'
import assert from 'node:assert/strict'
import { seal, unseal } from '../../src/account/vault.ts'

test('Chave fictícia sobrevive à clonagem estruturada sem exportar a chave de criptografia', async () => {
  const fake = 'fixture-only-test'
  const entry = structuredClone(await seal('openai', fake))
  assert.equal(entry.secret.extractable, false)
  assert.notEqual(new TextDecoder().decode(entry.ciphertext), fake)
  assert.equal(await unseal('openai', entry), fake)
  await assert.rejects(unseal('gemini', entry))
  new Uint8Array(entry.ciphertext)[0] ^= 1
  await assert.rejects(unseal('openai', entry))
})
