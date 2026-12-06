import { describe, expect, it } from 'vitest'

import {
  READOUT_WIDTH_PX,
  formatValue,
  labelChart,
  measureLabel,
  padRight,
  placeReadout,
  showsUnit,
  unitSuffix,
} from '../../../../src/services/simulation/chartStyle.js'

describe('formatValue', () => {
  it('shows 5 significant figures, without trailing zeros, and a dash for no value', () => {
    expect(formatValue(3.14159265)).toBe('3.1416')
    expect(formatValue(2)).toBe('2')
    expect(formatValue(0.000123456789)).toBe('0.00012346')
    expect(formatValue(null)).toBe('–')
    expect(formatValue(NaN)).toBe('–')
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

describe('placeReadout', () => {
  const chart = { over: { offsetLeft: 40, offsetTop: 10 }, root: { clientWidth: 400 } }

  it('puts the readout right of the cursor where it fits', () => {
    expect(placeReadout(chart, 20)).toEqual({ left: 72, top: 16 })
  })

  it('flips it left of the cursor near the right edge, never past the chart’s left', () => {
    expect(placeReadout(chart, 300)).toEqual({ left: 340 - 12 - READOUT_WIDTH_PX, top: 16 })
    expect(placeReadout({ ...chart, root: { clientWidth: 100 } }, 0)).toEqual({ left: 0, top: 16 })
  })
})

describe('padRight', () => {
  it('pads by half the last x label, and at least 12 pixels', () => {
    const label = '0.123456789 s'
    expect(padRight({ axes: [{ _values: ['0', label] }] })).toBe(Math.max(12, Math.ceil(measureLabel(label) / 2) + 2))
    expect(padRight({ axes: [{ _values: ['0', '1'] }] })).toBe(12)
    expect(padRight({ axes: [] })).toBe(12)
  })
})

describe('labelChart', () => {
  it('names the drawing as an image, and does nothing without a chart', () => {
    const drawing = { attributes: {}, setAttribute(name, value) { this.attributes[name] = value } }
    labelChart({ root: { querySelector: () => drawing } }, 'Plot of x')
    expect(drawing.attributes).toEqual({ role: 'img', 'aria-label': 'Plot of x' })
    expect(() => labelChart(null, 'Plot')).not.toThrow()
  })
})
