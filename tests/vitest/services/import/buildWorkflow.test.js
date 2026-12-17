import { describe, expect, it, vi } from 'vitest'

import { buildWorkflowGraph, connectionProblemsNotice } from '../../../../src/services/import/buildWorkflow.js'

const MATH_REF = 'compartment.cellml:compartment'
const param = (value) => ({ value, units: 'mM', data_reference: '', extra: {} })
const set = (ref, value) => ({ ref, globals: new Map(), values: new Map([['c', param(value)]]) })
const sets = new Map([['lumen', set('lumen', '140')], ['lumen_calibrated', set('lumen_calibrated', '150')]])

const modules = new Map([
  [
    'compartment:lumen',
    {
      moduleRef: 'compartment:lumen',
      mathRef: MATH_REF,
      defaultParameterisation: 'lumen',
      ports: [],
      variables: [{ name: 'c', type: 'constant', value: '1', units: 'mM' }],
    },
  ],
])
const instance = (name, parameterisation) => ({
  name,
  module_type: 'compartment',
  module_subtype: 'lumen',
  inp_instances: '',
  out_instances: '',
  ...(parameterisation !== undefined && { parameterisation }),
})

describe('buildWorkflowGraph parameter sets', () => {
  it("seeds each instance from its row's set, else its module's default", () => {
    const { pendingInstances } = buildWorkflowGraph(
      [instance('a'), instance('b', 'lumen_calibrated'), instance('c', '')],
      modules,
      () => null,
      [],
      null,
      () => new Map(),
      (mathRef, ref) => (mathRef === MATH_REF ? (sets.get(ref) ?? null) : null)
    )

    expect(pendingInstances.map((node) => [node.data.parameterisation, node.data.variables[0].value])).toEqual([
      ['lumen', '140'],
      ['lumen_calibrated', '150'],
      ['lumen', '140'],
    ])
  })

  it('keeps the module values without a set lookup', () => {
    const { pendingInstances } = buildWorkflowGraph([instance('a')], modules, () => null, [])
    expect(pendingInstances[0].data).not.toHaveProperty('parameterisation')
    expect(pendingInstances[0].data.variables[0].value).toBe('1')
  })
})

describe('buildWorkflowGraph couplings', () => {
  const port = (portType, label, variable) => ({ portType, label, variables: [variable], multiportType: 'None' })
  const moduleWith = (subtype, ports) => [
    `m:${subtype}`,
    { moduleRef: `m:${subtype}`, mathRef: `m.cellml:${subtype}`, ports, variables: [] },
  ]
  const row = (name, subtype, inputs, outputs) => ({
    name,
    module_type: 'm',
    module_subtype: subtype,
    inp_instances: inputs,
    out_instances: outputs,
  })
  /** Each edge's couplings as 'source.variable>target.variable', by 'source>target'. */
  const coupled = (rows, modules) => {
    const { pendingInstances, pendingEdges } = buildWorkflowGraph(rows, new Map(modules), () => null, [])
    const name = (id) => pendingInstances.find((node) => node.id === id).data.name
    return Object.fromEntries(
      pendingEdges.map((edge) => [
        `${name(edge.source)}>${name(edge.target)}`,
        edge.data.couplings.map((c) => `${c.sourcePort.variables[0]}>${c.targetPort.variables[0]}`),
      ])
    )
  }

  it('gives each output the first free slot, as CA does (#702)', () => {
    const modules = [
      moduleWith('hub', [port('exit_ports', 'v', 's0'), port('exit_ports', 'v', 's1'), port('exit_ports', 'ctrl', 'c')]),
      moduleWith('ctrl', [port('entrance_ports', 'ctrl', 'k')]),
      moduleWith('leaf', [port('entrance_ports', 'v', 'q')]),
    ]
    const rows = [
      row('S', 'hub', '', 'C A B'),
      row('C', 'ctrl', 'S', ''),
      row('A', 'leaf', 'S', ''),
      row('B', 'leaf', 'S', ''),
    ]
    expect(coupled(rows, modules)).toEqual({ 'S>C': ['c>k'], 'S>A': ['s0>q'], 'S>B': ['s1>q'] })
  })

  it('passes through a single general port, one edge in and one out (#701)', () => {
    const modules = [
      moduleWith('w', [port('exit_ports', 'v', 'w')]),
      moduleWith('x', [port('general_ports', 'v', 'x')]),
      moduleWith('y', [port('entrance_ports', 'v', 'y')]),
    ]
    const rows = [row('W', 'w', '', 'X'), row('X', 'x', 'W', 'Y'), row('Y', 'y', 'X', '')]
    expect(coupled(rows, modules)).toEqual({ 'W>X': ['w>x'], 'X>Y': ['x>y'] })
  })

  it("gives a target's entrance slots to its inputs in inp_instances order, wherever their rows are", () => {
    const modules = [
      moduleWith('vessel', [port('exit_ports', 'v', 'q')]),
      moduleWith('heart', [port('entrance_ports', 'v', 'h0'), port('entrance_ports', 'v', 'h1')]),
    ]
    const rows = [row('B', 'vessel', '', 'H'), row('A', 'vessel', '', 'H'), row('H', 'heart', 'A B', '')]
    expect(coupled(rows, modules)).toEqual({ 'B>H': ['q>h1'], 'A>H': ['q>h0'] })
  })

  /** The problems with the connections a load reports (its warnings). */
  const problems = (rows, modules) => buildWorkflowGraph(rows, new Map(modules), () => null, []).warnings

  it('names an undefined input or output in CA\'s words, and builds nothing for it (#699)', () => {
    const modules = [moduleWith('w', [port('exit_ports', 'v', 'w')])]
    expect(problems([row('A', 'w', 'Z', 'Y')], modules)).toEqual([
      'the input module of Z is not defined',
      'the output module of Y is not defined',
    ])
  })

  it('names connection lists that disagree either way, as CA does (#699)', () => {
    const modules = [moduleWith('w', [port('exit_ports', 'v', 'w')]), moduleWith('y', [port('entrance_ports', 'v', 'y')])]
    const wrong = '"A" and "B" are incorrectly connected, check that they have eachother as output/input'
    expect(problems([row('A', 'w', '', 'B'), row('B', 'y', '', '')], modules)).toEqual([wrong])
    expect(problems([row('A', 'w', '', ''), row('B', 'y', 'A', '')], modules)).toEqual([wrong])
    expect(coupled([row('A', 'w', '', 'B'), row('B', 'y', '', '')], modules)).toEqual({})
  })

  it("leaves out a terminal's output that doesn't list it, which CA allows, and says so", () => {
    const modules = [moduleWith('w', [port('exit_ports', 'v', 'w')]), moduleWith('y', [port('entrance_ports', 'v', 'y')])]
    modules.push(['arterial_terminal:w', { ...modules[0][1], moduleRef: 'arterial_terminal:w' }])
    const rows = [{ ...row('T', 'w', '', 'B'), module_type: 'arterial_terminal' }, row('B', 'y', '', '')]
    expect(problems(rows, modules)).toEqual([
      '"B" doesn\'t list the terminal "T" as an input, so the connection is left out',
    ])
  })

  it('names a pair with no matching port in CA\'s words only where CA stops (#699)', () => {
    const modules = [
      moduleWith('both', [port('exit_ports', 'v', 'w'), port('general_ports', 'c', 'g')]),
      moduleWith('exit', [port('exit_ports', 'v', 'w')]),
      moduleWith('y', [port('entrance_ports', 'p', 'y')]),
    ]
    expect(problems([row('A', 'both', '', 'B'), row('B', 'y', 'A', '')], modules)).toEqual([
      'upstream module A and downstream module B do not have a matching port, check the module configuration file',
    ])
    expect(problems([row('A', 'exit', '', 'B'), row('B', 'y', 'A', '')], modules)).toEqual([
      'no port of "A" couples to one of "B" (their labels, port kinds or variable counts differ), so the connection is left out',
    ])
  })

  it('names a single port asked for a second connection, and keeps the edge\'s other couplings (#700)', () => {
    const modules = [
      moduleWith('hub', [port('exit_ports', 'v', 's0'), port('exit_ports', 'v', 's1'), port('exit_ports', 'ctrl', 'c')]),
      moduleWith('leaf', [port('entrance_ports', 'v', 'q'), port('entrance_ports', 'ctrl', 'k')]),
      moduleWith('vessel', [port('exit_ports', 'v', 'w')]),
      moduleWith('sink', [port('entrance_ports', 'v', 'z')]),
    ]
    const rows = [
      row('S', 'hub', '', 'A B'),
      row('A', 'leaf', 'S', ''),
      row('B', 'leaf', 'S', ''),
      row('X', 'vessel', '', 'Z'),
      row('Y', 'vessel', '', 'Z'),
      row('Z', 'sink', 'X Y', ''),
    ]
    expect(problems(rows, modules)).toEqual([
      "Cannot connect 'S' to 'B': all 'ctrl' ports on 'S' are already connected. " +
        'If this port is meant to accept more than one connection, add "multi_port":"True" to it.',
      'module Z has a single port v, connected to multiple ports. ' +
        'Should it have a multiport:True entry in the module_config.json file?',
    ])
    expect(coupled(rows, modules)).toEqual({ 'S>A': ['s0>q', 'c>k'], 'S>B': ['s1>q'], 'X>Z': ['w>z'] })
  })
})

describe('buildWorkflowGraph port types', () => {
  const port = (portType, label, variable) => ({ portType, label, variables: [variable], multiportType: 'None' })
  const moduleWith = (subtype, ports) => [`m:${subtype}`, { moduleRef: `m:${subtype}`, mathRef: `m.cellml:${subtype}`, ports, variables: [] }]
  const modules = new Map([
    moduleWith('out', [port('exit_ports', 'x', 'xs'), port('exit_ports', 'y', 'ys')]),
    moduleWith('in', [port('entrance_ports', 'x', 'x0'), port('entrance_ports', 'x', 'x1'), port('entrance_ports', 'y', 'yt')]),
  ])
  const row = (name, subtype, extra) => ({ name, module_type: 'm', module_subtype: subtype, inp_instances: '', out_instances: '', ...extra })
  const build = (rows) => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { pendingEdges, warnings } = buildWorkflowGraph(rows, modules, () => null, [])
    log.mockRestore()
    const edges = pendingEdges.map(({ data }) => ({
      couplings: data.couplings.map((c) => `${c.sourcePort.variables[0]}>${c.targetPort.variables[0]}`),
      portTypes: data.portTypes,
    }))
    return { edges, warnings }
  }

  it.each([
    ['source', { out_port_types: { B: ['x'] } }, {}],
    ['target', {}, { inp_port_types: { A: ['x'] } }],
    ['source and target', { out_port_types: { B: ['x'] } }, { inp_port_types: { A: ['x'] } }],
  ])('couples only the types the %s names', (_, out, inp) => {
    const { edges, warnings } = build([row('A', 'out', { out_instances: 'B', ...out }), row('B', 'in', { inp_instances: 'A', ...inp })])
    expect(edges).toEqual([{ couplings: ['xs>x0'], portTypes: ['x'] }])
    expect(warnings).toEqual([])
  })

  it("doesn't count an input for a slot of a type its connection leaves out, as CA does", () => {
    const { edges } = build([
      row('A', 'out', { out_instances: 'C', out_port_types: { C: ['y'] } }),
      row('B', 'out', { out_instances: 'C', out_port_types: { C: ['x'] } }),
      row('C', 'in', { inp_instances: 'A B' }),
    ])
    expect(edges.map(({ couplings }) => couplings)).toEqual([['ys>yt'], ['xs>x0']])
  })

  it("leaves out a connection whose two sides name different types, in CA's words", () => {
    const { edges, warnings } = build([
      row('A', 'out', { out_instances: 'B', out_port_types: { B: ['x'] } }),
      row('B', 'in', { inp_instances: 'A', inp_port_types: { A: ['x', 'y'] } }),
    ])
    expect(edges).toEqual([])
    expect(warnings).toEqual([
      `the connection from "A" to "B" names port_types ['x'] in "A"'s out_instances but ['x', 'y'] in "B"'s inp_instances. ` +
        'Name the same port types on both sides, or on one only.',
    ])
  })

  it('warns of a type the modules do not share and couples the rest', () => {
    const { edges, warnings } = build([row('A', 'out', { out_instances: 'B' }), row('B', 'in', { inp_instances: 'A', inp_port_types: { A: ['x', 'z'] } })])
    expect(edges).toEqual([{ couplings: ['xs>x0'], portTypes: ['x'] }])
    expect(warnings).toEqual([
      `"B" names port_types ['z'] for "A" in its inp_instances, but the facing ports of the two modules share only ['x', 'y'].`,
    ])
  })
})

describe('buildWorkflowGraph missing modules', () => {
  it('leaves out a row whose module the library lacks, and says so, rather than failing', () => {
    const rows = [
      { ...instance('a'), out_instances: 'ghost' },
      { ...instance('ghost'), module_type: 'pump', module_subtype: 'missing', inp_instances: 'a' },
      instance('b'),
    ]

    const { pendingInstances, pendingEdges, problems } = buildWorkflowGraph(rows, modules, () => null, [])

    expect(pendingInstances.map((node) => node.data.name)).toEqual(['a', 'b'])
    expect(pendingEdges).toEqual([])
    expect(problems).toEqual(['ghost: no module pump:missing is loaded.'])
  })

  it('leaves out a row whose module several namespaces define, naming them', () => {
    const inTwo = new Map([
      ['compartment:lumen:one', { ...modules.get('compartment:lumen'), moduleRef: 'compartment:lumen:one' }],
      ['compartment:lumen:two', { ...modules.get('compartment:lumen'), moduleRef: 'compartment:lumen:two' }],
    ])

    const { pendingInstances, problems } = buildWorkflowGraph([instance('a')], inTwo, () => null, [])

    expect(pendingInstances).toEqual([])
    expect(problems).toEqual(['a: compartment:lumen is defined in several namespaces (one, two).'])
  })

  it('has no problems when every module is found', () => {
    expect(buildWorkflowGraph([instance('a')], modules, () => null, []).problems).toEqual([])
  })
})

describe('buildWorkflowGraph edges left out', () => {
  it('says which edges were left out, and why, as well as logging them', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const rows = [{ ...instance('a'), out_instances: 'b' }, { ...instance('b'), inp_instances: 'a' }]

    const { pendingEdges, warnings } = buildWorkflowGraph(rows, modules, () => null, [])

    expect(pendingEdges).toEqual([])
    expect(warnings).toEqual([
      'no port of "a" couples to one of "b" (their labels, port kinds or variable counts differ), so the connection is left out',
    ])
    expect(warn).toHaveBeenCalledWith(`[buildEdges] ${warnings[0]}`)
    warn.mockRestore()
  })
})

describe('connectionProblemsNotice', () => {
  it('lists the problems, five at most, in plain text that stays until closed, and says nothing when there are none', () => {
    expect(connectionProblemsNotice([])).toBeNull()
    const notice = connectionProblemsNotice(Array.from({ length: 7 }, (_, i) => `c${i}`))
    expect(notice.title).toBe('Connection Problems')
    expect(notice.message).toBe("7 problems with the file's connections:\nc0\nc1\nc2\nc3\nc4\n…and 2 more")
    expect(notice.duration).toBe(0)
  })
})
