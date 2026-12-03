import { describe, expect, it } from 'vitest'

import {
  findSegments,
  mergeTimes,
  mergeValues,
  spreadValues,
} from '../../../../src/services/simulation/axisAlignment.js'

describe('mergeTimes and spreadValues', () => {
  it('merges times once each, close ones as one, and spreads values over them with gaps', () => {
    const { times, positions } = mergeTimes([Float64Array.of(0, 0.1 + 0.2, 1), Float64Array.of(0, 0.3, 0.5)])
    expect(times).toEqual([0, 0.30000000000000004, 0.5, 1])
    expect([...positions[1]]).toEqual([0, 1, 2])
    expect(spreadValues(Float64Array.of(9, 8, 7), positions[0], times.length)).toEqual([9, 8, null, 7])
  })
})

describe('findSegments', () => {
  it('finds no segments in a run of one, and only those a stopped run reached', () => {
    expect(findSegments(undefined, Float64Array.of(0, 1))).toEqual([])
    expect(findSegments([{ startIndex: 0, endIndex: 1 }], Float64Array.of(0, 1))).toEqual([])
    const subs = [
      { startIndex: 0, endIndex: 2 },
      { startIndex: 2, endIndex: 4 },
      { startIndex: 4, endIndex: 6 },
    ]
    expect(findSegments(subs, Float64Array.of(0, 1, 2, 3))).toEqual([
      { from: 0, to: 2, number: 1 },
      { from: 2, to: 3, number: 2 },
    ])
  })
})

describe('mergeValues', () => {
  it("lists values once each, close ones as one, in order, and finds each one's place", () => {
    const { values, indexOf } = mergeValues([1, 0.1 + 0.2, 0.3, 0])
    expect(values).toEqual([0, 0.30000000000000004, 1])
    expect(indexOf(0.3)).toBe(1)
    expect(indexOf(1)).toBe(2)
  })
})
