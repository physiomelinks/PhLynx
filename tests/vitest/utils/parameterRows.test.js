import { describe, expect, it } from 'vitest'
import {
  describeConnection,
  getUnknownUnitsNotice,
  isTypeFixed,
  isUnconnected,
  rowUnitConflicts,
  savedRowShown,
  typeOptionsFor,
} from '../../../src/utils/parameterRows'
import { mergeUnitDefinitions } from '../../../src/utils/units'

const values = (options) => options.map((option) => option.value)

describe('parameter row types', () => {
  it('fixes the type of states, text-initialised rows and computed variables', () => {
    expect(isTypeFixed({ name: 'v', type: 'constant', stateRole: 'state' })).toBe(true)
    expect(isTypeFixed({ name: 'k', type: 'constant', textInit: '1' })).toBe(true)
    expect(isTypeFixed({ name: 'x', type: 'variable' })).toBe(true)
  })

  it('fixes the type of a row the math computes, when the analysis is known', () => {
    const row = { name: 'k', type: 'constant' }
    expect(isTypeFixed(row)).toBe(false)
    expect(isTypeFixed(row, new Map([['k', 'computed_constant']]))).toBe(true)
  })

  it('lets a variable row the math does not compute change type, since only its config makes it a variable', () => {
    const row = { name: 'c_ATP', type: 'variable' }
    expect(isTypeFixed(row, new Map([['c_ATP', 'external']]))).toBe(false)
    expect(isTypeFixed(row, new Map([['c_ATP', 'algebraic']]))).toBe(true)
    expect(values(typeOptionsFor(row, new Map([['c_ATP', 'external']])))).toEqual(
      expect.arrayContaining(['constant', 'boundary_condition', 'variable'])
    )
  })

  it('offers parameters every type except variable', () => {
    expect(values(typeOptionsFor({ name: 'k', type: 'constant' }))).not.toContain('variable')
    expect(values(typeOptionsFor({ name: 'x', type: 'variable' }))).toContain('variable')
  })
})

describe('unknown units notice', () => {
  const library = new Set(['mM'])

  it('flags a unit that is not in the library', () => {
    expect(getUnknownUnitsNotice({ units: 'furlong' }, library)).toContain('furlong')
  })

  it('stays quiet for a known unit and for no unit at all', () => {
    expect(getUnknownUnitsNotice({ units: 'mM' }, library)).toBe('')
    expect(getUnknownUnitsNotice({ units: '' }, library)).toBe('')
    expect(getUnknownUnitsNotice({}, library)).toBe('')
  })
})

describe('rowUnitConflicts', () => {
  const definitions = mergeUnitDefinitions([
    `<model xmlns="http://www.cellml.org/cellml/2.0#" name="units">
      <units name="mm"><unit units="metre" prefix="milli"/></units>
      <units name="per_second"><unit units="second" exponent="-1"/></units>
    </model>`,
  ])
  const declared = [
    { name: 'L', units: 'metre' },
    { name: 'k', units: 'per_second' },
  ]

  it('names a row whose units have other dimensions than the math', () => {
    expect(rowUnitConflicts([{ name: 'k', units: 'second' }], declared, definitions)).toEqual([
      '"k" is in second, but its math uses per_second',
    ])
  })

  it('allows a scale-only difference, the same units, and units it cannot resolve', () => {
    const rows = [
      { name: 'L', units: 'mm' },
      { name: 'k', units: 'per_second' },
      { name: 'L', units: 'furlong' },
      { name: 'z', units: 'second' },
    ]
    expect(rowUnitConflicts(rows, declared, definitions)).toEqual([])
  })
})

describe('describeConnection', () => {
  it('names the sources of a connected variable everywhere it is shown', () => {
    const text = describeConnection({ state: 'connected', from: ['a', 'b'] })
    expect(text.option).toBe('(from a, b)')
    expect(text.placeholder).toBe('from a, b')
    expect(text.title).toBe('Set by a, b')
    expect(text.icon).toEqual({ icon: 'pi-link', title: 'From a, b' })
    expect(text.ignored).toBe('Set by a, b: this value is ignored on export')
  })

  it('falls back to "a connection", or to "Set by a connection" as a whole title, with no sources', () => {
    const text = describeConnection({ state: 'connected', from: [] })
    expect(text.placeholder).toBeNull()
    expect(text.title).toBe('Set by a connection')
    expect(text.icon.title).toBe('Set by a connection')
    expect(describeConnection(undefined).ignored).toBe('Set by a connection: this value is ignored on export')
  })

  it('says a missing connection needs a value', () => {
    const text = describeConnection({ state: 'missing', from: [] })
    expect(text.option).toBe('(not connected)')
    expect(text.placeholder).toBe('Not connected: value required')
    expect(text.icon).toBeNull()
    expect(isUnconnected({ name: 'p' }, new Map([['p', { state: 'missing', from: [] }]]))).toBe(true)
    expect(isUnconnected({ name: 'q' }, new Map())).toBe(false)
  })

  it('explains an ignored initial value of a driven store', () => {
    expect(describeConnection({ state: 'drivenInitial', from: ['m'] }).ignored).toBe(
      'Its store is set by m, so this initial value is ignored'
    )
  })

  it('flags shared, conflicting and over-determined variables', () => {
    expect(describeConnection({ state: 'shares', from: ['x'] }).icon.title).toBe('Shared with x')
    expect(describeConnection({ state: 'conflict', from: ['x'] }).icon.title).toBe('Given a different value by x')
    expect(describeConnection({ state: 'overdetermined', from: [] }).icon.title).toBe(
      'Set more than once: only one module can set a connected variable'
    )
    expect(describeConnection({ state: 'own', from: [] }).title).toBe('Not connected: this value is used')
  })
})

describe('savedRowShown', () => {
  it('shows a global constant with its shared value and other rows with their own', () => {
    const shared = (name) => (name === 'g' ? { value: '9.8' } : undefined)
    const global = { name: 'g', value: '1', units: 'm', type: 'global_constant', access: 'pub', extra: true }
    expect(savedRowShown(global, shared)).toEqual({
      name: 'g',
      value: '9.8',
      units: 'm',
      type: 'global_constant',
      access: 'pub',
      data_reference: undefined,
    })
    expect(savedRowShown({ name: 'k', value: '2', type: 'constant' }, shared).value).toBe('2')
  })

  it('keeps the derivation that sets a row, so the instance editor shows it read-only', () => {
    expect(savedRowShown({ name: 'R', value: '3', type: 'constant', derivation: 'R_T0' }, () => undefined)).toMatchObject({
      value: '3',
      derivation: 'R_T0',
    })
    expect(savedRowShown({ name: 'C', value: '1', type: 'constant' }, () => undefined)).not.toHaveProperty('derivation')
  })
})
