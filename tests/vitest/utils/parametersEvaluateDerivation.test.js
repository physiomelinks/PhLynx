import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { evaluateCellml, fixedConstantValues } from '../../../src/utils/parameters/evaluateDerivation.js'
import { derivationInputRows, derivedRowUpdates, orderDerivations } from '../../../src/utils/parameters/derivedRows.js'

const RESISTANCE = readFileSync('tests/vitest/fixtures/derivations/derivations/systemic_resistance.cellml', 'utf8')
const MMHG = 133.322

/** A one-component derivation model of the given variables (`name units [initial]`) and MathML equations. */
const model = (variables, math) => `<?xml version="1.0"?>
<model xmlns="http://www.cellml.org/cellml/2.0#" name="m">
  <units name="mmHg"><unit units="Pa" multiplier="133.322"/></units>
  <units name="Pa"><unit units="kilogram"/><unit units="metre" exponent="-1"/><unit units="second" exponent="-2"/></units>
  <component name="c">
    ${variables
      .map((v) => v.split(' '))
      .map(([name, units, initial]) => `<variable name="${name}" units="${units}"${initial ? ` initial_value="${initial}"` : ''}/>`)
      .join('\n')}
    <math xmlns="http://www.w3.org/1998/Math/MathML" xmlns:cellml="http://www.cellml.org/cellml/2.0#">${math}</math>
  </component>
</model>`

const quantities = (entries) => new Map(entries.map(([symbol, value, units]) => [symbol, { value, units }]))

describe('evaluateCellml', () => {
  it('converts inputs to the model units and outputs to the parameter units', () => {
    const inputs = quantities([['MAP', 93, 'mmHg'], ['CVP', 5, 'mmHg'], ['Q', 8e-5, 'm3_per_s']])
    const values = evaluateCellml(RESISTANCE, inputs, new Map([['R', 'J_s_per_m6']]), [], new Map())
    expect(values.get('R')).toBeCloseTo((88 * MMHG) / 8e-5, 0)
  })

  it('evaluates equations in dependency order, the operators, e-notation and fixed constants', () => {
    const cellml = model(
      ['a dimensionless', 'k dimensionless 2', 'b dimensionless', 'c dimensionless'],
      `<apply><eq/><ci>c</ci><apply><plus/><ci>b</ci>
         <apply><root/><degree><cn cellml:units="dimensionless">3</cn></degree><cn cellml:units="dimensionless">27</cn></apply>
         <apply><log/><logbase><cn cellml:units="dimensionless">2</cn></logbase><cn cellml:units="dimensionless">8</cn></apply>
         <piecewise><piece><cn cellml:units="dimensionless">100</cn><apply><gt/><ci>a</ci><ci>k</ci></apply></piece>
           <otherwise><cn cellml:units="dimensionless">0</cn></otherwise></piecewise></apply></apply>
       <apply><eq/><ci>b</ci><apply><times/><ci>k</ci><cn cellml:units="dimensionless" type="e-notation">1.5<sep/>2</cn>
         <apply><minus/><ci>a</ci></apply></apply></apply>`,
    )
    const values = evaluateCellml(cellml, quantities([['a', 3, 'dimensionless']]), new Map([['c', null]]), ['k'], new Map())
    // b = 2 × 150 × −3 = −900; c = b + 3 + 3 + 100
    expect(values.get('c')).toBeCloseTo(-794, 10)
    expect(fixedConstantValues(cellml, ['k'])).toEqual(new Map([['k', { value: 2, units: 'dimensionless' }]]))
  })

  it('refuses a constant given neither as an input nor as a fixed constant', () => {
    const inputs = quantities([['MAP', 93, 'mmHg'], ['Q', 8e-5, 'm3_per_s']])
    expect(() => evaluateCellml(RESISTANCE, inputs, new Map([['R', null]]), [], new Map())).toThrow(/'CVP'.*not given/)
  })

  it('refuses units of another dimension, an operator it does not evaluate, and an equation that depends on itself', () => {
    const inputs = quantities([['MAP', 93, 'second'], ['CVP', 5, 'mmHg'], ['Q', 8e-5, 'm3_per_s']])
    expect(() => evaluateCellml(RESISTANCE, inputs, new Map([['R', null]]), [], new Map())).toThrow(/not units of one dimension/)

    const diff = model(['a dimensionless 1', 'b dimensionless'], '<apply><eq/><ci>b</ci><apply><diff/><ci>a</ci></apply></apply>')
    expect(() => evaluateCellml(diff, quantities([['a', 1, 'dimensionless']]), new Map([['b', null]]), [], new Map())).toThrow(
      /does not evaluate the MathML operator <diff>/,
    )

    const loop = model(
      ['a dimensionless', 'b dimensionless'],
      '<apply><eq/><ci>a</ci><ci>b</ci></apply><apply><eq/><ci>b</ci><ci>a</ci></apply>',
    )
    expect(() => evaluateCellml(loop, new Map(), new Map([['a', null]]), [], new Map())).toThrow(/depends on itself/)
  })
})

// The toy study: R_T0 = (MAP − CVP) / Q_T0, MAP a data_item and CVP an input_item in mmHg.
const derivation = (name, inputs, outputs, cellml = RESISTANCE) => [name, { name, cellml, entry: { name, inputs, outputs } }]
const R_T0 = derivation(
  'R_T0',
  { MAP: { data_item: 'MAP' }, CVP: { input_item: 'CVP_toy' }, Q: { parameter: 'Systemic_T/Q_T0' } },
  { R: 'Systemic_T/R_T0' },
)
const obsDocument = {
  data_items: [{ data_item_name: 'MAP', value: 93, unit: 'mmHg', data_type: 'constant' }],
  input_items: [{ data_item_name: 'CVP_toy', value: 5, unit: 'mmHg' }],
}
const systemic = (rows) => ({
  id: 'n1',
  data: {
    name: 'Systemic_T',
    variables: [
      { name: 'Q_T0', value: '8e-05', units: 'm3_per_s' },
      { name: 'R_T0', value: '1', units: 'J_s_per_m6', derivation: 'R_T0' },
      ...rows,
    ],
  },
})
const sources = (derivations, extra = {}) => ({
  derivations: new Map(derivations),
  ownParameters: new Map(),
  globalConstant: () => undefined,
  obsDocument,
  libraryUnits: new Map(),
  ...extra,
})
const valueOf = (result, name) => result.variablesById.get('n1')?.find((row) => row.name === name)?.value

describe('derivedRowUpdates', () => {
  it("writes a derived row the value its inputs give, and follows an input row's edit", () => {
    const node = systemic([])
    const first = derivedRowUpdates([node], sources([R_T0]))
    expect(first.warnings).toEqual([])
    expect(Number(valueOf(first, 'R_T0'))).toBeCloseTo((88 * MMHG) / 8e-5, 0)

    node.data.variables = first.variablesById.get('n1')
    expect(derivedRowUpdates([node], sources([R_T0])).variablesById.size).toBe(0)

    node.data.variables = node.data.variables.map((row) => (row.name === 'Q_T0' ? { ...row, value: '1.6e-4' } : row))
    expect(Number(valueOf(derivedRowUpdates([node], sources([R_T0])), 'R_T0'))).toBeCloseTo((88 * MMHG) / 1.6e-4, 0)
  })

  it("takes a derivation's own parameter over the obs_data item", () => {
    const own = new Map([['R_T0', new Map([['MAP', { value: '13', units: 'mmHg', data_reference: '', extra: {} }]])]])
    const result = derivedRowUpdates([systemic([])], sources([R_T0], { ownParameters: own }))
    expect(Number(valueOf(result, 'R_T0'))).toBeCloseTo((8 * MMHG) / 8e-5, 0)
  })

  it.each(['Q_G', 'global/Q_G'])('reads the global constant %s', (parameter) => {
    const fromGlobal = derivation('R_T0', { ...R_T0[1].entry.inputs, Q: { parameter } }, R_T0[1].entry.outputs)
    const globalConstant = (name) => (name === 'Q_G' ? { value: '1.6e-4', units: 'm3_per_s' } : undefined)
    const result = derivedRowUpdates([systemic([])], sources([fromGlobal], { globalConstant }))
    expect(result.warnings).toEqual([])
    expect(Number(valueOf(result, 'R_T0'))).toBeCloseTo((88 * MMHG) / 1.6e-4, 0)
  })

  it('chains derivations, and leaves a row with no derivation (calibrated or set by hand) as it is', () => {
    const half = model(['x m3_per_s', 'y m3_per_s'], '<apply><eq/><ci>y</ci><apply><divide/><ci>x</ci><cn cellml:units="dimensionless">2</cn></apply></apply>').replace(
      '<component',
      '<units name="m3_per_s"><unit units="metre" exponent="3"/><unit units="second" exponent="-1"/></units><component',
    )
    const Q = derivation('Q_T0', { x: { parameter: 'Systemic_T/Q_total' } }, { y: 'Systemic_T/Q_T0' }, half)
    const node = systemic([{ name: 'Q_total', value: '3.2e-4', units: 'm3_per_s' }])
    node.data.variables[0].derivation = 'Q_T0'
    const result = derivedRowUpdates([node], sources([R_T0, Q]))
    expect(Number(valueOf(result, 'Q_T0'))).toBeCloseTo(1.6e-4, 12)
    expect(Number(valueOf(result, 'R_T0'))).toBeCloseTo((88 * MMHG) / 1.6e-4, 0)

    delete node.data.variables[0].derivation
    const kept = derivedRowUpdates([node], sources([R_T0, Q]))
    expect(valueOf(kept, 'Q_T0')).toBe('8e-05')
    expect(Number(valueOf(kept, 'R_T0'))).toBeCloseTo((88 * MMHG) / 8e-5, 0)
  })

  it('reports a loop, and a derivation that cannot be evaluated keeps its stored value', () => {
    const a = derivation('A', { x: { parameter: 'S/b' } }, { y: 'S/a' })
    const b = derivation('B', { x: { parameter: 'S/a' } }, { y: 'S/b' })
    expect(() => orderDerivations([a[1], b[1]])).toThrow('derivations loop: A -> B -> A')

    const result = derivedRowUpdates([systemic([])], sources([R_T0], { obsDocument: null }))
    expect(result.variablesById.size).toBe(0)
    expect(result.warnings).toEqual([
      "Derivation R_T0: input 'MAP' (data_item 'MAP'): no obs_data has it, nor the derivation's own parameters; its parameters keep their stored values.",
    ])
  })
})

describe('derivationInputRows', () => {
  it("lists each data and input item and fixed constant, with its own value, else the obs_data's or the CellML's", () => {
    const withFixed = model(['a dimensionless', 'k dimensionless 2', 'b dimensionless'], '<apply><eq/><ci>b</ci><apply><times/><ci>a</ci><ci>k</ci></apply></apply>')
    const derivations = new Map([
      R_T0,
      ['B', { name: 'B', cellml: withFixed, entry: { name: 'B', inputs: { a: { parameter: 'S/a' } }, outputs: { b: 'S/b' }, fixed_constants: [{ name: 'k' }] } }],
    ])
    const own = new Map([['R_T0', new Map([['CVP', { value: '7', units: 'mmHg', data_reference: '', extra: {} }]])]])

    expect(derivationInputRows(derivations, own, obsDocument)).toEqual([
      { derivation: 'R_T0', symbol: 'MAP', source: 'data_item MAP', value: '93', units: 'mmHg', isOwn: false },
      { derivation: 'R_T0', symbol: 'CVP', source: 'input_item CVP_toy', value: '7', units: 'mmHg', isOwn: true },
      { derivation: 'B', symbol: 'k', source: 'fixed constant', value: '2', units: 'dimensionless', isOwn: false },
    ])
  })
})
