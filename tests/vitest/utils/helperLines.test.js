import { describe, expect, it } from 'vitest'

import { getHelperLines } from '../../../src/utils/helperLines'

const node = (id, x, y, width = 100, height = 50) => ({ id, position: { x, y }, dimensions: { width, height } })
const moving = node('a', 0, 0)
const linesWith = (...others) => getHelperLines({ id: 'a', position: { x: 0, y: 0 } }, [moving, ...others])

describe('getHelperLines', () => {
  it('draws an edge guide when the right side meets another node’s left side', () => {
    const result = linesWith(node('b', 102, 500))
    expect(result.vertical).toBe(102)
    expect(result.snapPosition.x).toBe(2)
    expect(result.alignment).toBe('edge')
  })

  it('draws an edge guide when the tops line up', () => {
    const result = linesWith(node('b', 500, 2, 100, 100))
    expect(result.horizontal).toBe(2)
    expect(result.snapPosition.y).toBe(2)
    expect(result.alignment).toBe('edge')
  })

  it('draws a centre guide when the centres line up', () => {
    const result = linesWith(node('b', -50, 500, 200))
    expect(result.vertical).toBe(50)
    expect(result.alignment).toBe('centre')
  })

  it('leaves no stale centre style when a later node matches an edge', () => {
    const result = linesWith(node('centred', 500, -25, 100, 100), node('beside', 102, 500))
    expect(result.horizontal).toBe(25)
    expect(result.vertical).toBe(102)
    expect(result.alignment).toBe('edge')
  })
})
