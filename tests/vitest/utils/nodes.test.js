import { describe, expect, it } from 'vitest'

import { connectionLabel, nodeNamesById } from '../../../src/utils/nodes.js'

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

describe('connectionLabel', () => {
  it("names a connection by its ends' names, an id standing in for a missing one", () => {
    const names = new Map([['a', 'heart']])
    expect(connectionLabel({ source: 'a', target: 'b' }, names)).toBe('heart → b')
  })
})
