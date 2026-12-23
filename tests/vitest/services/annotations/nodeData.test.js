import { describe, expect, it } from 'vitest'

import { nodeDataForCopy, variableNamesOf } from '../../../../src/services/annotations/nodeData.js'

describe('nodeDataForCopy', () => {
  it('keeps only the skin of a copy’s bioView', () => {
    const data = { name: 'p', bioView: { role: 'membraneProtein', skin: 'pump', cell: 'n2', facet: 'apical', order: 1 } }
    expect(nodeDataForCopy(data)).toEqual({ name: 'p', bioView: { skin: 'pump' } })
  })

  it('drops a bioView with nothing left in it', () => {
    expect(nodeDataForCopy({ name: 'p', bioView: { facet: 'apical' } })).toEqual({ name: 'p' })
  })
})

describe('variableNamesOf', () => {
  it('lists a node’s variable rows, and nothing for a node without rows', () => {
    expect(variableNamesOf({ variables: [{ name: 'a' }, { name: 'b' }] })).toEqual(['a', 'b'])
    expect(variableNamesOf({})).toBeUndefined()
  })
})
