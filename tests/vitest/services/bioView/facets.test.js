import { describe, expect, it } from 'vitest'

import { FACETS, LATERAL_SIDES } from '../../../../src/services/bioView/facets.js'

describe('facets', () => {
  it('names the facets of an epithelial cell and the sides of its lateral facet', () => {
    expect(FACETS).toEqual(['apical', 'lateral', 'basolateral'])
    expect(LATERAL_SIDES).toEqual(['left', 'right'])
    expect(Object.isFrozen(FACETS) && Object.isFrozen(LATERAL_SIDES)).toBe(true)
  })
})
