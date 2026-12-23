import { createPinia, setActivePinia } from 'pinia'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { useLibraryStore } from '../../../src/stores/libraryStore.js'
import { UNITS, decay } from '../fixtures/mathCheck.js'
import { ensureLibCellmlReady } from '../helpers/libcellml-bootstrap.js'

describe('libraryStore.getMathCheck', () => {
  let store
  // Asks for the check until it lands, as a node's computed would when the result arrives.
  const checked = (expected) => vi.waitFor(() => expect(store.getMathCheck('file:decay')).toMatchObject(expected))

  beforeAll(async () => {
    await ensureLibCellmlReady()
  }, 120000)

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useLibraryStore()
  })

  it('finds nothing until the background check lands', () => {
    store.addMath('file:decay', decay('second'))
    expect(store.getMathCheck('file:decay')).toEqual({ invalid: [], imbalances: [] })
  })

  it('checks again when the math changes', async () => {
    store.addUnitsFile({ componentFile: 'units.cellml', model: UNITS })
    store.addMath('file:decay', decay('second'))
    await checked({ imbalances: [expect.any(String)] })

    store.addMath('file:decay', decay('per_second'))
    await checked({ invalid: [], imbalances: [] })
  })

  it('drops a check of math edited while it ran, and checks the new math', async () => {
    store.addUnitsFile({ componentFile: 'units.cellml', model: UNITS })
    store.addMath('file:decay', decay('per_second'))
    store.getMathCheck('file:decay') // checking the balanced math
    store.addMath('file:decay', decay('second'))

    // Without asking again, as a node whose math changed under it wouldn't.
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(store.getMathCheck('file:decay').imbalances).toHaveLength(1)
  })

  it('checks again when the units change', async () => {
    store.addMath('file:decay', decay('per_second'))
    await checked({ invalid: [expect.stringContaining("'per_second'")], imbalances: [] })

    store.addUnitsFile({ componentFile: 'units.cellml', model: UNITS.replace('exponent="-1"', 'exponent="1"') })
    await checked({ invalid: [], imbalances: [expect.any(String)] })
  })
})
