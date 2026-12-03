import { describe, expect, it } from 'vitest'

import { formatValue, showsUnit, unitSuffix } from '../../../../src/services/simulation/chartStyle.js'

describe('formatValue', () => {
  it('shows 5 significant figures, without trailing zeros, and a dash for no value', () => {
    expect(formatValue(3.14159265)).toBe('3.1416')
    expect(formatValue(2)).toBe('2')
    expect(formatValue(0.000123456789)).toBe('0.00012346')
    expect(formatValue(null)).toBe('–')
    expect(formatValue(NaN)).toBe('–')
  })

  it('takes another number of significant figures', () => {
    expect(formatValue(3.14159265, 4)).toBe('3.142')
    expect(formatValue(1, 4)).toBe('1')
    expect(formatValue(Infinity, 4)).toBe('–')
  })
})

describe('unitSuffix', () => {
  it('follows a value with its unit, and with nothing for a dimensionless one', () => {
    expect(unitSuffix('mV')).toBe(' mV')
    expect(unitSuffix('dimensionless')).toBe('')
    expect(unitSuffix('')).toBe('')
    expect(showsUnit(null)).toBe(false)
  })
})
