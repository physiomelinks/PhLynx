import { beforeAll, describe, expect, it } from 'vitest'

import { BUILT_IN_EDGE_APPEARANCE } from '../../../src/utils/constants.js'
import { isMultiport } from '../../../src/utils/multiport.js'
import {
  carryDrivesState,
  comparableCouplings,
  edgeEndIds,
  heldPorts,
  incidentEdgeIds,
  isSingleConnection,
  precedingInputs,
  previewCouplings,
  pruneAppearance,
  resolveEdgeAppearance,
  resolvePortCouplings,
  singleConnectionConflicts,
  slotOrderedEdges,
  withEdgeAppearance,
  withChosenCouplings,
} from '../../../src/utils/edges.js'
import { loadToyNodes } from '../helpers/toy/toyNodes.js'

const port = (label, portType, variables) => ({ label, portType, variables, multiportType: 'None' })
const node = (id, ports) => ({ id, data: { name: id, ports } })
const edge = (id, source, target, couplings = []) => ({ id, source, target, data: { couplings } })
const annotated = (subject, variables, multiportType = 'None') => ({
  portType: 'general_ports',
  label: '',
  variables,
  multiportType,
  annotation: { subject, variable: variables[0], role: 'reader', source: { kind: 'sidecar' } },
})

describe('previewCouplings', () => {
  it('couples the given ports for the node, and the canvas ports for the other end', () => {
    const nodes = [node('a', [port('p', 'exit_ports', ['x'])]), node('b', [port('p', 'entrance_ports', ['y'])])]
    const edges = [edge('e', 'a', 'b')]
    const edited = [port('p', 'exit_ports', ['z'])]

    const couplings = previewCouplings('a', edited, nodes, edges)
    expect(couplings.get('e')).toEqual([{ sourcePort: edited[0], targetPort: nodes[1].data.ports[0] }])
    expect(nodes[0].data.ports[0].variables).toEqual(['x'])
    expect(edges[0].data.couplings).toEqual([])
  })

  it('leaves out edges not touching the node, or whose other node is missing', () => {
    const nodes = [node('a', []), node('b', []), node('c', [])]
    const edges = [edge('ab', 'a', 'b'), edge('bc', 'b', 'c'), edge('ax', 'a', 'gone')]
    expect([...previewCouplings('a', [], nodes, edges).keys()]).toEqual(['ab'])
  })

  it('gives each edge out of a node the first slot no earlier edge took, as CA does (#702)', () => {
    // S's out_instances are "C A B": C shares only ctrl, so A takes s0 and B s1.
    const hubPorts = [port('v', 'exit_ports', ['s0']), port('v', 'exit_ports', ['s1']), port('ctrl', 'exit_ports', ['c'])]
    const leafPorts = [port('v', 'entrance_ports', ['q'])]
    const nodes = [node('S', hubPorts), node('C', [port('ctrl', 'entrance_ports', ['c'])]), node('A', leafPorts), node('B', leafPorts)]
    const edges = [edge('SC', 'S', 'C'), edge('SA', 'S', 'A'), edge('SB', 'S', 'B')]

    const couplings = previewCouplings('S', hubPorts, nodes, edges)
    expect(couplings.get('SC').map((c) => c.sourcePort.variables[0])).toEqual(['c'])
    expect(couplings.get('SA').map((c) => c.sourcePort.variables[0])).toEqual(['s0'])
    expect(couplings.get('SB').map((c) => c.sourcePort.variables[0])).toEqual(['s1'])
  })

  it('lets a single-connection general port take one edge in and one out, as CA does (#701)', () => {
    // W -> X -> Y through X's one general vessel_port.
    const nodes = [
      node('W', [port('v', 'exit_ports', ['w'])]),
      node('X', [port('v', 'general_ports', ['x'])]),
      node('Y', [port('v', 'entrance_ports', ['y'])]),
    ]
    const [w, x, y] = nodes.map((n) => n.data.ports[0])
    const edges = [edge('WX', 'W', 'X', [{ sourcePort: w, targetPort: x }]), edge('XY', 'X', 'Y')]

    const couplings = previewCouplings('X', nodes[1].data.ports, nodes, edges)
    expect(couplings.get('WX')).toEqual([{ sourcePort: w, targetPort: x }])
    expect(couplings.get('XY')).toEqual([{ sourcePort: x, targetPort: y }])
  })

  it("re-pairs a Sum with every multiport slot of its label when a node's save recomputes the edge", () => {
    const nodes = [node('membrane', [sum]), node('pump', pump)]
    const edges = [{ ...edge('e', 'membrane', 'pump'), data: { couplings: [{ sourcePort: sum, targetPort: pump[0] }] } }]
    expect(previewCouplings('pump', pump, nodes, edges).get('e').map((c) => c.targetPort)).toEqual(pump)
  })
})

// A membrane sums v_tot over a pump's two multiport v_tot ports.
const sum = { ...port('v_tot', 'general_ports', ['v_tot']), multiportType: 'Sum' }
const pump = [
  { ...port('v_tot', 'general_ports', ['v_K']), multiportType: 'True' },
  { ...port('v_tot', 'general_ports', ['v_Na']), multiportType: 'True' },
]

describe('resolvePortCouplings', () => {
  const pairs = (couplings) => couplings.map((c) => [c.sourcePort.variables[0], c.targetPort.variables[0]])

  it('pairs every multiport slot of a label, whichever way the edge points', () => {
    expect(pairs(resolvePortCouplings([sum], pump))).toEqual([['v_tot', 'v_K'], ['v_tot', 'v_Na']])
    expect(pairs(resolvePortCouplings(pump, [sum]))).toEqual([['v_K', 'v_tot'], ['v_Na', 'v_tot']])
  })

  it('pairs a single-connection slot once: the first free one', () => {
    const single = [port('v_tot', 'general_ports', ['a']), port('v_tot', 'general_ports', ['b'])]
    expect(pairs(resolvePortCouplings([sum], single))).toEqual([['v_tot', 'a']])
    expect(pairs(resolvePortCouplings([sum], single, { held: new Set([single[0]]) }))).toEqual([['v_tot', 'b']])
    expect(pairs(resolvePortCouplings(single, pump))).toEqual([['a', 'v_K']])
  })

  it('couples a label once, to the entrance port before a general one of the label (#703)', () => {
    const target = [port('v', 'general_ports', ['v_g']), port('v', 'entrance_ports', ['v_in'])]
    expect(pairs(resolvePortCouplings([port('v', 'exit_ports', ['v_out'])], target))).toEqual([['v_out', 'v_in']])
    // With the entrance port held by another edge, the general one takes it.
    const held = new Set([target[1]])
    expect(pairs(resolvePortCouplings([port('v', 'exit_ports', ['v_out'])], target, { held }))).toEqual([['v_out', 'v_g']])
  })

  it('takes a source exit port before a general one of the label', () => {
    const source = [port('v', 'general_ports', ['g']), port('v', 'exit_ports', ['e'])]
    expect(pairs(resolvePortCouplings(source, [port('v', 'entrance_ports', ['in'])]))).toEqual([['e', 'in']])
  })

  it('never couples into an exit port, nor out of an entrance port (#703)', () => {
    expect(resolvePortCouplings([port('gas', 'general_ports', ['c'])], [port('gas', 'exit_ports', ['c_b'])])).toEqual([])
    expect(resolvePortCouplings([port('p', 'entrance_ports', ['x'])], [port('p', 'general_ports', ['y'])])).toEqual([])
  })

  it("gives a target's entrance slots of a label to its inputs in order, as CA does (#702)", () => {
    // A heart with three entrance vessel_ports; its second input with a vessel_port takes the second.
    const heart = ['ivc', 'svc', 'pvn'].map((v) => port('v', 'entrance_ports', [v]))
    const vessel = [port('v', 'exit_ports', ['q'])]
    const controller = [port('ctrl', 'exit_ports', ['c'])]
    const entered = (options) => pairs(resolvePortCouplings(vessel, heart, options))
    expect(entered({ precedingInputs: [vessel, controller] })).toEqual([['q', 'svc']])
    expect(entered({ precedingInputs: [vessel, vessel, vessel] })).toEqual([['q', 'ivc']])
    // Once its slot is taken, the first free one.
    expect(entered({ precedingInputs: [vessel], held: new Set([heart[1]]) })).toEqual([['q', 'ivc']])
    // One single entrance port of the label: taken by the first input, whatever the order.
    const single = [port('v', 'entrance_ports', ['in']), { ...port('v', 'general_ports', ['g']), multiportType: 'True' }]
    expect(pairs(resolvePortCouplings(vessel, single, { precedingInputs: [vessel] }))).toEqual([['q', 'in']])
  })

  it('couples no further labels once a coupling ends at an only_one_port target port (#1059)', () => {
    // diffusion_volume: M -> N couples NS only; M -> E then couples EW, M's NS being taken.
    const m = [port('NS', 'exit_ports', ['ns']), port('EW', 'exit_ports', ['ew'])]
    const n = [{ ...port('NS', 'entrance_ports', ['ns_n']), onlyOnePort: true }, { ...port('EW', 'entrance_ports', ['ew_n']), onlyOnePort: true }]
    expect(pairs(resolvePortCouplings(m, n))).toEqual([['ns', 'ns_n']])
    expect(pairs(resolvePortCouplings(m, n, { held: new Set([m[0]]) }))).toEqual([['ew', 'ew_n']])
    // Without the flag, both labels couple.
    expect(pairs(resolvePortCouplings(m, n.map(({ onlyOnePort, ...rest }) => rest)))).toHaveLength(2)
  })

  it('never pairs ports with different numbers of variables, ports without variables or without a label', () => {
    const wide = { ...port('v_tot', 'general_ports', ['a', 'b']), multiportType: 'True' }
    expect(pairs(resolvePortCouplings([sum], [wide, pump[0]]))).toEqual([['v_tot', 'v_K']])
    expect(resolvePortCouplings([port('p', 'exit_ports', [])], [port('p', 'entrance_ports', [])])).toEqual([])
    expect(resolvePortCouplings([port(' ', 'exit_ports', ['x'])], [port(' ', 'entrance_ports', ['y'])])).toEqual([])
  })
})

describe('choosing single-connection slots', () => {
  const hubPorts = [port('v', 'exit_ports', ['q0']), port('v', 'exit_ports', ['q1'])]
  const leafPorts = [port('v', 'entrance_ports', ['q'])]
  const coupled = (id, target, slot) => ({ ...edge(id, 'hub', target), data: { couplings: [{ sourcePort: hubPorts[slot], targetPort: leafPorts[0] }] } })

  it('keeps the slot the edge stores over the first free one', () => {
    const stored = [{ sourcePort: { ...hubPorts[1] }, targetPort: leafPorts[0] }]
    expect(resolvePortCouplings(hubPorts, leafPorts, { stored })[0].sourcePort).toBe(hubPorts[1])
  })

  it('passes by a slot another edge holds', () => {
    const held = new Set([hubPorts[0]])
    expect(resolvePortCouplings(hubPorts, leafPorts, { held })[0].sourcePort).toBe(hubPorts[1])
    expect(resolvePortCouplings(hubPorts, leafPorts, { held: new Set(hubPorts) })).toEqual([])
  })

  it("keeps two edges' swapped slots when a save recomputes them", () => {
    const nodes = [node('hub', hubPorts), node('l0', leafPorts), node('l1', leafPorts)]
    const edges = [coupled('e0', 'l0', 1), coupled('e1', 'l1', 0)]
    const couplings = previewCouplings('hub', hubPorts, nodes, edges)
    expect(couplings.get('e0')[0].sourcePort).toBe(hubPorts[1])
    expect(couplings.get('e1')[0].sourcePort).toBe(hubPorts[0])
  })

  it('gives an edge without a stored slot the one no other edge holds', () => {
    const nodes = [node('hub', hubPorts), node('l0', leafPorts), node('l1', leafPorts)]
    const edges = [edge('e0', 'hub', 'l0'), coupled('e1', 'l1', 0)]
    expect(previewCouplings('hub', hubPorts, nodes, edges).get('e0')[0].sourcePort).toBe(hubPorts[1])
  })
})

describe('single-connection checks', () => {
  const hubPorts = [port('v', 'exit_ports', ['q0']), port('v', 'exit_ports', ['q1'])]
  const leafPorts = [port('v', 'entrance_ports', ['q'])]
  const passPorts = [port('v', 'general_ports', ['g'])]
  const coupling = (sourcePort, targetPort) => ({ sourcePort, targetPort })

  it('lists the labels that find no free slot, by side', () => {
    const full = []
    expect(resolvePortCouplings(hubPorts, leafPorts, { held: new Set(hubPorts), full })).toEqual([])
    expect(full).toEqual([{ label: 'v', side: 'source' }])
    full.length = 0
    resolvePortCouplings(hubPorts, leafPorts, { held: new Set(leafPorts), full })
    expect(full).toEqual([{ label: 'v', side: 'target' }])
  })

  it('names a single port two edges couple in the same role', () => {
    const nodes = [node('hub', hubPorts), node('l0', leafPorts), node('l1', leafPorts)]
    const edges = [edge('e0', 'hub', 'l0', [coupling(hubPorts[0], leafPorts[0])]), edge('e1', 'hub', 'l1', [coupling(hubPorts[0], leafPorts[0])])]
    expect(singleConnectionConflicts(nodes, edges)).toEqual([
      'module hub has a single port v, connected to multiple ports (l0, l1). ' +
        'Should it have a multiport:True entry in the module_config.json file?',
    ])
    edges[1].data.couplings = [coupling(hubPorts[1], leafPorts[0])]
    expect(singleConnectionConflicts(nodes, edges)).toEqual([])
  })

  it('lets a general port take one edge in and one out', () => {
    const nodes = [node('hub', hubPorts), node('pass', passPorts), node('leaf', leafPorts)]
    const edges = [edge('in', 'hub', 'pass', [coupling(hubPorts[0], passPorts[0])]), edge('out', 'pass', 'leaf', [coupling(passPorts[0], leafPorts[0])])]
    expect(singleConnectionConflicts(nodes, edges)).toEqual([])
  })

  it("orders a node's edges by the first of its slots they couple, uncoupled ones last", () => {
    const edges = [
      edge('none', 'hub', 'x'),
      edge('second', 'hub', 'l1', [coupling(hubPorts[1], leafPorts[0])]),
      edge('first', 'hub', 'l0', [coupling(hubPorts[0], leafPorts[0])]),
    ]
    expect(slotOrderedEdges(edges, hubPorts, 'source').map((e) => e.id)).toEqual(['first', 'second', 'none'])
  })
})

describe('precedingInputs', () => {
  it("gives the ports of the target's inputs before an edge, in edge order; all of them for a new edge", () => {
    const edges = [edge('a', 'hub', 'x'), edge('b', 'y', 'leaf'), edge('c', 'hub', 'leaf')]
    const portsOf = (id) => [port(id, 'exit_ports', ['q'])]
    expect(precedingInputs('leaf', edges, portsOf, 'c')).toEqual([portsOf('y')])
    expect(precedingInputs('leaf', edges, portsOf)).toEqual([portsOf('y'), portsOf('hub')])
  })
})

describe('an edge limited to some port types', () => {
  const [x, y] = ['x', 'y']
  const source = [port(x, 'exit_ports', ['x_s']), port(y, 'exit_ports', ['y_s'])]
  const target = [port(x, 'entrance_ports', ['x_t']), port(y, 'entrance_ports', ['y_t'])]
  const labels = (couplings) => couplings.map(({ sourcePort }) => sourcePort.label)
  const limited = (id, from, to, portTypes, couplings = []) => ({ id, source: from, target: to, data: { couplings, portTypes } })

  it('couples only those, and any its stored couplings name', () => {
    expect(labels(resolvePortCouplings(source, target))).toEqual([x, y])
    expect(labels(resolvePortCouplings(source, target, { portTypes: [x] }))).toEqual([x])
    const stored = [{ sourcePort: source[1], targetPort: target[1] }]
    expect(labels(resolvePortCouplings(source, target, { portTypes: [x], stored }))).toEqual([x, y])
  })

  it('keeps the choice when a node is saved', () => {
    const edges = [limited('e', 'a', 'b', [x], [{ sourcePort: source[0], targetPort: target[0] }])]
    const couplings = previewCouplings('a', source, [node('a', source), node('b', target)], edges)
    expect(labels(couplings.get('e'))).toEqual([x])
  })

  it('is no earlier input for a type it leaves out, its annotated ports kept', () => {
    const reader = annotated('m#c.u', ['u'])
    const edges = [limited('e', 'a', 'b', [x])]
    expect(precedingInputs('b', edges, () => [...source, reader])).toEqual([[source[0], reader]])
  })

  it('takes the types of couplings chosen by hand', () => {
    const couplings = [{ sourcePort: source[1], targetPort: target[1] }]
    expect(withChosenCouplings({ portTypes: [x], couplings: [] }, couplings)).toEqual({ portTypes: [x, y], couplings })
    expect(withChosenCouplings({ couplings: [] }, couplings)).toEqual({ couplings })
  })
})

describe('carryDrivesState', () => {
  const coupling = (source, target, drivesState) => ({
    sourcePort: port('p', 'general_ports', [source]),
    targetPort: port('p', 'general_ports', [target]),
    ...(drivesState && { drivesState }),
  })

  it('keeps the mark on a recomputed coupling between the same ports and variables', () => {
    expect(carryDrivesState([coupling('X', 'q', true)], [coupling('X', 'q')])).toEqual([coupling('X', 'q', true)])
  })

  it('drops the mark when a port now joins other variables, so driving them is asked again', () => {
    expect(carryDrivesState([coupling('X', 'q', true)], [coupling('X', 'q_P')])).toEqual([coupling('X', 'q_P')])
  })

  it('keeps the mark by port alone for couplings confirmed before a rename', () => {
    const next = carryDrivesState([coupling('X', 'q', true)], [coupling('X', 'q_renamed')], { byLabel: true })
    expect(next).toEqual([coupling('X', 'q_renamed', true)])
  })

  it('returns the same couplings when none was marked', () => {
    const next = [coupling('X', 'q')]
    expect(carryDrivesState([coupling('X', 'q')], next)).toBe(next)
  })
})

describe('annotated ports', () => {
  const sodium = annotated('m#s.v_Na_i', ['v_Na_i'])
  const glucose = annotated('m#s.v_Glc_i', ['v_Glc_i'])
  const owner = annotated('m#c.v_Na', ['v_Na'], 'Sum')

  it('are never coupled by label, even with equal empty labels', () => {
    expect(resolvePortCouplings([sodium, glucose], [owner])).toEqual([])
  })

  it('keep their couplings through a preview while both ports remain, and hide the manual ports from matching', () => {
    const label = [port('p', 'exit_ports', ['x']), port('p', 'entrance_ports', ['y'])]
    const nodes = [node('s', [sodium, glucose, label[0]]), node('c', [owner, label[1]])]
    const edges = [edge('e', 's', 'c', [{ sourcePort: { ...sodium }, targetPort: { ...owner } }])]

    expect(previewCouplings('s', nodes[0].data.ports, nodes, edges).get('e')).toEqual([
      { sourcePort: sodium, targetPort: owner },
    ])
    expect(previewCouplings('s', [glucose, label[0]], nodes, edges).get('e')).toEqual([])
  })

  it('keep a stored coupling through a hidden manual port, so it still generates', () => {
    const label = [port('p', 'exit_ports', ['x']), port('p', 'entrance_ports', ['y'])]
    const nodes = [node('s', [sodium, label[0]]), node('c', [owner, label[1]])]
    const stored = [
      { sourcePort: { ...label[0] }, targetPort: { ...label[1] } },
      { sourcePort: { ...sodium }, targetPort: { ...owner } },
    ]
    const edges = [edge('e', 's', 'c', stored)]
    expect(previewCouplings('s', nodes[0].data.ports, nodes, edges).get('e')).toEqual([
      { sourcePort: label[0], targetPort: label[1] },
      { sourcePort: sodium, targetPort: owner },
    ])
    // Gone once its manual port is deleted.
    expect(previewCouplings('s', [sodium], nodes, edges).get('e')).toEqual([{ sourcePort: sodium, targetPort: owner }])
  })

  it('drop a chosen manual coupling joining the variables an annotated coupling already joins', () => {
    const label = [port('p', 'exit_ports', ['v_Na_i']), port('p', 'entrance_ports', ['v_Na'])]
    const nodes = [node('s', [sodium, label[0]]), node('c', [owner, label[1]])]
    const stored = [
      { sourcePort: { ...label[0] }, targetPort: { ...label[1] } },
      { sourcePort: { ...sodium }, targetPort: { ...owner } },
    ]
    const edges = [edge('e', 's', 'c', stored)]
    expect(previewCouplings('s', nodes[0].data.ports, nodes, edges).get('e')).toEqual([
      { sourcePort: sodium, targetPort: owner },
    ])
  })

  it('match labels only where neither node has annotated ports', () => {
    const label = [port('p', 'exit_ports', ['x']), port('p', 'entrance_ports', ['y'])]
    expect(resolvePortCouplings([label[0]], [label[1]])).toEqual([{ sourcePort: label[0], targetPort: label[1] }])
    expect(resolvePortCouplings([sodium, label[0]], [label[1]])).toEqual([])
    expect(resolvePortCouplings([label[0]], [owner, label[1]])).toEqual([])
  })

  it('keep a coupling after the port’s variable changes', () => {
    const picked = annotated('m#s.v_Na_i', ['v_Na_total'])
    const nodes = [node('s', [picked]), node('c', [owner])]
    const edges = [edge('e', 's', 'c', [{ sourcePort: sodium, targetPort: owner }])]
    expect(previewCouplings('s', [picked], nodes, edges).get('e')).toEqual([{ sourcePort: picked, targetPort: owner }])
  })

  it('keep a kept coupling’s drivesState mark', () => {
    const nodes = [node('s', [sodium]), node('c', [owner])]
    const edges = [edge('e', 's', 'c', [{ sourcePort: sodium, targetPort: owner, drivesState: true }])]
    expect(previewCouplings('s', [sodium], nodes, edges).get('e')).toEqual([
      { sourcePort: sodium, targetPort: owner, drivesState: true },
    ])
  })

  it('are held by identity, and only in the role they have on the edge', () => {
    const edges = [edge('e', 's', 'c', [{ sourcePort: { ...sodium }, targetPort: owner }])]
    expect(heldPorts('s', [sodium, glucose], edges, null, 'source')).toEqual(new Set([sodium]))
    expect(heldPorts('s', [sodium, glucose], edges, null, 'target')).toEqual(new Set())
    expect(heldPorts('s', [sodium, glucose], edges, 'e', 'source')).toEqual(new Set())
  })
})

describe('comparableCouplings', () => {
  const coupling = (sourcePort, targetPort, extra = {}) => ({ sourcePort, targetPort, ...extra })

  it('ignores dialog uids, editor fields and order', () => {
    const a = coupling(port('p', 'exit_ports', ['x']), port('p', 'entrance_ports', ['y']))
    const b = coupling(port('q', 'general_ports', ['u']), port('q', 'general_ports', ['v']))
    const stamped = [
      coupling({ ...b.sourcePort, _uid: 's1', multiplyFactor: 1 }, { ...b.targetPort, _uid: 't1' }),
      coupling({ ...a.sourcePort, _uid: 's0' }, { ...a.targetPort, _uid: 't0' }),
    ]
    expect(comparableCouplings(stamped)).toEqual(comparableCouplings([a, b]))
  })

  it('tells apart other variables, labels, annotation subjects and drivesState marks', () => {
    const base = coupling(port('p', 'exit_ports', ['x']), port('p', 'entrance_ports', ['y']))
    const differ = (other) => expect(comparableCouplings([other])).not.toEqual(comparableCouplings([base]))
    differ(coupling(port('p', 'exit_ports', ['z']), base.targetPort))
    differ(coupling(port('r', 'exit_ports', ['x']), base.targetPort))
    differ({ ...base, drivesState: true })
    expect(comparableCouplings([coupling(annotated('m#a', ['x']), owner())])).not.toEqual(
      comparableCouplings([coupling(annotated('m#b', ['x']), owner())])
    )
  })
})

function owner() {
  return annotated('m#c.v', ['v'], 'Sum')
}

describe('previewCouplings at a node holding its sums at 0', () => {
  let toy

  beforeAll(async () => {
    toy = await loadToyNodes()
  })

  it('drops the couplings into its held sums and keeps the rest', () => {
    const outsidePorts = [toy.port('outside', 'c_A'), toy.port('outside', 'v_A')]
    const porterPorts = [toy.port('porter_in', 'c_A_o'), toy.port('porter_in', 'v_A_o')]
    const porterIn = toy.node('porter_in', porterPorts)
    const couplings = [
      { sourcePort: outsidePorts[0], targetPort: porterPorts[0] },
      { sourcePort: outsidePorts[1], targetPort: porterPorts[1] },
    ]
    const edges = [{ id: 'e', source: 'node_outside', target: 'node_porter_in', data: { couplings } }]
    const variables = (result) => result.get('e').map(({ sourcePort }) => sourcePort.variables[0])

    const free = toy.node('outside', outsidePorts)
    expect(variables(previewCouplings(free.id, outsidePorts, [free, porterIn], edges, { context: toy.context([free, porterIn]) }))).toEqual([
      'c_A',
      'v_A',
    ])
    const held = toy.node('outside', outsidePorts, { annotationOverlay: { heldConstant: true } })
    const nodes = [held, porterIn]
    expect(variables(previewCouplings(held.id, outsidePorts, nodes, edges, { context: toy.context(nodes) }))).toEqual(['c_A'])
  })
})

describe('resolveEdgeAppearance', () => {
  it('gives an edge with no appearance the built-in one', () => {
    expect(resolveEdgeAppearance(undefined)).toEqual(BUILT_IN_EDGE_APPEARANCE)
    expect(resolveEdgeAppearance({})).toEqual(BUILT_IN_EDGE_APPEARANCE)
  })

  it('keeps the values it knows and replaces the others with the built-in ones', () => {
    expect(resolveEdgeAppearance({ path: 'step', arrow: 'none', width: 'thick' })).toEqual({
      path: 'step',
      arrow: 'none',
      width: 'thick',
    })
    expect(resolveEdgeAppearance({ path: 'zigzag', arrow: 'toString', width: 9 })).toEqual(BUILT_IN_EDGE_APPEARANCE)
    // Older builds offered a colour and bezier and straight paths.
    expect(resolveEdgeAppearance({ colour: '#123456', path: 'bezier' })).toEqual(BUILT_IN_EDGE_APPEARANCE)
  })
})

describe('pruneAppearance', () => {
  it('keeps only the values that differ from the built-in ones', () => {
    expect(pruneAppearance({ path: 'step', arrow: 'medium', width: 'thin' })).toEqual({ path: 'step', width: 'thin' })
    expect(pruneAppearance({ ...BUILT_IN_EDGE_APPEARANCE })).toEqual({})
    expect(pruneAppearance(undefined)).toEqual({})
  })
})

describe('withEdgeAppearance', () => {
  it('sets the appearance on new data, leaving the old data alone', () => {
    const data = { couplings: [], appearance: { width: 'thin' } }
    const next = withEdgeAppearance(data, { arrow: 'large' })
    expect(next).toEqual({ couplings: [], appearance: { arrow: 'large' } })
    expect(next).not.toBe(data)
    expect(data.appearance).toEqual({ width: 'thin' })
  })

  it('leaves the key out for the built-in appearance', () => {
    expect(withEdgeAppearance({ couplings: [], appearance: { width: 'thin' } }, { width: 'normal' })).toEqual({ couplings: [] })
    expect(withEdgeAppearance(undefined, {})).toEqual({})
  })
})

describe('incidentEdgeIds and edgeEndIds', () => {
  const edges = [
    { id: 'e1', source: 'a', target: 'b' },
    { id: 'e2', source: 'b', target: 'c' },
    { id: 'e3', source: 'c', target: 'd' },
  ]

  it('finds the edges at any of the nodes', () => {
    expect(incidentEdgeIds(edges, ['b'])).toEqual(['e1', 'e2'])
    expect(incidentEdgeIds(edges, [])).toEqual([])
  })

  it('finds the nodes at the ends of the edges, each once', () => {
    expect(edgeEndIds(edges, ['e1', 'e2'])).toEqual(['a', 'b', 'c'])
  })
})

describe('isSingleConnection', () => {
  const port = (multiportType) => ({ multiportType, variables: ['v'] })

  it('reads None in any case, a missing or false value, and an unknown word as one connection', () => {
    for (const value of ['None', 'none', 'NONE', 'False', 'foo', undefined, null, false]) expect(isSingleConnection(port(value))).toBe(true)
  })

  it('reads True, Sum, Multiply, true and any list as several', () => {
    for (const value of ['True', 'sum', 'Multiply', true, ['True'], ['None', 'None']]) expect(isSingleConnection(port(value))).toBe(false)
  })

  it('always answers the opposite of isMultiport', () => {
    for (const value of ['None', 'none', 'False', 'foo', undefined, 'True', 'Sum', ['sum', 'True']]) {
      expect(isSingleConnection(port(value))).toBe(!isMultiport(port(value)))
    }
  })
})
