import { describe, expect, it, vi } from 'vitest'

import { buildWorkflowGraph, leftOutConnectionsNotice } from '../../../../src/services/import/buildWorkflow.js'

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

  it("keeps a record's other keys on its instance only", () => {
    const recordExtras = { description: 'The gut lumen' }
    const { pendingInstances } = buildWorkflowGraph([{ ...instance('a'), recordExtras }, instance('b')], modules, () => null, [])
    expect(pendingInstances[0].data.recordExtras).toEqual(recordExtras)
    expect(pendingInstances[1].data).not.toHaveProperty('recordExtras')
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
    expect(warnings).toEqual(['a → b: no ports with matching labels.'])
    expect(warn).toHaveBeenCalledWith(`[buildEdges] ${warnings[0]}`)
    warn.mockRestore()
  })
})

describe('leftOutConnectionsNotice', () => {
  it('lists the connections left out, five at most, and says nothing when none were', () => {
    expect(leftOutConnectionsNotice([])).toBeNull()
    const notice = leftOutConnectionsNotice(Array.from({ length: 7 }, (_, i) => `c${i}`))
    expect(notice.title).toBe('Connections Left Out')
    expect(notice.message).toBe("7 connections in the file couldn't be made:\nc0\nc1\nc2\nc3\nc4\n…and 2 more")
  })
})
