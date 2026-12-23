import { describe, expect, it } from 'vitest'
import { getUniqueName, nextSequentialId, uniqueName } from '../../../src/utils/identifiers.js'

describe('uniqueName', () => {
  it('keeps a free name', () => {
    expect(uniqueName('a', () => false)).toBe('a')
  })

  it('numbers from 1 by default, with an underscore', () => {
    const taken = new Set(['a', 'a_1'])
    expect(uniqueName('a', (name) => taken.has(name))).toBe('a_2')
  })

  it('numbers from another start', () => {
    const taken = new Set(['a', 'a_2'])
    expect(uniqueName('a', (name) => taken.has(name), { start: 2 })).toBe('a_3')
  })

  it('builds the numbered name its own way', () => {
    const taken = new Set(['theme', 'theme-2'])
    expect(uniqueName('theme', (name) => taken.has(name), { start: 2, format: (base, n) => `${base}-${n}` })).toBe(
      'theme-3',
    )
  })

  it('asks about each candidate in turn', () => {
    const asked = []
    uniqueName('a', (name) => (asked.push(name), asked.length < 3))
    expect(asked).toEqual(['a', 'a_1', 'a_2'])
  })
})

describe('getUniqueName', () => {
  it('numbers from 1 against a set of names', () => {
    expect(getUniqueName('x', new Set())).toBe('x')
    expect(getUniqueName('x', new Set(['x']))).toBe('x_1')
    expect(getUniqueName('x', new Set(['x', 'x_1']))).toBe('x_2')
  })
})

describe('nextSequentialId', () => {
  it('starts at 0', () => {
    expect(nextSequentialId([], 'edge_')).toBe('edge_0')
    expect(nextSequentialId(['other_4'], 'edge_')).toBe('edge_0')
  })

  it('follows the highest number with the prefix, wherever it is', () => {
    expect(nextSequentialId(['edge_2', 'edge_9', 'edge_3', 'node_20'], 'edge_')).toBe('edge_10')
    expect(nextSequentialId(new Set(['dndnode_0', 'dndnode_1']), 'dndnode_')).toBe('dndnode_2')
  })

  it('skips ids with no number after the prefix', () => {
    expect(nextSequentialId(['edge_x', 'edge_', 'edge_1'], 'edge_')).toBe('edge_2')
  })

  it('reads the number after a prefix that holds an underscore', () => {
    expect(nextSequentialId(['my_edge_4'], 'my_edge_')).toBe('my_edge_5')
  })
})
