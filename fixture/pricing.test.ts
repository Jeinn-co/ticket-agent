import assert from 'node:assert/strict'
import test from 'node:test'
import { extensionFee } from './pricing.ts'

test('no discount', () => {
  assert.equal(extensionFee(2, 1), 800)
})

test('reaches discount', () => {
  // 8 天 5760，扣掉已付的 5 天 4000
  assert.equal(extensionFee(5, 3), 1760)
})
