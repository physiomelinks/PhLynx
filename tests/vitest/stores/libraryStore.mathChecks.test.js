import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ check: vi.fn() }))
vi.mock('../../../src/services/math/mathCheckClient', () => ({ checkMathInBackground: mocks.check }))

import { useLibraryStore } from '../../../src/stores/libraryStore.js'

const MATH_REF = 'cell.cellml:soma'
const MATH = '<model name="m"><component name="soma"/></model>'

describe('libraryStore math checks', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    mocks.check.mockReset()
  })

  it('checks a math again after a load replaces the library while its first check was running', () => {
    mocks.check.mockReturnValue(new Promise(() => {}))
    const library = useLibraryStore()
    library.addMath(MATH_REF, MATH)
    library.getMathCheck(MATH_REF)
    library.getMathCheck(MATH_REF)
    expect(mocks.check).toHaveBeenCalledTimes(1)

    library.loadState({ availableMath: [[MATH_REF, MATH]] })
    library.getMathCheck(MATH_REF)
    expect(mocks.check).toHaveBeenCalledTimes(2)
  })
})
