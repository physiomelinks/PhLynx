import { describe, expect, it } from 'vitest'

import { globalKey, splitReportedName, variableKey } from '../../../src/utils/variableKeys.js'

describe('variable keys', () => {
  it("keys an instance's variable and a global constant apart", () => {
    expect(variableKey('n1', 'v')).toBe('n1::v')
    expect(globalKey('v')).toBe('global::v')
  })
})

describe('splitReportedName', () => {
  it('splits at the first slash', () => {
    expect(splitReportedName('heart/q')).toEqual({ component: 'heart', variable: 'q' })
    expect(splitReportedName('a/b/c')).toEqual({ component: 'a', variable: 'b/c' })
  })
})
