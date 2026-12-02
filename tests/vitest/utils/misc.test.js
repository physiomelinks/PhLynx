import { describe, expect, it } from 'vitest'
import { clamp, isSame } from '../../../src/utils/misc.js'

describe('clamp', () => {
  it('keeps a value inside the range and moves one outside to the nearer end', () => {
    expect(clamp(5, 0, 10)).toBe(5)
    expect(clamp(-1, 0, 10)).toBe(0)
    expect(clamp(11, 0, 10)).toBe(10)
  })
})

describe('isSame', () => {
  it('compares values by their JSON', () => {
    expect(isSame({ a: [1, 2] }, { a: [1, 2] })).toBe(true)
    expect(isSame({ a: 1, b: 2 }, { b: 2, a: 1 })).toBe(false)
    expect(isSame(null, undefined)).toBe(false)
    expect(isSame(undefined, undefined)).toBe(true)
  })
})
