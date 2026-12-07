import { beforeAll, describe, expect, it } from 'vitest'
import { annotatedCouplingsBetween, buildCouplingContext } from '../../../../src/services/annotations/couple.js'
import { PLACEMENT_SOURCE } from '../../../../src/services/annotations/locationSources.js'
import {
  annotatedCouplingsForEdge,
  applyDriven,
  driveEdgesByAnnotations,
  drivenSummary,
  mayDrive,
  withCouplings,
  writeNodePorts,
} from '../../../../src/services/annotations/edgeCouplings.js'
import { loadToyNodes } from '../../helpers/toy/toyNodes.js'

const manualPort = (variable) => ({ portType: 'general_ports', label: variable, variables: [variable] })
const manualCoupling = (source, target) => ({ sourcePort: manualPort(source), targetPort: manualPort(target) })
const edgeOf = (source, target) => ({
  id: 'e1',
  source: source.id,
  target: target.id,
  data: { couplings: [manualCoupling('c_A_i', 'c_A')] },
})
const variablesOf = (couplings) =>
  couplings.map(({ sourcePort, targetPort }) => `${sourcePort.variables[0]} -> ${targetPort.variables[0]}`).sort()

describe('driveEdgesByAnnotations', () => {
  let toy

  beforeAll(async () => {
    toy = await loadToyNodes()
  })

  const annotatedPair = () => {
    const porterIn = toy.node('porter_in', [
      manualPort('c_A_i'),
      toy.port('porter_in', 'area'),
      toy.port('porter_in', 'c_A_i'),
      toy.port('porter_in', 'v_A_i'),
    ])
    const cell = toy.node('cell', [
      manualPort('c_A'),
      toy.port('cell', 'area'),
      toy.port('cell', 'c_A'),
      toy.port('cell', 'v_A'),
    ])
    const edge = edgeOf(porterIn, cell)
    return { porterIn, cell, edge, nodes: [porterIn, cell] }
  }

  it('adds the matched couplings beside the label ones, in place of those joining the same variables', () => {
    const { porterIn, cell, edge, nodes } = annotatedPair()
    const context = toy.context(nodes)
    const { edges, changed, ports } = driveEdgesByAnnotations({ nodes, edges: [edge], context })

    const accepted = annotatedCouplingsBetween(porterIn, cell, nodes, context).couplings
    expect(variablesOf(accepted)).toEqual(['area -> area', 'c_A_i -> c_A', 'v_A_i -> v_A'])
    expect(annotatedCouplingsForEdge(porterIn, cell, { nodes, context }).couplings).toEqual(accepted)
    // The matcher's c_A_i -> c_A replaces the label coupling joining the same variables.
    expect(edges[0].data.couplings).toEqual(accepted)
    expect(variablesOf(edges[0].data.couplings)).toEqual(['area -> area', 'c_A_i -> c_A', 'v_A_i -> v_A'])
    expect(edges[0].data).not.toHaveProperty('manualCouplings')
    expect(changed).toEqual([expect.objectContaining({ edgeId: 'e1', kind: 'added' })])
    expect(ports.size).toBe(0)
    expect(drivenSummary(changed)).toBe('1 connection also couples through annotation ports.')
    // Pure: the input edge is unchanged.
    expect(edge.data.couplings).toEqual([manualCoupling('c_A_i', 'c_A')])
  })

  it('is idempotent', () => {
    const { edge, nodes } = annotatedPair()
    const context = toy.context(nodes)
    const once = driveEdgesByAnnotations({ nodes, edges: [edge], context })
    const twice = driveEdgesByAnnotations({ nodes, edges: once.edges, context })
    expect(twice.changed).toEqual([])
    expect(twice.edges[0]).toBe(once.edges[0])
  })

  // As an older workspace saved a driven edge: its label couplings kept aside, out of use.
  const keptAside = (edge) => ({ ...edge, data: { couplings: [], manualCouplings: edge.data.couplings } })

  it('restores the manual couplings an older workspace kept aside', () => {
    const { porterIn, cell, edge } = annotatedPair()
    const bare = { ...cell, data: { ...cell.data, ports: [manualPort('c_A')] } }
    const after = [porterIn, bare]
    const { edges, changed } = driveEdgesByAnnotations({ nodes: after, edges: [keptAside(edge)], context: toy.context(after) })
    expect(edges[0].data.couplings).toEqual([manualCoupling('c_A_i', 'c_A')])
    expect(edges[0].data).not.toHaveProperty('manualCouplings')
    expect(changed[0].kind).toBe('restored')
    expect(drivenSummary(changed)).toBeNull()
  })

  it('restores them beside the matched couplings, except those an annotated one replaces', () => {
    const { edge, nodes } = annotatedPair()
    const { edges } = driveEdgesByAnnotations({ nodes, edges: [keptAside(edge)], context: toy.context(nodes) })
    expect(edges[0].data.couplings).not.toContainEqual(manualCoupling('c_A_i', 'c_A'))
    expect(variablesOf(edges[0].data.couplings)).toEqual(['area -> area', 'c_A_i -> c_A', 'v_A_i -> v_A'])
  })

  it('restores no manual coupling whose port has since gone', () => {
    const { porterIn, cell, edge } = annotatedPair()
    const bare = { ...cell, data: { ...cell.data, ports: [manualPort('c_B')] } }
    const after = [porterIn, bare]
    const { edges } = driveEdgesByAnnotations({ nodes: after, edges: [keptAside(edge)], context: toy.context(after) })
    expect(edges[0].data).toEqual({ couplings: [] })
  })

  it('leaves an edge with annotated ports on one end only untouched', () => {
    const { porterIn, edge } = annotatedPair()
    const cell = toy.node('cell', [manualPort('c_A')])
    const nodes = [porterIn, cell]
    const { edges, changed } = driveEdgesByAnnotations({ nodes, edges: [edge], context: toy.context(nodes) })
    expect(changed).toEqual([])
    expect(edges[0]).toBe(edge)
  })

  it('couples an edge at an unplaced node across the edge, once the pool says it is a cell’s inside', () => {
    const { porterIn, cell, edge } = annotatedPair()
    const unplaced = { ...cell, data: { ...cell.data, bioView: undefined } }
    const nodes = [porterIn, unplaced]
    const inside = (sidecar) =>
      sidecar?.component?.kind === 'compartment'
        ? { ...sidecar, component: { ...sidecar.component, spaceKind: 'GO:0005737' } }
        : sidecar
    const sidecarFor = (mathRef) => inside(toy.sidecarFor(mathRef))
    const context = buildCouplingContext({ sidecarFor, nodes, source: PLACEMENT_SOURCE, data: { pieces: [] } })
    const { edges, changed } = driveEdgesByAnnotations({ nodes, edges: [edge], context })
    // The matcher's couplings, its c_A_i -> c_A in place of the label one.
    expect(edges[0].data.couplings).not.toContainEqual(manualCoupling('c_A_i', 'c_A'))
    expect(variablesOf(edges[0].data.couplings)).toEqual(['area -> area', 'c_A_i -> c_A', 'v_A_i -> v_A'])
    expect(edges[0].data).not.toHaveProperty('manualCouplings')
    expect(changed).toEqual([expect.objectContaining({ edgeId: 'e1', kind: 'added' })])
  })

  it('keeps the stored couplings of an edge at an unplaced pool of unknown kind, as its pairings are ambiguous', () => {
    const { porterIn, cell, edge } = annotatedPair()
    const unplaced = { ...cell, data: { ...cell.data, bioView: undefined } }
    const nodes = [porterIn, unplaced]
    const { edges, changed } = driveEdgesByAnnotations({ nodes, edges: [edge], context: toy.context(nodes) })
    expect(changed).toEqual([])
    expect(edges[0].data.couplings).toEqual([manualCoupling('c_A_i', 'c_A')])
  })

  it('restores the manual couplings kept aside once an end is no longer placed', () => {
    const { porterIn, cell, edge } = annotatedPair()
    const unplaced = { ...cell, data: { ...cell.data, bioView: undefined } }
    const after = [porterIn, unplaced]
    const { edges, changed } = driveEdgesByAnnotations({ nodes: after, edges: [keptAside(edge)], context: toy.context(after) })
    expect(edges[0].data.couplings).toEqual([manualCoupling('c_A_i', 'c_A')])
    expect(changed[0].kind).toBe('restored')
  })

  it('keeps the manual couplings where the matcher couples nothing', () => {
    const { porterIn, edge } = annotatedPair()
    // The basolateral fluid shares no place with the apical porter.
    const vessel = toy.node('vessel', [manualPort('c_A'), toy.port('vessel', 'c_A')])
    const nodes = [porterIn, vessel]
    const moved = { ...edge, target: vessel.id }
    const { edges, changed } = driveEdgesByAnnotations({ nodes, edges: [moved], context: toy.context(nodes) })
    expect(changed).toEqual([])
    expect(edges[0].data.couplings).toEqual([manualCoupling('c_A_i', 'c_A')])
  })

  it('adds the ports the matcher needs to the nodes', () => {
    const porterIn = toy.node('porter_in', [manualPort('c_A_i'), toy.port('porter_in', 'c_A_i')])
    const cell = toy.node('cell', [manualPort('c_A'), toy.port('cell', 'c_A')])
    const edge = edgeOf(porterIn, cell)
    const nodes = [porterIn, cell]
    const { edges, ports } = driveEdgesByAnnotations({ nodes, edges: [edge], context: toy.context(nodes) })
    expect(variablesOf(edges[0].data.couplings)).toEqual(['area -> area', 'c_A_i -> c_A', 'v_A_i -> v_A'])
    expect(ports.get(porterIn.id)).toHaveLength(4)
    expect(ports.get(cell.id)).toHaveLength(4)
  })

  it('drives only the given edges', () => {
    const { edge, nodes } = annotatedPair()
    const { changed } = driveEdgesByAnnotations({ nodes, edges: [edge], context: toy.context(nodes), edgeIds: ['x'] })
    expect(changed).toEqual([])
  })
})

describe('withCouplings', () => {
  it('drops manualCouplings when there are none to keep', () => {
    const data = { couplings: [1], manualCouplings: [2], other: true }
    expect(withCouplings(data, { couplings: [3] })).toEqual({ couplings: [3], other: true })
    expect(withCouplings(data, { couplings: [3], manualCouplings: [4] })).toEqual({
      couplings: [3],
      manualCouplings: [4],
      other: true,
    })
  })
})

describe('mayDrive', () => {
  const annotated = { id: 'a', data: { ports: [{ portType: 'general_ports', label: 'x', variables: ['x'], annotation: { subject: 'x' } }] } }
  const plain = { id: 'b', data: { ports: [manualPort('y')] } }

  it('is false with no annotated ports and no couplings set aside', () => {
    expect(mayDrive([plain], [{ id: 'e', data: { couplings: [] } }])).toBe(false)
  })

  it('is true when a node has annotated ports', () => {
    expect(mayDrive([plain, annotated], [])).toBe(true)
  })

  it('is true when an edge has manual couplings set aside', () => {
    expect(mayDrive([plain], [{ id: 'e', data: { manualCouplings: [manualCoupling('y', 'y')] } }])).toBe(true)
  })
})

describe('applyDriven', () => {
  it('writes ports and couplings onto only the nodes and edges given', () => {
    const nodes = [
      { id: 'a', data: { name: 'a', ports: [] } },
      { id: 'b', data: { name: 'b', ports: [] } },
    ]
    const edges = [{ id: 'e1', data: { couplings: [], manualCouplings: [manualCoupling('x', 'x')] } }]
    const ports = new Map([
      ['a', [manualPort('p')]],
      ['b', [manualPort('q')]],
    ])
    const after = { couplings: [manualCoupling('x', 'x')] }

    applyDriven({ ports, changed: [{ edgeId: 'e1', after }, { edgeId: 'other', after }] }, [nodes[0]], edges)

    expect(nodes[0].data).toEqual({ name: 'a', ports: [manualPort('p')] })
    expect(nodes[1].data.ports).toEqual([])
    expect(edges[0].data).toEqual({ couplings: after.couplings })
  })

  it('writeNodePorts leaves nodes the map does not name alone', () => {
    const node = { id: 'a', data: { ports: [manualPort('x')] } }
    const before = node.data
    writeNodePorts([node], new Map())
    expect(node.data).toBe(before)
  })
})
