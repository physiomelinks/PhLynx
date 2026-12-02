import { describe, expect, it } from 'vitest'

import { nodeNamesById } from '../../../src/utils/nodes.js'

describe('nodeNamesById', () => {
  it('maps ids to names, the id standing in for a missing name', () => {
    const names = nodeNamesById([{ id: 'a', data: { name: 'Heart' } }, { id: 'b', data: {} }, { id: 'c' }])
    expect([...names]).toEqual([
      ['a', 'Heart'],
      ['b', 'b'],
      ['c', 'c'],
    ])
  })
})
