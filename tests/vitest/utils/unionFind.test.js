import { describe, expect, it } from 'vitest'

import { unionFind } from '../../../src/utils/unionFind.js'

describe('unionFind', () => {
  it('gives every key of a set the same root, the last joined set’s', () => {
    const sets = unionFind()
    sets.union('a', 'b')
    sets.union('c', 'd')
    sets.union('a', 'c')
    expect(['a', 'b', 'c', 'd'].map(sets.find)).toEqual(['d', 'd', 'd', 'd'])
    expect(sets.find('e')).toBe('e')
  })

  it('lists keys in the order first named', () => {
    const sets = unionFind()
    sets.union('x', 'y')
    sets.find('z')
    sets.union('y', 'w')
    expect([...sets.keys()]).toEqual(['x', 'y', 'z', 'w'])
  })
})
