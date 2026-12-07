import { describe, expect, it, vi } from 'vitest'

import { combineLibraries, prepareUnitsChange } from '../../../../src/services/instanceSave/libraryChanges.js'

/** A library store holding units files, as prepareUnitsChange reads and writes them. */
function unitsStore(files = []) {
  const store = {
    availableUnits: [...files],
    addUnitsFile: ({ componentFile, model }) => {
      const found = store.availableUnits.find((file) => file.componentFile === componentFile)
      if (found) found.model = model
      else store.availableUnits.push({ componentFile, model })
    },
    removeUnitsFile: (componentFile) => {
      store.availableUnits = store.availableUnits.filter((file) => file.componentFile !== componentFile)
    },
  }
  return store
}

describe('combineLibraries', () => {
  it('combines the changed libraries, and is nothing when none changed', () => {
    expect(combineLibraries([null, null])).toBeNull()
    const a = { isAt: vi.fn(() => true), restore: vi.fn() }
    const b = { isAt: vi.fn(() => false), restore: vi.fn() }
    const both = combineLibraries([a, null, b])
    expect(both.isAt('before')).toBe(false)
    both.restore('after')
    expect(a.restore).toHaveBeenCalledWith('after')
    expect(b.restore).toHaveBeenCalledWith('after')
  })
})

describe('prepareUnitsChange', () => {
  it('makes no change for a save that writes no units', () => {
    expect(prepareUnitsChange({ libraryStore: unitsStore() }, { units: null })).toBeNull()
  })

  it('puts a replaced units file back on undo, and the new one on redo', () => {
    const libraryStore = unitsStore([{ componentFile: 'units.cellml', model: 'old' }])
    const change = prepareUnitsChange({ libraryStore }, { units: { componentFile: 'units.cellml' } })
    libraryStore.addUnitsFile({ componentFile: 'units.cellml', model: 'new' })
    change.captureAfter()
    expect(change.library.isAt('after')).toBe(true)
    change.library.restore('before')
    expect(libraryStore.availableUnits).toEqual([{ componentFile: 'units.cellml', model: 'old' }])
    expect(change.library.isAt('before')).toBe(true)
    change.library.restore('after')
    expect(libraryStore.availableUnits[0].model).toBe('new')
  })

  it('removes a units file the save added, on undo', () => {
    const libraryStore = unitsStore()
    const change = prepareUnitsChange({ libraryStore }, { units: { componentFile: 'added.cellml' } })
    libraryStore.addUnitsFile({ componentFile: 'added.cellml', model: 'm' })
    change.captureAfter()
    change.library.restore('before')
    expect(libraryStore.availableUnits).toEqual([])
  })
})
