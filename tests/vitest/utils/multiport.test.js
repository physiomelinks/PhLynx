import { readdirSync, readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { normaliseConfig, normalisePorts, restorePorts } from '../../../src/utils/config.js'
import {
  canBeOnlyPort,
  couplingConflicts,
  cycleMultiportType,
  isMultiport,
  multiplyFactor,
  multiportSummary,
  parseMultiport,
  parseMultiportStrict,
  setOnlyOnePort,
  restorePortVariables,
  unparseMultiport,
  setMultiport,
  setPortVariables,
  setVariableFactor,
  variableTypes,
} from '../../../src/utils/multiport.js'

const port = (variables, multiportType, multiplyFactor) => ({ label: 'p', variables, multiportType, multiplyFactor })

describe('parseMultiport', () => {
  it.each([
    ['sum', 'Sum'],
    ['SUM', 'Sum'],
    [true, 'True'],
    ['true', 'True'],
    ['multiply', 'Multiply'],
    ['None', 'None'],
    ['False', 'None'],
    [undefined, 'None'],
  ])('reads %j as %j', (value, expected) => {
    expect(parseMultiport(value)).toBe(expected)
  })

  it('copies a per-variable list as written', () => {
    const list = ['sum', 'True']
    expect(parseMultiport(list)).toEqual(list)
    expect(parseMultiport(list)).not.toBe(list)
  })

  it('reads an all-None list as None, as old workspaces stored a single-connection port', () => {
    expect(parseMultiport(['None', false])).toBe('None')
    expect(parseMultiport([null, 'none'])).toBe('None')
  })

  it('keeps a list whose entries all agree as a list', () => {
    expect(parseMultiport(['sum', 'SUM'])).toEqual(['sum', 'SUM'])
    expect(parseMultiport(['True', 'True'])).toEqual(['True', 'True'])
  })
})

describe('parseMultiportStrict', () => {
  const read = (multi_port, variables = ['a']) => parseMultiportStrict({ port_type: 'p', variables, multi_port }, 'entry (t, s)')

  it.each([
    [undefined, 'None'],
    [null, 'None'],
    [false, 'None'],
    [true, 'True'],
    ['true', 'True'],
    ['Sum', 'Sum'],
    ['MULTIPLY', 'Multiply'],
  ])('reads %j as %j, as CA does', (value, expected) => {
    expect(read(value)).toBe(expected)
  })

  it("keeps a list as a list, in CA's spelling", () => {
    expect(read(['sum', 'SUM'], ['a', 'b'])).toEqual(['sum', 'sum'])
    expect(read(['True', true], ['a', 'b'])).toEqual(['True', 'True'])
    expect(read(['Multiply', 'True'], ['a', 'b'])).toEqual(['multiply', 'True'])
  })

  it.each([
    ['yes', ['a'], 'port "p" has multi_port "yes". It must be "True", "Sum" or "Multiply" (any case), true/false, or a list'],
    ['None', ['a'], 'port "p" has multi_port "None". It must be'],
    ['False', ['a'], 'port "p" has multi_port "False". It must be'],
    [1, ['a'], 'port "p" has multi_port 1. It must be'],
    ['sum', [], 'port "p" has multi_port "sum" but no variables. A "Sum" port must map at least one variable.'],
    ['Multiply', ['a', 'b'], 'port "p" has multi_port "Multiply" but variables ["a","b"]. A "Multiply" port must map exactly one variable.'],
    [['sum'], ['a', 'b'], 'port "p" has a list-form multi_port ["sum"] of length 1, but 2 variables ["a","b"].'],
    [['sum', 'true'], ['a', 'b'], 'port "p" has multi_port entry "true" for variable "b". List-form entries must be "sum", "True" or "multiply".'],
    [['sum', null], ['a', 'b'], 'port "p" has multi_port entry null for variable "b"'],
    [['sum', false], ['a', 'b'], 'port "p" has multi_port entry false for variable "b"'],
    [['None', 'sum'], ['a', 'b'], 'port "p" has multi_port entry "None" for variable "a"'],
  ])("refuses %j on %j with CA's message", (value, variables, message) => {
    expect(() => read(value, variables)).toThrow(`entry (t, s): ${message}`)
  })
})

describe('unparseMultiport', () => {
  const written = (variables, multiportType) => unparseMultiport({ variables, multiportType })

  it('writes a list as a list, even when its entries agree', () => {
    expect(written(['a', 'b'], ['sum', 'sum'])).toEqual(['sum', 'sum'])
    expect(written(['a', 'b'], ['True', 'True'])).toEqual(['True', 'True'])
  })

  it("writes a list's entries as CA takes them, a None entry as True", () => {
    expect(written(['a', 'b', 'c'], ['SUM', null, 'true'])).toEqual(['sum', 'True', 'True'])
    expect(written(['a', 'b'], [null, 'None'])).toBeUndefined()
  })

  it('writes a whole-port value, as a list for a Sum or Multiply over several variables', () => {
    expect(written(['a', 'b'], 'True')).toBe('True')
    expect(written(['a'], 'Sum')).toBe('Sum')
    expect(written(['a'], 'Multiply')).toBe('Multiply')
    expect(written(['a', 'b'], 'Multiply')).toEqual(['multiply', 'multiply'])
    expect(written(['a'], 'None')).toBeUndefined()
    expect(written(['a'], 'yes')).toBeUndefined()
  })
})

describe('variableTypes', () => {
  it('applies a whole-port value to every variable', () => {
    expect(variableTypes(port(['a', 'b'], 'Sum'))).toEqual(['Sum', 'Sum'])
    expect(variableTypes(port(['a'], undefined))).toEqual(['None'])
  })

  it('reads a list one entry per variable, ignoring case', () => {
    expect(variableTypes(port(['a', 'b', 'c'], ['sum', 'TRUE', 'Multiply']))).toEqual(['Sum', 'True', 'Multiply'])
  })

  it('reads None beside the other types as True', () => {
    expect(variableTypes(port(['a', 'b', 'c'], ['sum', 'None', false]))).toEqual(['Sum', 'True', 'True'])
  })

  it('rejects a list of the wrong length or with an unknown entry', () => {
    expect(() => variableTypes(port(['a', 'b'], ['sum']))).toThrow(/1 multiport entries for 2 variables/)
    expect(() => variableTypes(port(['a'], ['add']))).toThrow(/unknown multiport "add" for "a"/)
  })
})

describe('multiplyFactor', () => {
  it('reads a whole-port or per-variable factor, 1 when unset', () => {
    expect(multiplyFactor(port(['a', 'b'], 'Multiply', 2), 1)).toBe(2)
    expect(multiplyFactor(port(['a', 'b'], ['multiply', 'multiply'], [2, 3]), 1)).toBe(3)
    expect(multiplyFactor(port(['a'], 'Multiply'), 0)).toBe(1)
  })

  it('rejects a factor that is not a number', () => {
    expect(() => multiplyFactor(port(['a'], 'Multiply', 'x'), 0)).toThrow(/"a" needs a numeric multiply factor/)
  })
})

describe('couplingConflicts', () => {
  it('accepts a sum fed by plain or multiplied variables', () => {
    expect(couplingConflicts(port(['v_sum', 'u'], ['sum', 'True']), port(['v', 'u'], 'None'))).toEqual([])
    expect(couplingConflicts(port(['q'], 'Multiply'), port(['total'], 'Sum'))).toEqual([])
    expect(couplingConflicts(port(['a', 'b'], 'True'), port(['a'], 'None'))).toEqual([])
  })

  it('names the pairs that are both Sum or both Multiply', () => {
    expect(couplingConflicts(port(['x', 'y'], ['sum', 'multiply']), port(['p', 'q'], ['sum', 'multiply']))).toEqual([
      '"x" and "p" are both Sum variables.',
      '"y" and "q" are both Multiply variables.',
    ])
  })

  it('needs as many variables on both sides to sum or multiply', () => {
    expect(couplingConflicts(port(['x', 'y'], ['sum', 'True']), port(['p'], 'None'))).toEqual([
      'Ports "p" and "p" need the same number of variables to sum or multiply.',
    ])
  })

  it('reports a malformed list', () => {
    expect(couplingConflicts(port(['x'], ['sum', 'True']), port(['p'], 'None'))).toEqual([
      'Port "p" has 2 multiport entries for 1 variables.',
    ])
  })
})

describe('setMultiport', () => {
  it('makes every variable True for several connections, or None for one', () => {
    const p = port(['a', 'b'], ['sum', 'multiply'], 2)
    setMultiport(p, false)
    expect(p.multiportType).toBe('None')
    expect(isMultiport(p)).toBe(false)
    setMultiport(p, true)
    expect(p.multiportType).toBe('True')
    expect(isMultiport(p)).toBe(true)
  })
})

describe('cycleMultiportType', () => {
  it('moves one variable through True, Sum and Multiply, never None', () => {
    const p = port(['a'], 'True')
    const seen = []
    for (let i = 0; i < 3; i++) {
      cycleMultiportType(p, 'a')
      seen.push(p.multiportType)
    }
    expect(seen).toEqual(['Sum', 'Multiply', 'True'])
  })

  it('changes only the clicked variable, storing one value when they agree', () => {
    const p = port(['a', 'b'], 'True')
    cycleMultiportType(p, 'a')
    expect(p.multiportType).toEqual(['sum', 'True'])
    cycleMultiportType(p, 'b')
    expect(p.multiportType).toBe('Sum')
  })

  it('gives a new Multiply variable a factor of 1, keeping the others', () => {
    const p = port(['a', 'b'], ['multiply', 'sum'], 2)
    cycleMultiportType(p, 'b')
    expect(p).toMatchObject({ multiportType: 'Multiply', multiplyFactor: [2, 1] })
  })
})

describe('setVariableFactor', () => {
  it('stores one factor until the Multiply variables differ', () => {
    const p = port(['a', 'b', 'c'], ['multiply', 'multiply', 'True'], 2)
    setVariableFactor(p, 'b', 2)
    expect(p.multiplyFactor).toBe(2)
    setVariableFactor(p, 'b', 3)
    expect(p.multiplyFactor).toEqual([2, 3, null])
  })
})

describe('restorePortVariables', () => {
  it('puts back removed variables, keeping later changes to the others', () => {
    const p = port(['a', 'b'], ['sum', 'True'])
    const earlier = { ...p }
    setPortVariables(p, ['b'])
    cycleMultiportType(p, 'b')
    restorePortVariables(p, earlier)
    expect(p).toMatchObject({ variables: ['a', 'b'], multiportType: 'Sum' })
  })

  it('follows a rename back', () => {
    const p = port(['x'], 'True')
    const earlier = { ...p }
    setPortVariables(p, ['y'], () => 'x')
    cycleMultiportType(p, 'y')
    restorePortVariables(p, earlier, () => 'y')
    expect(p).toMatchObject({ variables: ['x'], multiportType: 'Sum' })
  })
})

describe('setPortVariables', () => {
  it('keeps each variable with its type and factor through a reorder or removal', () => {
    const p = port(['a', 'b', 'c'], ['multiply', 'sum', 'True'], [2, null, null])
    setPortVariables(p, ['c', 'a', 'b'])
    expect(p).toMatchObject({ variables: ['c', 'a', 'b'], multiportType: ['True', 'multiply', 'sum'], multiplyFactor: 2 })
    setPortVariables(p, ['b'])
    expect(p).toMatchObject({ variables: ['b'], multiportType: 'Sum' })
  })

  it('adds a variable as True on a multiport and None otherwise', () => {
    const multi = port(['a'], 'Sum')
    setPortVariables(multi, ['a', 'b'])
    expect(multi.multiportType).toEqual(['sum', 'True'])
    const single = port(['a'], 'None')
    setPortVariables(single, ['a', 'b'])
    expect(single.multiportType).toBe('None')
  })

  it('keeps a port with no variables yet a multiport', () => {
    const p = port([], 'True')
    setPortVariables(p, ['a', 'b'])
    expect(p.multiportType).toBe('True')
  })

  it('follows a rename', () => {
    const p = port(['a', 'b'], ['sum', 'True'])
    setPortVariables(p, ['x', 'b'], (name) => (name === 'x' ? 'a' : name))
    expect(p.multiportType).toEqual(['sum', 'True'])
  })

  it('keeps the whole-port value when every variable is removed', () => {
    const p = port(['a'], 'Sum')
    setPortVariables(p, [])
    expect(p).toMatchObject({ variables: [], multiportType: 'Sum' })
  })
})

it('round-trips a per-variable multi_port through a bundled config', () => {
  const configs = JSON.parse(readFileSync('src/assets/module_configs/BG.json', 'utf8'))
  const config = structuredClone(configs.find((c) => c.module_type === 'Nout_junction' && c.module_subtype === 'pv_simple'))
  config.exit_ports[0].multi_port = ['sum', 'True']

  const module = normaliseConfig(config)
  const exitPort = module.ports.find((p) => p.portType === 'exit_ports')
  expect(variableTypes(exitPort)).toEqual(['Sum', 'True'])
  expect(restorePorts(module.ports).exit_ports[0].multi_port).toEqual(['sum', 'True'])
})

it.each(readdirSync('src/assets/module_configs'))('reads every entry of bundled %s strictly, as the built-in library does', (file) => {
  const entries = JSON.parse(readFileSync(`src/assets/module_configs/${file}`, 'utf8'))
  for (const entry of entries) expect(() => normaliseConfig(entry)).not.toThrow()
})

describe('multi_port lists through a CA module config', () => {
  const roundTrip = (multi_port, variables) =>
    restorePorts(normaliseConfig({ module_type: 't', module_subtype: 's', general_ports: [{ port_type: 'p', variables, multi_port }] }).ports)
      .general_ports[0].multi_port

  it('writes back a list whose entries agree as the list it was', () => {
    expect(roundTrip(['sum', 'sum'], ['v_in', 'w_in'])).toEqual(['sum', 'sum'])
    expect(roundTrip(['True', 'True'], ['a', 'b'])).toEqual(['True', 'True'])
    expect(roundTrip(['sum'], ['q'])).toEqual(['sum'])
  })

  it("writes back a list in CA's spelling", () => {
    expect(roundTrip([true, 'SUM', 'Multiply'], ['a', 'b', 'c'])).toEqual(['True', 'sum', 'multiply'])
  })

  it("refuses a config CA refuses, with CA's message", () => {
    expect(() => roundTrip('yes', ['a'])).toThrow('module config entry (t, s): port "p" has multi_port "yes".')
  })

  it('reads an old workspace config leniently', () => {
    const [p] = normalisePorts({ general_ports: [{ port_type: 'p', variables: ['a'], multi_port: 'yes' }] })
    expect(p.multiportType).toBe('None')
  })

  describe('as its port is edited', () => {
    const editedRoundTrip = (multi_port, variables, edit) => {
      const { ports } = normaliseConfig({ module_type: 't', module_subtype: 's', general_ports: [{ port_type: 'p', variables, multi_port }] })
      edit(ports[0])
      return restorePorts(ports).general_ports[0].multi_port
    }
    const cycleBack = (p) => [0, 1, 2].forEach(() => cycleMultiportType(p, 'a'))

    it('keeps a list a list when its variables come to agree', () => {
      expect(editedRoundTrip(['True', 'True'], ['a', 'b'], cycleBack)).toEqual(['True', 'True'])
      expect(editedRoundTrip(['sum', 'True'], ['a', 'b'], (p) => cycleMultiportType(p, 'b'))).toEqual(['sum', 'sum'])
    })

    it('keeps a list a list when it takes one connection and then several again', () => {
      expect(editedRoundTrip(['sum', 'sum'], ['a', 'b'], (p) => setMultiport(p, false))).toBeUndefined()
      const again = (p) => {
        setMultiport(p, false)
        setMultiport(p, true)
      }
      expect(editedRoundTrip(['sum', 'sum'], ['a', 'b'], again)).toEqual(['True', 'True'])
    })

    it('keeps a list a list when a variable is added', () => {
      expect(editedRoundTrip(['True'], ['a'], (p) => setPortVariables(p, ['a', 'b']))).toEqual(['True', 'True'])
    })

    it('keeps a whole-port value whole', () => {
      expect(editedRoundTrip('True', ['a', 'b'], cycleBack)).toBe('True')
      expect(editedRoundTrip('True', ['a', 'b'], (p) => setMultiport(p, true))).toBe('True')
    })
  })
})

describe('multiply_factor in a CA module config', () => {
  const exported = (ports) => restorePorts(ports.map((p) => ({ portType: 'general_ports', label: 'p', ...p })))
  const roundTrip = (configPort) => normaliseConfig({ general_ports: [configPort] }).ports[0]

  it("writes one factor for a port's Multiply variables, and reads it back", () => {
    const [port] = exported([{ variables: ['q'], multiportType: 'Multiply', multiplyFactor: 2.5 }]).general_ports
    expect(port).toEqual({ port_type: 'p', variables: ['q'], multi_port: 'Multiply', multiply_factor: 2.5 })
    expect(roundTrip(port)).toMatchObject({ multiportType: 'Multiply', multiplyFactor: 2.5 })
    expect(multiplyFactor(roundTrip(port), 0)).toBe(2.5)
  })

  it('writes the default factor of 1 for a Multiply port with none set', () => {
    const [port] = exported([{ variables: ['q'], multiportType: 'Multiply' }]).general_ports
    expect(port.multiply_factor).toBe(1)
  })

  it('writes a per-variable list as a list, null for the variables that are not Multiply', () => {
    const [port] = exported([
      { variables: ['a', 'b', 'c'], multiportType: ['multiply', 'True', 'multiply'], multiplyFactor: [3, 4, 3] },
    ]).general_ports
    expect(port.multiply_factor).toEqual([3, null, 3])
  })

  it('writes a per-variable list, null for the others, when the factors differ, and reads it back', () => {
    const [port] = exported([
      { variables: ['a', 'b', 'c'], multiportType: ['multiply', 'sum', 'multiply'], multiplyFactor: [2, 7, '0.5'] },
    ]).general_ports
    expect(port).toMatchObject({ multi_port: ['multiply', 'sum', 'multiply'], multiply_factor: [2, null, 0.5] })
    const back = roundTrip(port)
    expect([0, 1, 2].map((i) => multiplyFactor(back, i))).toEqual([2, 1, 0.5])
    expect(exported([back]).general_ports[0].multiply_factor).toEqual([2, null, 0.5])
  })

  it('writes a whole-port Sum or Multiply over several variables as a list, as CA needs', () => {
    const ports = exported([
      { variables: ['a', 'b'], multiportType: 'Multiply', multiplyFactor: [2, 0.5] },
      { variables: ['a', 'b'], multiportType: 'Sum' },
      { variables: ['a'], multiportType: 'Sum' },
    ]).general_ports
    expect(ports.map(({ multi_port, multiply_factor }) => [multi_port, multiply_factor])).toEqual([
      [['multiply', 'multiply'], [2, 0.5]],
      [['sum', 'sum'], undefined],
      ['Sum', undefined],
    ])
  })

  it('writes no factor on a port with no Multiply variable, as CA refuses one there', () => {
    const ports = exported([
      { variables: ['q'], multiportType: 'Sum', multiplyFactor: 1 },
      { variables: ['q'], multiportType: 'None', multiplyFactor: 4 },
    ]).general_ports
    expect(ports.map((p) => 'multiply_factor' in p)).toEqual([false, false])
  })

  it('reads a config port with no factor as factor 1', () => {
    expect(multiplyFactor(roundTrip({ port_type: 'p', variables: ['q'], multi_port: 'Multiply' }), 0)).toBe(1)
  })
})

describe('multiportSummary', () => {
  const own = (variables, multiportType, multiplyFactor, label = 'own') => ({
    label,
    portType: 'general_ports',
    variables,
    multiportType,
    multiplyFactor,
  })
  const other = (variables, multiportType, multiplyFactor, label = 'other') => ({
    label,
    portType: 'general_ports',
    variables,
    multiportType,
    multiplyFactor,
  })
  const edge = (id, source, target, sourcePort, targetPort) => ({ id, source, target, data: { couplings: [{ sourcePort, targetPort }] } })
  const names = { hub: 'Hub', a: 'Leaf A', b: 'Leaf B' }
  const nameOf = (id) => names[id] ?? id
  /** The summary for node hub, its ports unedited. */
  const summarise = (ports, edges) =>
    multiportSummary('hub', edges, { nameOf, ownPorts: ports.map((port) => ({ original: port, current: port })) })
  const brief = (entry) => entry.terms.map(({ nodeId, variable, factor, role }) => ({ nodeId, variable, factor, role }))

  it('sums the paired variable of every connection, on either end of the edge', () => {
    const hub = own(['v_sum'], 'Sum')
    const [entry] = summarise(
      [hub],
      [edge('e1', 'hub', 'a', hub, other(['v'], 'None')), edge('e2', 'b', 'hub', other(['w'], 'True'), hub)]
    )
    expect(entry).toMatchObject({ variable: 'v_sum', portLabel: 'own', type: 'Sum', issues: [], pending: false })
    expect(entry.terms).toEqual([
      { nodeId: 'a', nodeName: 'Leaf A', edgeId: 'e1', portLabel: 'other', variable: 'v', factor: 1, role: 'term' },
      { nodeId: 'b', nodeName: 'Leaf B', edgeId: 'e2', portLabel: 'other', variable: 'w', factor: 1, role: 'term' },
    ])
  })

  it("scales a summed term by a Multiply neighbour's factor", () => {
    const hub = own(['v_sum'], 'Sum')
    const [entry] = summarise([hub], [edge('e1', 'hub', 'a', hub, other(['v'], 'Multiply', 2))])
    expect(brief(entry)).toEqual([{ nodeId: 'a', variable: 'v', factor: 2, role: 'term' }])
  })

  it('sends a Multiply variable times its factor to a plain or Sum neighbour', () => {
    const hub = own(['q'], 'Multiply', 3)
    const [entry] = summarise(
      [hub],
      [edge('e1', 'hub', 'a', hub, other(['q_in'], 'None')), edge('e2', 'hub', 'b', hub, other(['q_sum'], 'Sum'))]
    )
    expect(entry).toMatchObject({ type: 'Multiply', factor: 3 })
    expect(brief(entry)).toEqual([
      { nodeId: 'a', variable: 'q_in', factor: 3, role: 'scaled' },
      { nodeId: 'b', variable: 'q_sum', factor: 3, role: 'feedsSum' },
    ])
  })

  it('lists only Sum and Multiply variables of a per-variable port, pairing by position', () => {
    const hub = own(['v_sum', 'u', 'q'], ['sum', 'True', 'multiply'], [null, null, 4])
    const entries = summarise([hub], [edge('e1', 'hub', 'a', hub, other(['v', 'u', 'q_in'], 'True'))])
    expect(entries.map(({ variable, type }) => [variable, type])).toEqual([
      ['v_sum', 'Sum'],
      ['q', 'Multiply'],
    ])
    expect(brief(entries[0])).toEqual([{ nodeId: 'a', variable: 'v', factor: 1, role: 'term' }])
    expect(brief(entries[1])).toEqual([{ nodeId: 'a', variable: 'q_in', factor: 4, role: 'scaled' }])
  })

  it('lists a Sum variable nothing is connected to with no terms', () => {
    const [entry] = summarise([own(['v_sum'], 'Sum')], [])
    expect(entry).toMatchObject({ variable: 'v_sum', terms: [], issues: [] })
  })

  it('ignores plain variables, plain ports and edges that do not reach the node', () => {
    const hub = own(['v_sum'], 'Sum')
    const entries = summarise(
      [hub, own(['u'], 'True', undefined, 'shared')],
      [edge('e1', 'a', 'b', other(['v'], 'None'), other(['v'], 'None'))]
    )
    expect(entries).toHaveLength(1)
    expect(entries[0].terms).toEqual([])
  })

  it('reads both ends of an edge from the node to itself', () => {
    const hub = own(['v_sum'], 'Sum')
    const loop = own(['v'], 'None', undefined, 'loop')
    const [entry] = summarise([hub, loop], [edge('e1', 'hub', 'hub', hub, loop)])
    expect(brief(entry)).toEqual([{ nodeId: 'hub', variable: 'v', factor: 1, role: 'term' }])
  })

  it.each([
    ['Sum', 'Sum'],
    ['Multiply', 'Multiply'],
  ])('reports a %s variable paired with another %s variable', (type) => {
    const hub = own(['x'], type, 2)
    const [entry] = summarise([hub], [edge('e1', 'hub', 'a', hub, other(['y'], type, 2))])
    expect(entry).toMatchObject({ terms: [], connected: true })
    expect(entry.issues).toEqual([`"x" and "y" are both ${type} variables.`])
  })

  it('reports a conflict once however many neighbours repeat it', () => {
    const hub = own(['x'], 'Sum')
    const [entry] = summarise([hub], ['a', 'b'].map((id) => edge(id, 'hub', id, hub, other(['y'], 'Sum'))))
    expect(entry.issues).toEqual(['"x" and "y" are both Sum variables.'])
  })

  it('notes a Sum variable that another of the node\'s ports connects', () => {
    const hub = own(['x'], 'Sum', undefined, 'unused')
    const shared = own(['x'], 'True', undefined, 'shared')
    const [entry] = summarise([hub, shared], [edge('e1', 'hub', 'a', shared, other(['y'], 'None'))])
    expect(entry).toMatchObject({ terms: [], connected: false, linkedElsewhere: true })
  })

  it('reports ports of different lengths', () => {
    const hub = own(['v_sum', 'u'], ['sum', 'True'])
    const [entry] = summarise([hub], [edge('e1', 'hub', 'a', hub, other(['v'], 'None'))])
    expect(entry.issues).toEqual(['Ports "own" and "other" need the same number of variables to sum or multiply.'])
  })

  it('reports malformed types and factors instead of throwing', () => {
    const hub = own(['q'], 'Multiply', 'lots')
    const [entry] = summarise([hub], [edge('e1', 'hub', 'a', hub, other(['q_in', 'x'], ['sum']))])
    expect(entry.factor).toBeNull()
    expect(entry.issues).toEqual([
      'Port "own" variable "q" needs a numeric multiply factor.',
      'Port "other" has 1 multiport entries for 2 variables.',
    ])
  })

  it('gives a variable summed through two connected ports one entry, as export writes one equation', () => {
    const first = own(['v_sum'], 'Sum', undefined, 'in')
    const second = own(['v_sum'], 'Sum', undefined, 'out')
    const entries = summarise(
      [first, second],
      [edge('e1', 'hub', 'a', first, other(['v'], 'None')), edge('e2', 'hub', 'b', second, other(['w'], 'None'))]
    )
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ variable: 'v_sum', portLabel: 'in, out', issues: [], connected: true })
    expect(brief(entries[0])).toEqual([
      { nodeId: 'a', variable: 'v', factor: 1, role: 'term' },
      { nodeId: 'b', variable: 'w', factor: 1, role: 'term' },
    ])
  })

  it('keeps a Sum and a Multiply entry on one variable apart', () => {
    const entries = summarise([own(['x'], 'Sum', undefined, 's'), own(['x'], 'Multiply', 2, 'm')], [])
    expect(entries.map(({ variable, type }) => [variable, type])).toEqual([
      ['x', 'Sum'],
      ['x', 'Multiply'],
    ])
  })

  it('does not change its inputs', () => {
    const hub = own(['v_sum'], 'Sum')
    const edges = [edge('e1', 'hub', 'a', hub, other(['v'], 'Multiply', 'bad'))]
    const frozen = structuredClone(edges)
    summarise([hub], edges)
    expect(edges).toEqual(frozen)
  })

  describe('as the ports are edited', () => {
    const saved = own(['v', 'u'], 'True')
    const edges = [edge('e1', 'hub', 'a', saved, other(['w', 'u'], 'None'))]

    it('reads types and factors from the edited port and connections from the saved one', () => {
      const current = { ...saved, variables: ['v_renamed', 'u'], multiportType: ['multiply', 'True'], multiplyFactor: 5 }
      const [entry] = multiportSummary('hub', edges, { nameOf, ownPorts: [{ original: saved, current }] })
      expect(entry).toMatchObject({ variable: 'v_renamed', type: 'Multiply', factor: 5, pending: false })
      expect(brief(entry)).toEqual([{ nodeId: 'a', variable: 'w', factor: 5, role: 'scaled' }])
    })

    it.each([
      ['label', { label: 'renamed' }],
      ['type', { portType: 'exit_ports' }],
    ])('marks a port whose %s changed as pending, since saving recouples it', (_, change) => {
      const current = { ...saved, multiportType: 'Sum', ...change }
      const entries = multiportSummary('hub', edges, { nameOf, ownPorts: [{ original: saved, current }] })
      expect(entries.every((entry) => entry.pending && !entry.terms.length)).toBe(true)
    })

    it('marks a port added, or given other variables, as pending, with no terms', () => {
      const added = own(['x'], 'Sum', undefined, 'new')
      const grown = { ...saved, variables: ['v', 'u', 'z'], multiportType: 'Sum' }
      const entries = multiportSummary('hub', edges, {
        nameOf,
        ownPorts: [
          { original: undefined, current: added },
          { original: saved, current: grown },
        ],
      })
      expect(entries.every((entry) => entry.pending && !entry.terms.length)).toBe(true)
      expect(entries.map((entry) => entry.variable)).toEqual(['x', 'v', 'u', 'z'])
    })
  })
})

describe('annotated ports', () => {
  const annotated = (subject, variables, multiportType) => ({
    portType: 'general_ports',
    label: '',
    variables,
    multiportType,
    annotation: { subject, variable: variables[0], role: 'aggregator', source: { kind: 'sidecar' } },
  })

  it('are named by their variables in messages', () => {
    expect(() => variableTypes(annotated('m#c.v', ['v'], ['sum', 'sum']))).toThrow('Port "v" has 2 multiport entries')
    expect(couplingConflicts(annotated('m#a', ['a', 'b'], 'Sum'), annotated('m#c', ['c'], 'None'))[0]).toBe(
      'Ports "a, b" and "c" need the same number of variables to sum or multiply.'
    )
  })

  it('find their terms by identity, though their labels are all empty', () => {
    const sum = annotated('m#c.v_Na', ['v_Na'], 'Sum')
    const other = annotated('m#c.v_K', ['v_K'], 'Sum')
    const reader = (subject, variable) => ({ ...annotated(subject, [variable], 'None') })
    const edges = [
      {
        id: 'e1',
        source: 's',
        target: 'c',
        data: { couplings: [{ sourcePort: reader('m#s.v_Na_i', 'v_Na_i'), targetPort: sum }] },
      },
      {
        id: 'e2',
        source: 'k',
        target: 'c',
        data: { couplings: [{ sourcePort: reader('m#k.v_K_i', 'v_K_i'), targetPort: other }] },
      },
    ]
    const entries = multiportSummary('c', edges, {
      ownPorts: [
        { original: sum, current: sum },
        { original: other, current: other },
      ],
    })
    const summary = entries.map(({ variable, portLabel, terms }) => [variable, portLabel, terms.map((t) => t.variable)])
    expect(summary).toEqual([
      ['v_Na', 'v_Na', ['v_Na_i']],
      ['v_K', 'v_K', ['v_K_i']],
    ])
  })

  it('give one entry beside the label port they hide on the same variable', () => {
    // The enterocyte: v_Na summed through its module-config port and through the annotated port its side-car adds.
    const label = { portType: 'general_ports', label: 'v_Na_int', variables: ['v_Na'], multiportType: 'Sum' }
    const sum = annotated('m#c.v_Na', ['v_Na'], 'Sum')
    const reader = { portType: 'general_ports', label: 'v_Na_int', variables: ['v_Na_i'], multiportType: 'None' }
    const edges = [{ id: 'e1', source: 's', target: 'c', data: { couplings: [{ sourcePort: reader, targetPort: label }] } }]
    const ports = [label, sum].map((port) => ({ original: port, current: port }))

    const entries = multiportSummary('c', edges, { ownPorts: ports })

    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ variable: 'v_Na', type: 'Sum', connected: true, linkedElsewhere: false })
    expect(entries[0].terms.map((t) => t.variable)).toEqual(['v_Na_i'])
  })

  it('give one empty entry when neither port on the variable is connected', () => {
    const label = { portType: 'general_ports', label: 'v_K_int', variables: ['v_K'], multiportType: 'Sum' }
    const sum = annotated('m#c.v_K', ['v_K'], 'Sum')
    const ports = [label, sum].map((port) => ({ original: port, current: port }))

    const entries = multiportSummary('c', [], { ownPorts: ports })

    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ variable: 'v_K', terms: [], connected: false, linkedElsewhere: false })
  })
})

describe('port options round-trip through a config', () => {
  const entry = {
    module_type: 't',
    module_subtype: 's',
    component_file: 'f.cellml',
    component_type: 'c',
    exit_ports: [{ port_type: 'p', variables: ['a', 'b'], multi_port: ['multiply', 'sum'], multiply_factor: [2, null], only_one_port: true }],
  }

  it('keeps multiply_factor and only_one_port', () => {
    const module = normaliseConfig(entry)
    expect(restorePorts(module.ports).exit_ports[0]).toEqual(entry.exit_ports[0])
  })

  it('leaves multiply_factor out beside a port with no Multiply', () => {
    const module = normaliseConfig(entry)
    module.ports[0].multiportType = 'Sum'
    expect(restorePorts(module.ports).exit_ports[0]).not.toHaveProperty('multiply_factor')
  })
})

describe('only_one_port', () => {
  it('can be set on an unannotated entrance or general port, where CA reads it', () => {
    expect(canBeOnlyPort({ portType: 'entrance_ports' })).toBe(true)
    expect(canBeOnlyPort({ portType: 'general_ports' })).toBe(true)
    expect(canBeOnlyPort({ portType: 'exit_ports' })).toBe(false)
    expect(canBeOnlyPort({ portType: 'general_ports', annotation: { subject: 's' } })).toBe(false)
  })

  it('is set as true and cleared by leaving the key out, and survives a config round trip', () => {
    const port = { portType: 'entrance_ports', label: 'NS', variables: ['a'], multiportType: 'None' }
    setOnlyOnePort(port, true)
    expect(port.onlyOnePort).toBe(true)
    expect(restorePorts([port]).entrance_ports[0].only_one_port).toBe(true)
    setOnlyOnePort(port, false)
    expect(port).not.toHaveProperty('onlyOnePort')
  })
})
