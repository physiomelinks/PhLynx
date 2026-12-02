// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readJson, readStored, removeStored, writeJson, writeStored } from '../../../src/utils/storage.js'

describe('storage', () => {
  beforeEach(() => window.localStorage.clear())
  afterEach(() => vi.restoreAllMocks())

  it('reads back what it stores, as a string', () => {
    expect(writeStored('k', 12)).toBe(true)
    expect(readStored('k')).toBe('12')
    expect(readStored('k', null, Number)).toBe(12)
  })

  it('gives the fallback when nothing is stored', () => {
    expect(readStored('missing')).toBeNull()
    expect(readStored('missing', 'x')).toBe('x')
    expect(readJson('missing', [])).toEqual([])
  })

  it('reads and writes JSON', () => {
    expect(writeJson('k', { a: [1, 2] })).toBe(true)
    expect(window.localStorage.getItem('k')).toBe('{"a":[1,2]}')
    expect(readJson('k')).toEqual({ a: [1, 2] })
  })

  it('gives the fallback for unreadable JSON', () => {
    window.localStorage.setItem('k', '{not json')
    expect(readJson('k', 'fallback')).toBe('fallback')
  })

  it('returns what JSON holds, even null', () => {
    window.localStorage.setItem('k', 'null')
    expect(readJson('k', [])).toBeNull()
  })

  it('removes a value', () => {
    writeStored('k', 'v')
    removeStored('k')
    expect(readStored('k')).toBeNull()
  })

  it('never throws when storage is blocked', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(readStored('k', 'fallback')).toBe('fallback')
    expect(readJson('k', [])).toEqual([])
    expect(writeStored('k', 'v')).toBe(false)
    expect(writeJson('k', {})).toBe(false)
    expect(() => removeStored('k')).not.toThrow()
  })

  it('says a value was not stored when storage is full', () => {
    const full = () => {
      throw new Error('full')
    }
    vi.spyOn(window, 'localStorage', 'get').mockReturnValue({ getItem: () => null, setItem: full, removeItem: full })
    expect(writeStored('k', 'v')).toBe(false)
    expect(writeJson('k', {})).toBe(false)
  })

  it('does not write a value JSON cannot hold', () => {
    const cyclic = {}
    cyclic.self = cyclic
    expect(writeJson('k', cyclic)).toBe(false)
    expect(readStored('k')).toBeNull()
  })
})
