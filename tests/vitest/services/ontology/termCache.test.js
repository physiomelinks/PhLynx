import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createMemoryStorage } from '../../helpers/memoryStorage.js'
import { displayLabel } from '../../../../src/services/annotations/labels.js'
import {
  LABEL_TTL_MS,
  MAX_LABELS,
  SEARCH_TTL_MS,
  TERM_LABELS_KEY,
  createCachedLabelSource,
  flushTermLabels,
  ensureCachedLabelSource,
  getCachedSearch,
  getCachedTerm,
  isObsoleteTerm,
  labelRevision,
  lookUpMissingLabels,
  rememberTerms,
  resetTermCache,
  setCachedSearch,
} from '../../../../src/services/ontology/termCache.js'

beforeEach(() => {
  vi.stubGlobal('localStorage', createMemoryStorage())
  resetTermCache()
})
afterEach(() => vi.unstubAllGlobals())

describe('search cache', () => {
  it('returns a search while fresh and forgets it after ten minutes', () => {
    setCachedSearch('q', [1], 0)
    expect(getCachedSearch('q', SEARCH_TTL_MS)).toEqual([1])
    expect(getCachedSearch('q', SEARCH_TTL_MS + 1)).toBeUndefined()
  })
})

describe('term labels', () => {
  it('stores labels by CURIE in localStorage and reads them back', () => {
    const storage = createMemoryStorage()
    vi.stubGlobal('localStorage', storage)
    rememberTerms([{ curie: 'CHEBI:1', label: 'one', isObsolete: true }], 100)
    flushTermLabels()
    expect(JSON.parse(storage.store.get(TERM_LABELS_KEY))['CHEBI:1']).toMatchObject({ label: 'one', isObsolete: true })

    resetTermCache()
    expect(getCachedTerm('http://purl.obolibrary.org/obo/CHEBI_1', 200)).toEqual({ label: 'one', isObsolete: true })
  })

  it('drops labels older than thirty days', () => {
    vi.stubGlobal('localStorage', createMemoryStorage())
    rememberTerms([{ curie: 'CHEBI:1', label: 'one' }], 0)
    expect(getCachedTerm('CHEBI:1', LABEL_TTL_MS + 1)).toBeUndefined()
  })

  it('keeps only the newest labels past the cap', () => {
    vi.stubGlobal('localStorage', createMemoryStorage())
    const terms = Array.from({ length: MAX_LABELS + 5 }, (_, i) => ({ curie: `CHEBI:${i}`, label: `t${i}` }))
    rememberTerms(terms)
    expect(getCachedTerm('CHEBI:0')).toBeUndefined()
    expect(getCachedTerm(`CHEBI:${MAX_LABELS + 4}`)).toMatchObject({ label: `t${MAX_LABELS + 4}` })
  })

  it('works in memory when localStorage throws on every access', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('blocked')
      },
    })
    expect(() => rememberTerms([{ curie: 'GO:1', label: 'thing' }])).not.toThrow()
    expect(getCachedTerm('GO:1')).toMatchObject({ label: 'thing' })
  })

  it('ignores a corrupt store', () => {
    const storage = createMemoryStorage()
    storage.store.set(TERM_LABELS_KEY, '{not json')
    vi.stubGlobal('localStorage', storage)
    expect(getCachedTerm('CHEBI:1')).toBeUndefined()
  })

  it('bumps the label revision only when a label changes, and reports obsolete terms', async () => {
    const before = labelRevision.value
    rememberTerms([{ curie: 'CHEBI:2', label: 'two', isObsolete: true }])
    expect(isObsoleteTerm('CHEBI:2')).toBe(true)
    await Promise.resolve()
    rememberTerms([{ curie: 'CHEBI:2', label: 'two', isObsolete: true }])
    await Promise.resolve()
    expect(labelRevision.value).toBe(before + 1)
  })

  it('writes and announces labels learned together once', async () => {
    vi.useFakeTimers()
    const storage = createMemoryStorage()
    const setItem = vi.spyOn(storage, 'setItem')
    vi.stubGlobal('localStorage', storage)
    const before = labelRevision.value
    for (let i = 0; i < 5; i++) rememberTerms([{ curie: `CHEBI:${10 + i}`, label: `t${i}` }])
    // Known at once, before any write.
    expect(getCachedTerm('CHEBI:14')).toMatchObject({ label: 't4' })
    await Promise.resolve()
    expect(labelRevision.value).toBe(before + 1)
    expect(setItem).not.toHaveBeenCalled()
    vi.runAllTimers()
    expect(setItem).toHaveBeenCalledTimes(1)
    expect(Object.keys(JSON.parse(storage.store.get(TERM_LABELS_KEY)))).toHaveLength(5)
    vi.useRealTimers()
  })
})

describe('cached label source', () => {
  it('labels terms the tables lack, after the built-in tables', () => {
    ensureCachedLabelSource()
    ensureCachedLabelSource()
    rememberTerms([
      { curie: 'CHEBI:29101', label: 'sodium(1+)' },
      { curie: 'CHEBI:9999999', label: 'remote species' },
    ])
    expect(displayLabel('CHEBI:29101')).toBe('Na⁺')
    expect(displayLabel('CHEBI:9999999')).toBe('remote species')
    expect(createCachedLabelSource().labelFor('CHEBI:9999999')).toBe('remote species')
  })

  it('looks up a label it lacks once, and shows it once found', async () => {
    const lookup = vi.fn(async (curie) => rememberTerms([{ curie, label: 'glycogen' }]))
    lookUpMissingLabels(lookup)
    expect(displayLabel('CHEBI:28087')).toBe('CHEBI:28087')
    expect(displayLabel('CHEBI:28087')).toBe('CHEBI:28087')
    await Promise.resolve()
    await Promise.resolve()
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(lookup).toHaveBeenCalledWith('CHEBI:28087')
    expect(displayLabel('CHEBI:28087')).toBe('glycogen')
    // A term the built-in tables label is never asked for.
    displayLabel('CHEBI:29101')
    await Promise.resolve()
    expect(lookup).toHaveBeenCalledTimes(1)
  })

  it('asks once for a term it can’t find, and carries on', async () => {
    const lookup = vi.fn(async () => {
      throw new Error('offline')
    })
    lookUpMissingLabels(lookup)
    expect(displayLabel('CHEBI:28087')).toBe('CHEBI:28087')
    await Promise.resolve()
    displayLabel('CHEBI:28087')
    await Promise.resolve()
    expect(lookup).toHaveBeenCalledTimes(1)
  })
})
