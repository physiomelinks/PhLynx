// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clamp, isSame, namedOrOnly, readFileAsArrayBuffer, readFileAsText } from '../../../src/utils/misc.js'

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

describe('reading files', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('reads a file as text and as bytes', async () => {
    const file = new File(['abc'], 'a.txt')
    expect(await readFileAsText(file)).toBe('abc')
    expect(new Uint8Array(await readFileAsArrayBuffer(file))).toEqual(new Uint8Array([97, 98, 99]))
  })

  it('rejects when the file cannot be read, rather than waiting for ever', async () => {
    vi.stubGlobal(
      'FileReader',
      class {
        readAsText() {
          queueMicrotask(() => this.onerror())
        }
        readAsArrayBuffer() {
          queueMicrotask(() => this.onerror())
        }
      }
    )
    const file = new File(['abc'], 'a.txt')
    await expect(readFileAsText(file)).rejects.toThrow('Failed to read a.txt')
    await expect(readFileAsArrayBuffer(file)).rejects.toThrow('Failed to read a.txt')
  })
})

describe('namedOrOnly', () => {
  const a = { name: 'a' }
  const b = { name: 'b' }

  it('finds the named item', () => {
    expect(namedOrOnly([a, b], 'b')).toBe(b)
    expect(namedOrOnly([a, b], 'c')).toBeUndefined()
  })

  it('takes the only item when no name is given, and none from several', () => {
    expect(namedOrOnly([a])).toBe(a)
    expect(namedOrOnly([a, b])).toBeFalsy()
    expect(namedOrOnly([])).toBeFalsy()
  })
})
