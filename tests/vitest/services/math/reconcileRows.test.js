import { describe, expect, it } from 'vitest'
import {
  applyPortTypes,
  configuredTypes,
  fillBlankValues,
  findConfigTypeClashes,
  findUnusedDeclared,
  keepDefaults,
  getPortVariables,
  reconcileRows,
} from '../../../../src/services/math/reconcileRows'

const analysis = (overrides = {}) => ({
  componentName: 'c',
  declared: [],
  referenced: [],
  stateVariables: [],
  unresolved: [],
  assigned: [],
  voi: [],
  ...overrides,
})

const byName = (rows) => Object.fromEntries(rows.map((row) => [row.name, row]))

describe('reconcileRows (simple mode)', () => {
  it('keeps a constant no equation uses when the defaults give it a value, e.g. a diagram\'s F', () => {
    const declared = [
      { name: 'F', units: 'C_per_mol', initialValue: '', interface: '' },
      { name: 'RT', units: 'J_per_mol', initialValue: '', interface: '' },
      { name: 'spare', units: 'metre', initialValue: '', interface: '' },
    ]
    const rows = byName(
      reconcileRows(analysis({ declared, referenced: ['RT'] }), [], {
        defaults: new Map([
          ['F', '96485'],
          ['RT', '2578.73058'],
        ]),
      })
    )
    expect(rows.F).toMatchObject({ value: '96485', type: 'constant' })
    expect(rows.RT.value).toBe('2578.73058')
    expect(rows.spare).toBeUndefined()
  })

  it('creates a default initialiser for a state and marks computed variables', () => {
    const rows = byName(
      reconcileRows(analysis({ referenced: ['t', 'V', 'k', 'I'], stateVariables: ['V'], assigned: ['I'], voi: ['t'] }))
    )
    expect(rows.V).toMatchObject({ type: 'variable', stateRole: 'state', initialiser: 'V_init' })
    expect(rows.V_init).toMatchObject({ type: 'constant', access: 'no_access' })
    expect(rows.I.type).toBe('variable')
    expect(rows.t.type).toBe('variable')
    expect(rows.k.type).toBe('constant')
  })

  it('decides time by the variable of integration, not by name (#614)', () => {
    const rows = byName(
      reconcileRows(analysis({ referenced: ['time', 'V', 't'], stateVariables: ['V'], voi: ['time'] }), [
        { name: 't', units: 'metre', value: '0.2', type: 'constant' },
      ])
    )
    expect(rows.time.type).toBe('variable')
    expect(rows.t).toMatchObject({ type: 'constant', value: '0.2' })

    const tau = byName(reconcileRows(analysis({ referenced: ['tau', 'V'], stateVariables: ['V'], voi: ['tau'] })))
    expect(tau.tau.type).toBe('variable')
  })

  it('takes a time-named variable in time units as time in a module without ODEs', () => {
    const declared = [
      { name: 't', units: 'second', interface: 'public', initialValue: '' },
      { name: 'thickness', units: 'metre', interface: 'public', initialValue: '' },
    ]
    const stimulus = byName(reconcileRows(analysis({ declared, referenced: ['I', 't'], assigned: ['I'] })))
    expect(stimulus.t.type).toBe('variable')

    const algebraic = byName(reconcileRows(analysis({ referenced: ['y', 't'], assigned: ['y'] }), [{ name: 't', units: 'metre', type: 'constant' }]))
    expect(algebraic.t.type).toBe('constant')
  })

  it('keeps what the person entered over what the XML says', () => {
    const previous = [{ name: 'k', units: 'metre', value: '3', type: 'global_constant', access: 'no_access' }]
    const rows = byName(
      reconcileRows(analysis({ referenced: ['k'], declared: [{ name: 'k', units: 'second', interface: '', initialValue: '1' }] }), previous)
    )
    expect(rows.k).toMatchObject({ units: 'metre', value: '3', type: 'global_constant', access: 'no_access' })
  })

  it('seeds units and numeric values from declarations for new rows', () => {
    const rows = byName(
      reconcileRows(analysis({ referenced: ['k'], declared: [{ name: 'k', units: 'second', interface: 'public', initialValue: '1.5' }] }))
    )
    expect(rows.k).toMatchObject({ units: 'second', value: '1.5', access: 'access' })
  })

  it('pairs a state with its named initialiser, even one computed by the math', () => {
    const rows = byName(
      reconcileRows(
        analysis({
          referenced: ['c', 'c_init', 'a'],
          stateVariables: ['c'],
          assigned: ['c_init'],
          declared: [{ name: 'c', units: 'mM', interface: '', initialValue: 'c_init' }],
        })
      )
    )
    expect(rows.c.initialiser).toBe('c_init')
    expect(rows.c_init.type).toBe('variable')
    expect(rows.c_init.units).toBe('mM')
  })

  it('carries forward an initialiser known only from a previous pass, including a shared one', () => {
    const previous = [
      { name: 'A', stateRole: 'state', initialiser: 'shared_init', units: 'mM', type: 'variable' },
      { name: 'B', stateRole: 'state', initialiser: 'shared_init', units: 'mM', type: 'variable' },
      { name: 'shared_init', value: '2', units: 'mM', type: 'constant', access: 'no_access' },
    ]
    const rows = reconcileRows(analysis({ referenced: ['A', 'B'], stateVariables: ['A', 'B'] }), previous)
    const named = byName(rows)
    expect(named.A.initialiser).toBe('shared_init')
    expect(named.B.initialiser).toBe('shared_init')
    expect(rows.filter((row) => row.name === 'shared_init')).toHaveLength(1)
    expect(named.shared_init.value).toBe('2')
  })

  it('drops the state marking when a variable stops being a state', () => {
    const previous = [{ name: 'V', stateRole: 'state', initialiser: 'V_init', type: 'variable' }]
    const rows = byName(reconcileRows(analysis({ referenced: ['V'] }), previous))
    expect(rows.V.stateRole).toBeUndefined()
    expect(rows.V.initialiser).toBeUndefined()
  })

  it('keeps a row the math still declares but no equation uses, and drops one it no longer declares', () => {
    const previous = [
      { name: 'k', value: '0', type: 'constant', data_reference: 'Smith2001' },
      { name: 'gone', value: '2', type: 'constant' },
    ]
    const rows = byName(
      reconcileRows(analysis({ referenced: ['t'], declared: [{ name: 'k', units: 'mV', interface: 'public', initialValue: '' }] }), previous)
    )
    expect(rows.k).toMatchObject({ value: '0', data_reference: 'Smith2001' })
    expect(rows.gone).toBeUndefined()
  })

  it('keeps data references and gives a new initialiser its state\'s', () => {
    const previous = [
      { name: 'k', value: '3', type: 'constant', data_reference: 'Smith2001' },
      { name: 'V', value: '-60', type: 'variable', data_reference: 'Jones1999' },
    ]
    const rows = byName(reconcileRows(analysis({ referenced: ['t', 'V', 'k'], stateVariables: ['V'], voi: ['t'] }), previous))
    expect(rows.k.data_reference).toBe('Smith2001')
    expect(rows.V.data_reference).toBe('Jones1999')
    expect(rows.V_init).toMatchObject({ value: '-60', data_reference: 'Jones1999' })
    expect(rows.t.data_reference).toBeNull()
  })

  it('keeps the derivation that sets a row in either mode', () => {
    const previous = [
      { name: 'R', value: '3', type: 'constant', derivation: 'R_T0' },
      { name: 'C', value: '1', type: 'constant' },
    ]
    const declared = ['R', 'C'].map((name) => ({ name, units: 'm', interface: 'public', initialValue: '' }))
    for (const mode of ['simple', 'advanced']) {
      const rows = byName(reconcileRows(analysis({ referenced: ['R', 'C'], declared }), previous, { mode }))
      expect(rows.R.derivation).toBe('R_T0')
      expect(rows.C).not.toHaveProperty('derivation')
    }
  })

  it('gives an initialiser whose units drifted its state units', () => {
    const previous = [
      { name: 'x', stateRole: 'state', initialiser: 'x_init', units: 'metre', type: 'variable' },
      { name: 'x_init', value: '1', units: 'm', type: 'constant', access: 'no_access' },
    ]
    const rows = byName(reconcileRows(analysis({ referenced: ['x'], stateVariables: ['x'] }), previous))
    expect(rows.x_init.units).toBe('metre')
  })

  it('does not mutate previous rows', () => {
    const previous = [{ name: 'V', units: 'volt', value: '1', type: 'constant', access: 'access' }]
    const snapshot = JSON.parse(JSON.stringify(previous))
    reconcileRows(analysis({ referenced: ['V'], stateVariables: ['V'] }), previous)
    expect(previous).toEqual(snapshot)
  })
})

describe('reconcileRows (advanced mode)', () => {
  const declared = [
    { name: 't', units: 'second', interface: 'public', initialValue: '' },
    { name: 'V', units: 'volt', interface: '', initialValue: '-0.08' },
    { name: 'k', units: 'per_second', interface: '', initialValue: '2' },
    { name: 'I', units: 'amp', interface: '', initialValue: '' },
  ]

  it('builds rows from declarations, with text-owned units and textInit', () => {
    const previous = [{ name: 'k', units: 'metre', value: '9', type: 'global_constant', access: 'no_access' }]
    const rows = byName(
      reconcileRows(analysis({ declared, referenced: ['t', 'V', 'k', 'I'], stateVariables: ['V'], assigned: ['I'] }), previous, {
        mode: 'advanced',
      })
    )
    expect(Object.keys(rows)).toEqual(expect.arrayContaining(['t', 'V', 'k', 'I', 'V_init']))
    expect(rows.k).toMatchObject({ units: 'per_second', value: '9', type: 'global_constant', textInit: '2' })
    expect(rows.I).toMatchObject({ type: 'variable' })
    expect(rows.I.textInit).toBeUndefined()
    expect(rows.t).toMatchObject({ type: 'variable', access: 'access' })
    expect(rows.V).toMatchObject({ stateRole: 'state', type: 'variable', textInit: '-0.08' })
  })

  it('keeps the units the text declares, even where a state and its initialiser differ', () => {
    const math = analysis({
      referenced: ['V', 'V0'],
      stateVariables: ['V'],
      declared: [
        { name: 'V', units: 'volt', interface: '', initialValue: 'V0' },
        { name: 'V0', units: 'millivolt', interface: '', initialValue: '1' },
      ],
    })
    const rows = byName(reconcileRows(math, [], { mode: 'advanced' }))
    expect(rows.V).toMatchObject({ units: 'volt', initialiser: 'V0' })
    expect(rows.V0.units).toBe('millivolt')
  })
})

describe('reconcileRows (row types)', () => {
  const declared = [
    { name: 'k', units: 'second', interface: 'public_in', initialValue: '' },
    { name: 'u_in', units: 'volt', interface: 'public_in', initialValue: '' },
    { name: 'u_bc', units: 'volt', interface: 'public_in', initialValue: '' },
    { name: 'c', units: 'second', interface: 'public_in', initialValue: '' },
    { name: 'g', units: 'second', interface: 'public_in', initialValue: '' },
    { name: 'I', units: 'amp', interface: '', initialValue: '' },
  ]
  const math = analysis({ declared, referenced: ['k', 'u_in', 'u_bc', 'c', 'g', 'I'], assigned: ['I'] })
  const previous = [
    { name: 'k', type: 'variable' },
    { name: 'u_in', type: 'variable' },
    { name: 'u_bc', type: 'boundary_condition' },
    { name: 'c', type: 'constant' },
    { name: 'g', type: 'global_constant' },
    { name: 'I', type: 'constant' },
  ]

  it('makes a declared variable with no initial value a constant, not a variable, in advanced mode', () => {
    const rows = byName(reconcileRows(math, [], { mode: 'advanced' }))
    expect(rows.k.type).toBe('constant')
  })

  it('makes only computed rows variables, re-typing a stale variable from the ports', () => {
    for (const mode of ['simple', 'advanced']) {
      const rows = byName(reconcileRows(math, previous, { mode, portVariables: ['u_in', 'c'] }))
      expect(rows.I.type).toBe('variable')
      expect(rows.k.type).toBe('constant')
      expect(rows.u_in.type).toBe('boundary_condition')
    }
  })

  it('keeps stored boundary conditions and constants, in a port or not', () => {
    const rows = byName(reconcileRows(math, previous, { portVariables: ['c'] }))
    expect(rows.u_bc.type).toBe('boundary_condition')
    expect(rows.c.type).toBe('constant')
    expect(rows.g.type).toBe('global_constant')
  })

  it('defaults a new row to constant, even in a port', () => {
    const rows = byName(reconcileRows(math, [], { portVariables: ['u_in'] }))
    expect(rows.u_in.type).toBe('constant')
    expect(rows.k.type).toBe('constant')
    expect(rows.I.type).toBe('variable')
  })

  it('keeps a stored variable when the ports are unknown', () => {
    const rows = byName(reconcileRows(math, previous))
    expect(rows.k.type).toBe('variable')
  })

  it('re-types stale variables when the ports change, leaving states and other types alone', () => {
    const rows = [
      { name: 'k', type: 'variable' },
      { name: 'm', type: 'variable' },
      { name: 'u_bc', type: 'boundary_condition' },
      { name: 'c', type: 'constant' },
      { name: 'x', type: 'variable', stateRole: 'state' },
    ]
    applyPortTypes(rows, analysis({ stateVariables: ['x'] }), new Set(['k']))
    expect(byName(rows)).toMatchObject({
      k: { type: 'boundary_condition' },
      m: { type: 'constant' },
      u_bc: { type: 'boundary_condition' },
      c: { type: 'constant' },
      x: { type: 'variable' },
    })
  })

  it('reads port variables saved as names or as { name } objects', () => {
    expect(getPortVariables([{ variables: ['a', { name: 'b' }] }, { variables: null }, {}])).toEqual(new Set(['a', 'b']))
    expect(getPortVariables(undefined)).toEqual(new Set())
  })
})

describe('reconcileRows (module config types)', () => {
  // As BG capillary_simple_vol_ctl: v_blood_intake is a configured variable on a port the math only reads.
  const declared = [
    { name: 'v_blood_intake', units: 'm3_per_s', interface: 'public_in', initialValue: '' },
    { name: 'R', units: 'Js_per_m6', interface: 'public_in', initialValue: '' },
    { name: 'q', units: 'm3_per_s', interface: '', initialValue: '' },
  ]
  const math = analysis({ declared, referenced: ['v_blood_intake', 'R', 'q'], assigned: ['q'] })
  const module = {
    variables: [
      { name: 'v_blood_intake', type: 'variable' },
      { name: 'R', type: 'constant' },
      { name: 'q', type: 'boundary_condition' },
    ],
  }
  const configTypes = configuredTypes(module)

  it('keeps a configured variable the math only reads, on a port or not', () => {
    for (const mode of ['simple', 'advanced']) {
      for (const portVariables of [['v_blood_intake'], []]) {
        const rows = byName(reconcileRows(math, module.variables, { mode, portVariables, configTypes }))
        expect(rows.v_blood_intake.type).toBe('variable')
        expect(rows.R.type).toBe('constant')
      }
    }
    // Without the config's types it is re-typed from the ports, as for user-authored math.
    const inferred = byName(reconcileRows(math, module.variables, { portVariables: ['v_blood_intake'] }))
    expect(inferred.v_blood_intake.type).toBe('boundary_condition')
  })

  it('keeps it as the ports change', () => {
    const rows = reconcileRows(math, module.variables, { portVariables: ['v_blood_intake'], configTypes })
    applyPortTypes(rows, math, new Set(), configTypes)
    expect(byName(rows).v_blood_intake.type).toBe('variable')
    applyPortTypes(rows, math, new Set(['v_blood_intake']), configTypes)
    expect(byName(rows).v_blood_intake.type).toBe('variable')
  })

  it('makes a configured boundary condition the math computes a variable, and lists the clash', () => {
    const rows = reconcileRows(math, module.variables, { portVariables: ['q'], configTypes })
    expect(byName(rows).q.type).toBe('variable')
    expect(findConfigTypeClashes(rows, configTypes)).toEqual([{ name: 'q', configType: 'boundary_condition' }])
  })

  it('gives it its configured type back once the math stops computing it', () => {
    const computed = reconcileRows(math, module.variables, { configTypes })
    const reads = analysis({ declared, referenced: ['v_blood_intake', 'R', 'q'] })
    expect(byName(reconcileRows(reads, computed, { configTypes })).q.type).toBe('boundary_condition')
  })

  it('takes no types from a module a CellML import made, flagged or named so', () => {
    const placeholders = { variables: [{ name: 'k', type: 'variable' }] }
    expect(configuredTypes({ ...placeholders, typesInferred: true }).size).toBe(0)
    expect(configuredTypes({ ...placeholders, moduleRef: 'source:cellml_import_ro2f5kgsz' }).size).toBe(0)
    expect(configuredTypes({ ...placeholders, moduleRef: 'source:default' }).get('k')).toBe('variable')
  })

  it('keeps a type chosen in the table over the configured one', () => {
    const rows = [...module.variables.filter(({ name }) => name !== 'R'), { name: 'R', type: 'boundary_condition' }]
    expect(byName(reconcileRows(math, rows, { portVariables: ['R'], configTypes })).R.type).toBe('boundary_condition')
  })

  it('keeps a configured variable the math only reads as the constant chosen in the table', () => {
    const rows = [...module.variables.filter(({ name }) => name !== 'v_blood_intake'), { name: 'v_blood_intake', type: 'constant', value: '1' }]
    for (const portVariables of [['v_blood_intake'], []]) {
      expect(byName(reconcileRows(math, rows, { portVariables, configTypes })).v_blood_intake.type).toBe('constant')
    }
  })
})

describe('reconcileRows (DAE)', () => {
  // s = x + y and s = k: x is solved implicitly, while k is a parameter.
  const math = analysis({
    referenced: ['s', 'x', 'y', 'k'],
    assigned: ['s'],
    declared: ['s', 'x', 'y', 'k'].map((name) => ({ name, units: 'volt', interface: '', initialValue: '' })),
    algebraic: [
      { target: 's', uses: ['x', 'y'] },
      { target: 's', uses: ['k'] },
    ],
  })

  it('makes what the DAE solves implicitly a variable, and what has a value a constant', () => {
    const rows = byName(reconcileRows(math, [], { defaults: new Map([['k', '3'], ['y', '1']]) }))
    expect(rows).toMatchObject({ s: { type: 'variable' }, x: { type: 'variable' }, y: { type: 'constant' }, k: { type: 'constant' } })
  })

  it('keeps the unknown it chose before, and gives it up to a value someone enters', () => {
    const previous = [
      { name: 'x', type: 'constant', value: '2' },
      { name: 'y', type: 'variable' },
      { name: 'k', type: 'constant', value: '3' },
    ]
    expect(byName(reconcileRows(math, previous))).toMatchObject({ x: { type: 'constant' }, y: { type: 'variable' } })
    expect(byName(reconcileRows(math, previous.slice(1)))).toMatchObject({ y: { type: 'variable' } })
  })

  it('keeps a cleared constant the math has a value for a constant, left blank to be reported missing', () => {
    const previous = [
      { name: 'x', type: 'constant', value: '2' },
      { name: 'y', type: 'constant', value: '1' },
      { name: 'k', type: 'constant', value: '' },
    ]
    const rows = byName(reconcileRows(math, previous, { defaults: new Map([['k', '3']]) }))
    expect(rows.k).toMatchObject({ type: 'constant', value: '' })
  })

  it('keeps what the DAE solves implicitly a variable when a port carries it', () => {
    const rows = [
      { name: 's', type: 'variable' },
      { name: 'x', type: 'variable' },
      { name: 'y', type: 'constant', value: '1' },
      { name: 'k', type: 'constant', value: '3' },
    ]
    applyPortTypes(rows, math, new Set(['x', 'k']))
    expect(byName(rows)).toMatchObject({ x: { type: 'variable' }, y: { type: 'constant' }, k: { type: 'constant' } })
  })
})

describe('reconcileRows (defaults)', () => {
  const math = analysis({
    referenced: ['x', 'x_init', 'k', 'g'],
    stateVariables: ['x'],
    declared: [
      { name: 'x', units: 'metre', interface: '', initialValue: 'x_init' },
      { name: 'x_init', units: 'metre', interface: '', initialValue: '' },
    ],
  })
  const defaults = new Map([['x_init', '1.5'], ['k', '2'], ['g', '3']])

  it('fills rows that have no value from the defaults, including a state initialiser', () => {
    const rows = byName(reconcileRows(math, [{ name: 'k', value: null, type: 'constant' }], { defaults }))
    expect(rows.x).toMatchObject({ stateRole: 'state', initialiser: 'x_init' })
    expect(rows.x_init.value).toBe('1.5')
    expect(rows.k.value).toBe('2')
    expect(rows.g.value).toBe('3')
  })

  it('keeps a value someone entered or cleared', () => {
    const previous = [
      { name: 'k', value: '9', type: 'constant' },
      { name: 'g', value: '', type: 'constant' },
    ]
    const rows = byName(reconcileRows(math, previous, { defaults }))
    expect(rows.k.value).toBe('9')
    expect(rows.g.value).toBe('')
  })
})

describe('findUnusedDeclared', () => {
  const declare = (name, initialValue = '') => ({ name, units: 'metre', interface: '', initialValue })

  it('lists declared names no equation uses, in declaration order', () => {
    const math = analysis({
      declared: [declare('x', 'x0'), declare('cAMP'), declare('k', '0.5'), declare('N_avo')],
      referenced: ['x', 'k'],
      stateVariables: ['x'],
    })
    expect(findUnusedDeclared(math)).toEqual(['cAMP', 'N_avo'])
  })

  it('leaves out initialisers, which their state brings', () => {
    const math = analysis({ declared: [declare('x', 'x0'), declare('x0', '1')], referenced: ['x'], stateVariables: ['x'] })
    expect(findUnusedDeclared(math)).toEqual([])
  })

  it('gives nothing without an analysis', () => {
    expect(findUnusedDeclared(null)).toEqual([])
  })

  it('keeps a row reconciled from math that still declares it', () => {
    const math = analysis({ declared: [declare('cAMP')], referenced: [] })
    const previous = [{ name: 'cAMP', units: 'dimensionless', value: '0.01', type: 'constant', data_reference: 'user_defined' }]
    expect(byName(reconcileRows(math, previous)).cAMP).toMatchObject({ value: '0.01', data_reference: 'user_defined' })
    expect(reconcileRows(analysis(), previous)).toEqual([])
  })
})

describe('fillBlankValues', () => {
  it('fills only blank values, leaving the rows given untouched', () => {
    const rows = [
      { name: 'a', value: '' },
      { name: 'b', value: '2' },
      { name: 'c' },
      { name: 'd', value: '' },
    ]
    const filled = fillBlankValues(rows, new Map([['a', '1'], ['b', '9'], ['c', '3']]))

    expect(filled.map((row) => row.value)).toEqual(['1', '2', '3', ''])
    expect(rows[0].value).toBe('')
    expect(filled[1]).toBe(rows[1])
  })
})

describe('keepDefaults', () => {
  it("keeps a module's defaults for the variables it had, and takes the source's values only for new ones", () => {
    const previous = new Map([
      ['kappa', '10'],
      ['gone', '2'],
    ])
    const values = new Map([
      ['kappa', '1'],
      ['c', '3'],
    ])
    expect(keepDefaults(values, previous)).toEqual(
      new Map([
        ['kappa', '10'],
        ['c', '3'],
      ])
    )
    expect(keepDefaults(values, new Map())).toEqual(values)
  })
})
