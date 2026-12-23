import { beforeAll, describe, expect, it } from 'vitest'
import {
  annotatedCompatible,
  ambiguousVariables,
  annotatedCouplingsBetween,
  annotationsAgree,
  buildCouplingContext,
  edgeContext,
  isLocatedNode,
  mirrorAnnotation,
  mirroredPort,
  placesOf,
  portsForCouplings,
  quantityOfPort,
  sideNamesOf,
} from '../../../../src/services/annotations/couple.js'
import { GO } from '../../../../src/services/annotations/iris.js'
import { validatePieces } from '../../../../src/services/bioView/pieces/model.js'
import { PLACEMENT_SOURCE } from '../../../../src/services/annotations/locationSources.js'
import { getBuiltInPieceTemplate } from '../../../../src/services/bioView/pieces/builtInTemplates.js'
import { matchCouplings } from '../../../../src/services/annotations/match.js'
import { parseSidecar } from '../../../../src/services/annotations/sidecar.js'
import { editSidecar } from '../../../../src/services/annotations/sidecarEdit.js'
import { portIdentity } from '../../../../src/utils/portIdentity.js'
import { readToy } from '../../helpers/toy/toyModel.js'
import { TOY_TEMPLATES, loadToyNodes } from '../../helpers/toy/toyNodes.js'

let toy

beforeAll(async () => {
  toy = await loadToyNodes()
})

/** A port whose annotation carries a resolved place of its own, as a copy keeps it. */
const withPlace = (port, place) => ({ ...port, annotation: { ...port.annotation, absoluteLocation: place } })

describe('annotated ports on workspace nodes', () => {
  it('gives no places until placement is known', () => {
    expect(placesOf(toy.unplaced('cell'), toy.context())).toEqual([])
    expect(buildCouplingContext()).toMatchObject({ nodes: [] })
  })

  it('reads a port’s quantity from its side-car', () => {
    const quantity = quantityOfPort(toy.port('porter_in', 'c_A_i'), toy.unplaced('porter_in'), toy.context())
    expect(quantity).toMatchObject({ instance: 'node_porter_in', variable: 'c_A_i', role: 'reader', locations: [] })
    expect(
      quantityOfPort({ portType: 'general_ports', label: 'x', variables: [] }, toy.unplaced('cell'), toy.context())
    ).toBeNull()
  })

  it('skips a port on a variable its node’s math lacks', () => {
    const cell = toy.unplaced('cell', [], { variables: [{ name: 'volume' }] })
    expect(quantityOfPort(toy.port('cell', 'c_A'), cell, toy.context())).toBeNull()
  })

  it('reads the side-car as it is now rather than the port’s copy', () => {
    const stale = toy.port('porter_in', 'c_A_i')
    stale.annotation.property = 'OPB:00154'
    expect(quantityOfPort(stale, toy.unplaced('porter_in'), toy.context()).property).toBe('OPB:00340')
    const unparsed = buildCouplingContext()
    expect(quantityOfPort(stale, toy.unplaced('porter_in'), unparsed).property).toBe('OPB:00154')
  })

  it('agrees on complementary ports of one property and species, and nothing else', () => {
    const context = toy.context()
    const [cell, porterIn, porterOut] = [toy.unplaced('cell'), toy.unplaced('porter_in'), toy.unplaced('porter_out')]
    expect(annotationsAgree(toy.port('cell', 'c_A'), cell, toy.port('porter_in', 'c_A_i'), porterIn, context)).toBe(true)
    // Reader to reader never agrees.
    expect(
      annotationsAgree(toy.port('porter_in', 'c_A_i'), porterIn, toy.port('porter_out', 'c_A_i'), porterOut, context)
    ).toBe(false)
    // Different properties never agree.
    expect(annotationsAgree(toy.port('cell', 'volume'), cell, toy.port('porter_in', 'c_A_i'), porterIn, context)).toBe(
      false
    )
  })

  it('couples only ports resolved to the same place', () => {
    const context = toy.context()
    const [cell, porterIn] = [toy.unplaced('cell'), toy.unplaced('porter_in')]
    const owner = toy.port('cell', 'c_A')
    const reader = toy.port('porter_in', 'c_A_i')
    // Unplaced, they meet across the edge between them; with no side-cars, nothing resolves.
    expect(annotatedCompatible(owner, cell, reader, porterIn, context)).toBe(true)
    expect(annotatedCompatible(owner, cell, reader, porterIn, buildCouplingContext())).toBe(false)
    const place = { key: 'apical-fluid', label: 'apical fluid' }
    expect(annotatedCompatible(withPlace(owner, place), cell, withPlace(reader, place), porterIn, context)).toBe(true)
    const elsewhere = { key: 'basolateral-fluid' }
    expect(annotatedCompatible(withPlace(owner, place), cell, withPlace(reader, elsewhere), porterIn, context)).toBe(false)
  })
})

describe('mirrorAnnotation', () => {
  it('keeps the partner’s resolved place when the node is not placed', () => {
    const context = toy.context()
    const [porterIn, cell] = [toy.unplaced('porter_in'), toy.unplaced('cell')]
    const partner = withPlace(toy.port('porter_in', 'c_A_i'), { key: 'apical-fluid', label: 'apical fluid' })
    const annotation = mirrorAnnotation(partner, porterIn, cell, context)
    expect(annotation).toMatchObject({
      subject: partner.annotation.subject,
      variable: '',
      property: partner.annotation.property,
      species: partner.annotation.species,
      location: null,
      absoluteLocation: { key: 'apical-fluid' },
      role: 'owner',
      source: { kind: 'copied', mathRef: 'pool.cellml:pool', copiedFrom: { subject: partner.annotation.subject } },
    })
    const copy = mirroredPort(annotation)
    expect(copy).toMatchObject({ portType: 'general_ports', label: '', variables: [], multiportType: 'True' })
    expect(annotatedCompatible(partner, porterIn, copy, cell, context)).toBe(true)
  })

  it('gives a location relative to the edge when neither node is placed', () => {
    const annotation = mirrorAnnotation(toy.port('porter_in', 'c_A_i'), toy.unplaced('porter_in'), toy.unplaced('cell'), toy.context())
    expect(annotation).toMatchObject({ location: 'self', role: 'owner' })
    expect(annotation.absoluteLocation).toBeUndefined()
  })

  it('has no place to give when the partner resolved none', () => {
    const annotation = mirrorAnnotation(
      toy.port('porter_in', 'c_A_i'),
      toy.unplaced('porter_in'),
      toy.unplaced('cell'),
      buildCouplingContext()
    )
    expect(annotation.location).toBeNull()
    expect(annotation.absoluteLocation).toBeUndefined()
  })

  it('numbers a second copy of one subject on a node, so the two stay distinct', () => {
    const context = toy.context()
    const [porterIn, cell] = [toy.unplaced('porter_in'), toy.unplaced('cell')]
    const partner = toy.port('porter_in', 'c_A_i')
    const first = mirroredPort(mirrorAnnotation(partner, porterIn, cell, context))
    const second = mirroredPort(mirrorAnnotation(partner, porterIn, cell, context, [first]))
    expect(second.annotation.contribution).toBe(1)
    expect(portIdentity(first)).not.toBe(portIdentity(second))
  })

  it('returns null for an unannotated partner', () => {
    const port = { portType: 'general_ports', label: 'x', variables: ['x'] }
    expect(mirrorAnnotation(port, toy.unplaced('cell'), toy.unplaced('porter_in'), toy.context())).toBeNull()
  })
})

describe('portsForCouplings', () => {
  const quantityOf = (port) => ({ ...port.annotation, variable: port.variables[0] })

  it('reuses an annotated port already on a node, and makes the others', () => {
    const owner = toy.port('cell', 'c_A')
    const reader = toy.port('porter_in', 'c_A_i')
    const cell = toy.unplaced('cell', [owner])
    const porterIn = toy.unplaced('porter_in')
    const { couplings, addedPorts } = portsForCouplings(porterIn, cell, [
      { source: quantityOf(reader), target: quantityOf(owner) },
    ])
    expect(couplings[0].targetPort).toBe(owner)
    expect(couplings[0].sourcePort).toMatchObject({ portType: 'general_ports', variables: ['c_A_i'] })
    expect(addedPorts.get('node_porter_in')).toEqual([couplings[0].sourcePort])
    expect(addedPorts.has('node_cell')).toBe(false)
  })

  it('makes one port per subject, though two couplings use it', () => {
    const owner = toy.port('cell', 'c_A')
    const reader = toy.port('porter_in', 'c_A_i')
    const [cell, porterIn] = [toy.unplaced('cell'), toy.unplaced('porter_in')]
    const coupling = { source: quantityOf(reader), target: quantityOf(owner) }
    const { couplings, addedPorts } = portsForCouplings(porterIn, cell, [coupling, coupling])
    expect(couplings[0].targetPort).toBe(couplings[1].targetPort)
    expect(addedPorts.get('node_cell')).toHaveLength(1)
  })
})

describe('annotated ports on placed nodes', () => {
  const TOY_NAMES = ['outside', 'cell', 'wall', 'porter_in', 'porter_out', 'vessel']
  const keysOf = (quantity) => quantity.locations.map((location) => location.key)

  it('places a node where its site of the pieces is, its own place first', () => {
    const [own, ...next] = placesOf(toy.node('porter_in'), toy.context())
    expect(own).toMatchObject({ key: 'site:pieces/plasma-membrane.apical', kind: 'membraneProtein', facets: ['apical'] })
    expect(next.map((place) => place.key)).toEqual([
      'site:pieces/cell',
      'site:pieces/plasma-membrane',
      'site:pieces/apical-fluid',
    ])
    expect(isLocatedNode(toy.node('porter_in'), toy.context())).toBe(true)
    expect(isLocatedNode(toy.unplaced('porter_in'), toy.context())).toBe(false)
  })

  it('locates a port’s quantity at its node’s places, named by their labels', () => {
    const porterIn = toy.node('porter_in')
    expect(keysOf(quantityOfPort(toy.port('porter_in', 'c_A_i'), porterIn, toy.context()))).toEqual(['site:pieces/cell'])
    const [outside] = quantityOfPort(toy.port('porter_in', 'c_A_o'), porterIn, toy.context()).locations
    expect(outside).toMatchObject({ key: 'site:pieces/apical-fluid', label: 'Apical fluid (lumen)' })
  })

  it('couples complementary ports at the same place, and nothing else', () => {
    const context = toy.context()
    const [cell, porterIn, porterOut] = [toy.node('cell'), toy.node('porter_in'), toy.node('porter_out')]
    expect(annotatedCompatible(toy.port('cell', 'c_A'), cell, toy.port('porter_in', 'c_A_i'), porterIn, context)).toBe(true)
    // The porter's outside concentration is not the cell's.
    expect(annotatedCompatible(toy.port('cell', 'c_A'), cell, toy.port('porter_in', 'c_A_o'), porterIn, context)).toBe(
      false
    )
    // Reader to reader never couples.
    expect(
      annotatedCompatible(toy.port('porter_in', 'c_A_i'), porterIn, toy.port('porter_out', 'c_A_i'), porterOut, context)
    ).toBe(false)
    // With one end unplaced, the edge between them is where they meet.
    expect(
      annotatedCompatible(toy.port('cell', 'c_A'), toy.unplaced('cell'), toy.port('porter_in', 'c_A_i'), porterIn, context)
    ).toBe(true)
  })

  it('gives a copy the complementary role at a location resolving to the partner’s place', () => {
    const context = toy.context()
    const [porterIn, cell, porterOut] = [toy.node('porter_in'), toy.node('cell'), toy.node('porter_out')]
    const reader = toy.port('porter_in', 'c_A_i')
    const owner = mirrorAnnotation(reader, porterIn, cell, context)
    expect(owner).toMatchObject({ location: 'self', role: 'owner' })
    expect(owner.absoluteLocation).toBeUndefined()
    expect(annotatedCompatible(reader, porterIn, mirroredPort(owner), cell, context)).toBe(true)

    const sum = toy.port('cell', 'v_A')
    const contributor = mirrorAnnotation(sum, cell, porterOut, context)
    expect(contributor).toMatchObject({ location: 'GO:0005737', role: 'contributor' })
    expect(annotatedCompatible(sum, cell, mirroredPort(contributor), porterOut, context)).toBe(true)
  })

  const variablesOf = ({ couplings }) =>
    couplings.map(({ sourcePort, targetPort }) => `${sourcePort.variables[0]} -> ${targetPort.variables[0]}`).sort()

  it('gives the matched couplings for the pair in the edge’s direction, making the ports they need', () => {
    const nodes = TOY_NAMES.map((name) => toy.node(name))
    const [cell, porterIn] = [nodes[1], nodes[3]]
    const result = annotatedCouplingsBetween(porterIn, cell, nodes, toy.context(nodes))
    expect(variablesOf(result)).toEqual(['area -> area', 'c_A_i -> c_A', 'v_A_i -> v_A'])
    expect(result.addedPorts.get('node_cell')).toHaveLength(3)
    expect(result.addedPorts.get('node_porter_in')).toHaveLength(3)

    // Drawn the other way, the couplings follow the edge.
    const reversed = annotatedCouplingsBetween(cell, porterIn, nodes, toy.context(nodes))
    expect(variablesOf(reversed)).toEqual(['area -> area', 'c_A -> c_A_i', 'v_A -> v_A_i'])
  })

  it('joins a cell and its membrane without coupling them, as their toy side-cars share no quantity', async () => {
    // The toy pool has a concentration, a flux, a volume and its membrane's area; the toy wall only a potential and
    // a charge flow.
    const [cell, wall] = [toy.node('cell'), toy.node('wall')]
    expect(variablesOf(annotatedCouplingsBetween(cell, wall, [cell, wall], toy.context([cell, wall])))).toEqual([])

    // Were the wall to annotate its own area, both would own the membrane's area: a clash, still not a coupling.
    const cellml = readToy('wall.cellml').replace(
      '</component>',
      '<variable id="vwallarea" name="area" units="mm2"/></component>'
    )
    const text = `${readToy('wall.ttl')}m:vwallarea bqbiol:isVersionOf opb:00295 ;
    bqbiol:isPropertyOf local:entity_self .
`
    const walled = await parseSidecar(text, { mathRef: 'wall.cellml:wall', cellml })
    const sidecarFor = (mathRef) => (mathRef === walled.mathRef ? walled : toy.sidecarFor(mathRef))
    const nodes = [cell, wall]
    const context = buildCouplingContext({ sidecarFor, nodes, source: PLACEMENT_SOURCE, data: TOY_TEMPLATES })
    const instances = nodes.map((node) => ({
      name: node.id,
      places: placesOf(node, context),
      sidecar: sidecarFor(node.data.mathRef),
    }))
    const { matches, conflicts } = matchCouplings(instances, { locate: PLACEMENT_SOURCE.locate })
    expect(matches).toEqual([])
    expect(conflicts.map(({ a, b }) => [a.variable, b.variable])).toEqual([['area', 'area']])
  })

  it('neither couples nor makes ports for annotations of variables the node’s math lacks', () => {
    const rowsOf = (...names) => ({ variables: names.map((name) => ({ name })) })
    const cell = toy.node('cell', [], rowsOf('area', 'c_A', 'v_A'))
    const porterIn = toy.node('porter_in', [], rowsOf('area', 'c_A_i'))
    const result = annotatedCouplingsBetween(porterIn, cell, [cell, porterIn], toy.context([cell, porterIn]))
    expect(variablesOf(result)).toEqual(['area -> area', 'c_A_i -> c_A'])
  })

  it('reuses an annotated port already on a node', () => {
    const existing = toy.port('cell', 'c_A')
    const cell = toy.node('cell', [existing])
    const porterIn = toy.node('porter_in')
    const result = annotatedCouplingsBetween(porterIn, cell, [cell, porterIn], toy.context([cell, porterIn]))
    expect(result.couplings.find(({ targetPort }) => targetPort.variables[0] === 'c_A').targetPort).toBe(existing)
    expect(result.addedPorts.get('node_cell')).toHaveLength(2)
  })

  it('drops a held-constant node’s aggregators', () => {
    const outside = toy.node('outside', [], { annotationOverlay: { heldConstant: true } })
    const porterIn = toy.node('porter_in')
    const nodes = [outside, porterIn]
    expect(variablesOf(annotatedCouplingsBetween(outside, porterIn, nodes, toy.context(nodes)))).toEqual([
      'c_A -> c_A_o',
    ])
    const free = toy.node('outside')
    expect(variablesOf(annotatedCouplingsBetween(free, porterIn, [free, porterIn], toy.context([free, porterIn])))).toEqual([
      'c_A -> c_A_o',
      'v_A -> v_A_o',
    ])
    // A sum held at 0 couples nothing, so a save that holds it drops the couplings into it.
    const [sum, flux] = [toy.port('outside', 'v_A'), toy.port('porter_in', 'v_A_o')]
    expect(annotatedCompatible(sum, free, flux, porterIn, toy.context(nodes))).toBe(true)
    expect(annotatedCompatible(sum, outside, flux, porterIn, toy.context(nodes))).toBe(false)
    expect(annotatedCompatible(toy.port('outside', 'c_A'), outside, toy.port('porter_in', 'c_A_o'), porterIn, toy.context(nodes))).toBe(
      true
    )
  })

  it('gives nothing when a node is unplaced', () => {
    const cell = toy.unplaced('cell')
    const porterIn = toy.node('porter_in')
    expect(annotatedCouplingsBetween(porterIn, cell, [cell, porterIn], toy.context([cell, porterIn])).couplings).toEqual(
      []
    )
  })
})

describe('annotated ports in a microdomain', () => {
  it('couples a module in a microdomain with the cell it lies open to', () => {
    const pieces = getBuiltInPieceTemplate('cardiomyocyte').pieces
    const cell = toy.node('cell', [], { bioView: { site: 'pieces/myocyte' } })
    // A porter's inner side reads and adds to the cytoplasm, which from the cleft is the cell's inside.
    const inCleft = toy.node('porter_in', [], { bioView: { site: 'pieces/cleft' } })
    const nodes = [cell, inCleft]
    const context = buildCouplingContext({ sidecarFor: toy.sidecarFor, nodes, source: PLACEMENT_SOURCE, data: { pieces } })
    const { couplings } = annotatedCouplingsBetween(inCleft, cell, nodes, context)
    const pairs = couplings.map(({ sourcePort, targetPort }) => `${sourcePort.variables[0]} -> ${targetPort.variables[0]}`)
    expect(pairs).toEqual(expect.arrayContaining(['c_A_i -> c_A', 'v_A_i -> v_A']))
  })
})

describe('annotated couplings across a drawn edge', () => {
  let sidecars
  /** The toy pool with its space kind set, as its own module. */
  const kindedPool = (term) =>
    parseSidecar(
      readToy('pool.ttl')
        .replace('local:entity_self bqbiol:is sbo:0000290 .', `local:entity_self bqbiol:is sbo:0000290 ; bqbiol:isVersionOf go:${term} .`)
        .replace('<./pool.ttl#>', `<./${term}.ttl#>`),
      { mathRef: `${term}.cellml:pool`, cellml: readToy('pool.cellml') }
    )

  beforeAll(async () => {
    sidecars = [toy.sidecarFor('pool.cellml:pool'), toy.sidecarFor('porter.cellml:porter'), await kindedPool('0005576'), await kindedPool('0005737')]
  })

  const node = (id, mathRef, data = {}) => ({ id, data: { name: id, mathRef, ports: [], ...data } })
  const contextFor = (nodes) =>
    buildCouplingContext({
      sidecarFor: (mathRef) => sidecars.find((sidecar) => sidecar.mathRef === mathRef) ?? null,
      nodes,
      source: PLACEMENT_SOURCE,
      data: { pieces: [] },
    })
  const coupled = (source, target, nodes = [source, target]) =>
    annotatedCouplingsBetween(source, target, nodes, contextFor(nodes)).couplings.map(
      ({ sourcePort, targetPort }) => `${sourcePort.annotation.variable} -> ${targetPort.annotation.variable}`
    )

  it('ignores a space kind a side-car saved, as only placement says what space a compartment is', () => {
    const porter = node('porter', 'porter.cellml:porter')
    expect(coupled(node('lumen', '0005576.cellml:pool'), porter)).toEqual([])
    expect(coupled(node('cytosol', '0005737.cellml:pool'), porter)).toEqual([])
  })

  it('couples nothing next to a compartment of unknown kind where a quantity could be either side', () => {
    expect(coupled(node('pool', 'pool.cellml:pool'), node('porter', 'porter.cellml:porter'))).toEqual([])
  })

  it('places the two nodes only for each other', () => {
    const [lumen, porter, other] = [node('lumen', '0005576.cellml:pool'), node('porter', 'porter.cellml:porter'), node('x', 'porter.cellml:porter')]
    const context = edgeContext(lumen, porter, contextFor([lumen, porter, other]))
    expect(placesOf(lumen, context).map((place) => place.key)).toEqual(['node:lumen', 'node:lumen#membrane'])
    // A compartment, whatever its side-car once said, could be either side of the porter's membrane.
    expect(placesOf(porter, context)).toMatchObject([
      { key: 'node:porter', kind: 'membraneProtein', as: [] },
      { key: 'node:lumen', as: ['GO:0005737', 'GO:0005576'] },
      { key: 'node:lumen#membrane', as: ['GO:0005886'] },
    ])
    expect(placesOf(other, context)).toEqual([])
  })

  it('keeps placement where both nodes are placed', () => {
    const [cell, porterIn] = [toy.node('cell'), toy.node('porter_in')]
    const context = toy.context([cell, porterIn])
    expect(edgeContext(cell, porterIn, context)).toBe(context)
  })
})

describe('a tube whose two ends answer to the same place', () => {
  // As the portal vein between two capillaries: both ends are outside every membrane, so both are extracellular, and
  // a tube quantity annotated there could be at either end.
  const pieces = [
    { id: 'upstream', kind: 'compartment', label: 'Upstream' },
    { id: 'downstream', kind: 'compartment', label: 'Downstream' },
    { id: 'pipe', kind: 'tube', label: 'Pipe', ends: ['upstream', 'downstream'] },
  ]
  let sidecarFor
  const placed = (id, mathRef, site) => ({
    id,
    position: { x: 0, y: 0 },
    data: { name: id, mathRef, ports: [], bioView: { site: `pieces/${site}` } },
  })

  beforeAll(async () => {
    const extracellular = readToy('duct.ttl').replace(/GO_0001750|GO_0001917/g, 'GO_0005576')
    const duct = await parseSidecar(extracellular, { mathRef: 'duct.cellml:duct', cellml: readToy('duct.cellml') })
    sidecarFor = (mathRef) => (mathRef === duct.mathRef ? duct : toy.sidecarFor(mathRef))
  })

  const setUp = () => {
    const nodes = [
      placed('up', 'pool.cellml:pool', 'upstream'),
      placed('down', 'pool.cellml:pool', 'downstream'),
      placed('pipe', 'duct.cellml:duct', 'pipe'),
    ]
    const context = buildCouplingContext({ sidecarFor, nodes, source: PLACEMENT_SOURCE, data: { pieces } })
    return { nodes, context }
  }

  it('couples neither end, rather than each tube quantity to both', () => {
    const { nodes, context } = setUp()
    const [up, down, pipe] = nodes
    expect(annotatedCouplingsBetween(pipe, up, nodes, context).couplings).toEqual([])
    expect(annotatedCouplingsBetween(pipe, down, nodes, context).couplings).toEqual([])
  })

  it('names the places each such quantity could couple to', () => {
    const { nodes, context } = setUp()
    const ambiguous = ambiguousVariables(nodes, nodes[2], context)
    expect(Object.fromEntries(ambiguous)).toEqual({
      c_A_a: ['up', 'down'],
      c_A_b: ['up', 'down'],
      v_A_a: ['up', 'down'],
      v_A_b: ['up', 'down'],
    })
    // A compartment owning its own quantity rightly couples to many, so isn't ambiguous.
    expect(ambiguousVariables(nodes, nodes[0], context).size).toBe(0)
  })

  it('couples each end’s quantities to the compartment at that end, when they are annotated by end', async () => {
    const pipe = await parseSidecar(readToy('pipe.ttl'), { mathRef: 'pipe.cellml:duct', cellml: readToy('duct.cellml') })
    const byEnd = (mathRef) => (mathRef === pipe.mathRef ? pipe : sidecarFor(mathRef))
    const nodes = [
      placed('up', 'pool.cellml:pool', 'upstream'),
      placed('down', 'pool.cellml:pool', 'downstream'),
      placed('pipe', 'pipe.cellml:duct', 'pipe'),
    ]
    const context = buildCouplingContext({ sidecarFor: byEnd, nodes, source: PLACEMENT_SOURCE, data: { pieces } })
    const pairs = (other) =>
      annotatedCouplingsBetween(nodes[2], other, nodes, context).couplings.map(
        ({ sourcePort, targetPort }) => `${sourcePort.variables[0]} -> ${targetPort.variables[0]}`
      )
    expect(pairs(nodes[0])).toEqual(['c_A_a -> c_A', 'v_A_a -> v_A'])
    expect(pairs(nodes[1])).toEqual(['c_A_b -> c_A', 'v_A_b -> v_A'])
    expect(ambiguousVariables(nodes, nodes[2], context).size).toBe(0)
  })
})

describe('a process in a zone of a compartment', () => {
  const NA = 'CHEBI:29101'
  const inIt = {
    c_A: { property: 'OPB:00340', species: [NA], location: 'container' },
    v_A: { property: 'OPB:00592', species: [NA], location: 'container' },
  }
  let sidecarFor
  const placed = (id, mathRef, site) => ({
    id,
    position: { x: 0, y: 0 },
    data: { name: id, mathRef, ports: [], bioView: { site: `pieces/${site}` } },
  })
  const pairs = (process, other, nodes, context) =>
    annotatedCouplingsBetween(process, other, nodes, context).couplings.map(
      ({ sourcePort, targetPort }) => `${sourcePort.variables[0]} -> ${targetPort.variables[0]}`
    )

  beforeAll(async () => {
    const text = await editSidecar('', 'process.cellml:pool', { componentKind: 'process', variables: inIt, cellml: readToy('pool.cellml') })
    const process = await parseSidecar(text, { mathRef: 'process.cellml:pool', cellml: readToy('pool.cellml') })
    sidecarFor = (mathRef) => (mathRef === process.mathRef ? process : toy.sidecarFor(mathRef))
  })

  it('couples to the region its zone is in, outside every membrane', () => {
    const pieces = [
      { id: 'body', kind: 'compartment', label: 'Body' },
      { id: 'zone', kind: 'zone', label: 'Process zone', compartment: 'body' },
    ]
    const nodes = [placed('body', 'pool.cellml:pool', 'body'), placed('sink', 'process.cellml:pool', 'zone')]
    const context = buildCouplingContext({ sidecarFor, nodes, source: PLACEMENT_SOURCE, data: { pieces } })
    expect(pairs(nodes[1], nodes[0], nodes, context).sort()).toEqual(['c_A -> c_A', 'v_A -> v_A'])
  })

  it('couples to the cell its zone is in', () => {
    const cell = toy.node('cell')
    const process = { ...toy.node('cell'), id: 'node_metabolism', data: { name: 'metabolism', mathRef: 'process.cellml:pool', ports: [], bioView: { site: 'pieces/metabolism' } } }
    const nodes = [cell, process]
    const context = buildCouplingContext({ sidecarFor, nodes, source: PLACEMENT_SOURCE, data: TOY_TEMPLATES })
    expect(pairs(process, cell, nodes, context).sort()).toEqual(['c_A -> c_A', 'v_A -> v_A'])
  })
})

describe('a membrane protein on a microdomain’s stretch of membrane', () => {
  // A cell whose bottom membrane meets a microdomain inside along its right half, with a protein there.
  const { pieces, errors } = validatePieces([
    { id: 'cell', kind: 'compartment', label: 'Compartment 1' },
    {
      id: 'membrane',
      kind: 'membrane',
      label: 'Membrane',
      encloses: ['cell'],
      sides: { bottom: [{ id: 'basal', label: 'Basal', to: 0.5 }, { id: 'micro', label: 'Micro' }] },
    },
    {
      id: 'micro',
      kind: 'compartment',
      label: 'Compartment 2',
      parent: 'cell',
      docks: [{ on: 'membrane', side: 'bottom', face: 'inside', from: 0.5, to: 1 }],
      depth: 40,
    },
  ])
  const placed = (id, mathRef, site) => ({
    id,
    position: { x: 0, y: 0 },
    data: { name: id, mathRef, ports: [], bioView: { site: `pieces/${site}` } },
  })

  /** The nodes and a context, the microdomain's c_A_host annotated at its host or, with atSelf, at itself. */
  const setUp = async ({ atSelf = false } = {}) => {
    const ttl = readToy('microdomain.ttl').replace(/(local:Na_host[^.]*isPartOf) go:0005737/, (_, head) =>
      atSelf ? `${head} local:entity_self` : `${head} go:0005737`
    )
    const micro = await parseSidecar(ttl, {
      mathRef: 'microdomain.cellml:microdomain',
      cellml: readToy('microdomain.cellml'),
    })
    const sidecarFor = (mathRef) => (mathRef === micro.mathRef ? micro : toy.sidecarFor(mathRef))
    const nodes = [
      placed('enterocyte', 'pool.cellml:pool', 'cell'),
      placed('microdomain', micro.mathRef, 'micro'),
      placed('Katp', 'porter.cellml:porter', 'membrane.micro'),
    ]
    return { nodes, context: buildCouplingContext({ sidecarFor, nodes, source: PLACEMENT_SOURCE, data: { pieces } }) }
  }
  const pairs = (a, b, nodes, context) =>
    annotatedCouplingsBetween(a, b, nodes, context).couplings.map(
      ({ sourcePort, targetPort }) => `${sourcePort.variables[0]} -> ${targetPort.variables[0]}`
    )

  it('validates', () => expect(errors).toEqual([]))

  it('couples the protein’s inside to the microdomain, and the microdomain’s host quantity to the cell', async () => {
    const { nodes, context } = await setUp()
    const [cell, micro, protein] = nodes
    expect(pairs(micro, protein, nodes, context)).toEqual(['c_A -> c_A_i'])
    expect(pairs(cell, micro, nodes, context)).toEqual(['c_A -> c_A_host'])
    expect(ambiguousVariables(nodes, protein, context).size).toBe(0)
  })

  it('names the variables when more than one of a node’s could couple', async () => {
    const { nodes, context } = await setUp({ atSelf: true })
    const [, micro, protein] = nodes
    expect(pairs(micro, protein, nodes, context)).toEqual([])
    expect(ambiguousVariables(nodes, protein, context).get('c_A_i')).toEqual(['microdomain’s c_A and c_A_host'])
  })

  it('names the sides after the instances there', async () => {
    const { nodes, context } = await setUp()
    const [, micro, protein] = nodes
    expect(sideNamesOf(protein, context)[GO.cytoplasm]).toBe('microdomain')
    expect(sideNamesOf(micro, context)[GO.cytoplasm]).toBe('enterocyte')
  })
})
