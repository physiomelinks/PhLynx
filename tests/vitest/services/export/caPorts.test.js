import { describe, expect, it } from 'vitest'

import { caPortChoiceKey, deriveCaPorts } from '../../../../src/services/export/caPorts.js'

const CONC = 'OPB:00340'
const FLOW = 'OPB:00592'
const VOLUME = 'OPB:00154'
const NA = 'CHEBI:29101'

/**
 * An annotated port of one variable.
 *
 * @param {string} variable
 * @param {Object} annotation - Its property, species, role and location.
 * @param {string} [multiportType]
 * @returns {Object}
 */
function annotated(variable, { property, species = [], role = 'reader', location = 'GO:0005737' }, multiportType = 'True') {
  return {
    portType: 'general_ports',
    label: '',
    variables: [variable],
    multiportType,
    annotation: { subject: `m#${variable}`, variable, property, species, role, location, source: { kind: 'sidecar' } },
  }
}

const labelled = (label, variables, multiportType = 'None', portType = 'general_ports') => ({ portType, label, variables, multiportType })

const node = (name, ports = [], data = {}) => ({ id: name, data: { name, ports, ...data } })

const edge = (source, target, couplings, data = {}) => ({
  id: `${source}-${target}`,
  source,
  target,
  data: { couplings: couplings.map(([sourcePort, targetPort]) => ({ sourcePort, targetPort })), ...data },
})

/**
 * Pairs the derived ports as CA does: on each edge, the source's exit and general ports with the target's entrance and
 * general ports of the same port_type, variable by position.
 *
 * @param {Map<string, Array>} ports
 * @param {Array} edges
 * @returns {string[]} As 'source.variable → target.variable', sorted.
 */
function caPairs(ports, edges) {
  const pairs = []
  for (const { source, target } of edges) {
    const outs = (ports.get(source) ?? []).filter((port) => port.portType !== 'entrance_ports')
    const ins = (ports.get(target) ?? []).filter((port) => port.portType !== 'exit_ports')
    for (const out of outs) {
      for (const into of ins.filter((port) => port.label === out.label)) {
        out.variables.forEach((variable, i) => pairs.push(`${source}.${variable} → ${target}.${into.variables[i]}`))
      }
    }
  }
  return pairs.sort()
}

/**
 * The pairs PhLynx couples, as caPairs gives them.
 *
 * @param {Array} edges
 * @returns {string[]}
 */
function phlynxPairs(edges) {
  return edges
    .flatMap(({ source, target, data }) =>
      data.couplings.flatMap(({ sourcePort, targetPort }) =>
        sourcePort.variables.map((variable, i) => `${source}.${variable} → ${target}.${targetPort.variables[i]}`)
      )
    )
    .sort()
}

describe('deriveCaPorts', () => {
  const cNa = (variable, role = 'reader', location) => annotated(variable, { property: CONC, species: [NA], role, location })
  const vNa = (variable, role = 'contributor', multiportType = 'True') => annotated(variable, { property: FLOW, species: [NA], role }, multiportType)

  it('derives nothing for a workspace with label ports only', () => {
    const p = labelled('pressure', ['u'])
    const nodes = [node('a', [p]), node('b', [p])]
    expect(deriveCaPorts(nodes, [edge('a', 'b', [[p, p]])])).toEqual({ ports: new Map(), problems: [], conflicts: [] })
  })

  it('names a coupled pair by its property and species, exit and entrance ports by the edge direction', () => {
    const nodes = [node('cell', [cNa('c_Na', 'owner', 'self')]), node('pump', [cNa('c_Na_i')])]
    const edges = [edge('cell', 'pump', [[cNa('c_Na', 'owner', 'self'), cNa('c_Na_i')]])]
    const { ports, problems } = deriveCaPorts(nodes, edges)
    expect(problems).toEqual([])
    expect(ports.get('cell')).toEqual([{ portType: 'exit_ports', label: 'c_Na', variables: ['c_Na'], multiportType: 'True' }])
    expect(ports.get('pump')).toEqual([{ portType: 'entrance_ports', label: 'c_Na', variables: ['c_Na_i'], multiportType: 'True' }])
    expect(caPairs(ports, edges)).toEqual(phlynxPairs(edges))
  })

  it('makes a Sum coupled on several edges one Sum port, summing every contributor', () => {
    const sum = vNa('v_Na', 'aggregator', 'Sum')
    const nodes = [node('cell', [sum]), node('pump', [vNa('v_pump')]), node('leak', [vNa('v_leak')])]
    const edges = [edge('pump', 'cell', [[vNa('v_pump'), sum]]), edge('leak', 'cell', [[vNa('v_leak'), sum]])]
    const { ports, problems } = deriveCaPorts(nodes, edges)
    expect(problems).toEqual([])
    expect(ports.get('cell')).toEqual([{ portType: 'entrance_ports', label: 'v_Na', variables: ['v_Na'], multiportType: 'Sum' }])
    expect(ports.get('pump')).toEqual([{ portType: 'exit_ports', label: 'v_Na', variables: ['v_pump'], multiportType: 'True' }])
    expect(caPairs(ports, edges)).toEqual(phlynxPairs(edges))
  })

  it('makes an owner read by several instances one port that takes them all', () => {
    // A port stored as one connection still takes several once several edges couple it.
    const owner = { ...cNa('c_Na', 'owner', 'self'), multiportType: 'None' }
    const nodes = [node('cell', [owner]), node('pump', [cNa('c_i')]), node('leak', [cNa('c_i')])]
    const edges = [edge('cell', 'pump', [[owner, cNa('c_i')]]), edge('cell', 'leak', [[owner, cNa('c_i')]])]
    const { ports, problems } = deriveCaPorts(nodes, edges)
    expect(problems).toEqual([])
    expect(ports.get('cell')).toEqual([{ portType: 'exit_ports', label: 'c_Na', variables: ['c_Na'], multiportType: 'True' }])
    expect(caPairs(ports, edges)).toEqual(phlynxPairs(edges))
  })

  it('gives a variable coupled in both directions one general port', () => {
    const owner = cNa('c_Na', 'owner', 'self')
    const nodes = [node('cell', [owner]), node('pump', [cNa('c_i')]), node('leak', [cNa('c_i')])]
    const edges = [edge('cell', 'pump', [[owner, cNa('c_i')]]), edge('leak', 'cell', [[cNa('c_i'), owner]])]
    const { ports } = deriveCaPorts(nodes, edges)
    expect(ports.get('cell')).toEqual([{ portType: 'general_ports', label: 'c_Na', variables: ['c_Na'], multiportType: 'True' }])
    expect(caPairs(ports, edges)).toEqual(phlynxPairs(edges))
  })

  it("adds the owner's instance where groups would share a name", () => {
    const nodes = [node('cell', []), node('lumen', []), node('pump', [])]
    const edges = [
      edge('cell', 'pump', [[cNa('c_Na', 'owner', 'self'), cNa('c_Na_i')]]),
      edge('lumen', 'pump', [[cNa('c_Na', 'owner', 'self'), cNa('c_Na_o')]]),
    ]
    const { ports, problems } = deriveCaPorts(nodes, edges)
    expect(problems).toEqual([])
    expect(ports.get('pump').map((port) => [port.label, port.variables[0]])).toEqual([
      ['c_Na_cell', 'c_Na_i'],
      ['c_Na_lumen', 'c_Na_o'],
    ])
    expect(caPairs(ports, edges)).toEqual(phlynxPairs(edges))
  })

  it('keeps clear of the labels in use, and names a quantity with no known property by its variable', () => {
    const odd = annotated('x', { property: 'OPB:99999', role: 'owner', location: 'self' })
    const nodes = [node('cell', [labelled('c_Na', ['u'])]), node('pump', [])]
    const edges = [edge('cell', 'pump', [[cNa('c_Na', 'owner', 'self'), cNa('c_i')], [odd, annotated('y', { property: 'OPB:99999' })]])]
    const { ports } = deriveCaPorts(nodes, edges)
    expect(ports.get('pump').map((port) => port.label)).toEqual(['c_Na_2', 'x'])
  })

  it("writes a mixed instance's manual couplings through their label ports, and leaves out its other ports", () => {
    const hidden = labelled('pressure', ['u'], 'True')
    const unused = labelled('spare', ['C'])
    const owner = cNa('c_Na', 'owner', 'self')
    const nodes = [node('cell', [hidden, unused, owner, annotated('volume', { property: VOLUME, role: 'owner' })]), node('heart', [hidden]), node('pump', [cNa('c_i')])]
    const edges = [edge('heart', 'cell', [[hidden, hidden]]), edge('cell', 'pump', [[owner, cNa('c_i')]])]
    const { ports, problems } = deriveCaPorts(nodes, edges)
    expect(problems).toEqual([])
    expect(ports.get('cell')).toEqual([hidden, { portType: 'exit_ports', label: 'c_Na', variables: ['c_Na'], multiportType: 'True' }])
    // An instance with no annotations keeps its own ports.
    expect(ports.has('heart')).toBe(false)
  })

  it('never writes the manual couplings an edge keeps aside', () => {
    const owner = cNa('c_Na', 'owner', 'self')
    const aside = labelled('c_Na_int', ['c_Na'])
    const nodes = [node('cell', [aside, owner]), node('pump', [labelled('c_Na_int', ['c_i']), cNa('c_i')])]
    const edges = [edge('cell', 'pump', [[owner, cNa('c_i')]], { manualCouplings: [{ sourcePort: aside, targetPort: labelled('c_Na_int', ['c_i']) }] })]
    const { ports } = deriveCaPorts(nodes, edges)
    expect(ports.get('cell').map((port) => port.label)).toEqual(['c_Na'])
    expect(ports.get('pump').map((port) => port.label)).toEqual(['c_Na'])
  })

  it('leaves out the aggregators of an instance holding its summed flows at 0', () => {
    const sum = vNa('v_Na', 'aggregator', 'Sum')
    const owner = cNa('c_Na', 'owner', 'self')
    const nodes = [node('lumen', [sum, owner], { annotationOverlay: { heldConstant: true } }), node('pump', [])]
    const edges = [edge('lumen', 'pump', [[sum, vNa('v_o')], [owner, cNa('c_o')]])]
    const { ports } = deriveCaPorts(nodes, edges)
    expect(ports.get('lumen').map((port) => port.variables[0])).toEqual(['c_Na'])
    expect(ports.get('pump').map((port) => port.variables[0])).toEqual(['c_o'])
  })

  it('refuses two variables of one instance coupled to each other, as one port_type would join them', () => {
    const nodes = [node('cell', []), node('pump', []), node('leak', [])]
    const edges = [edge('cell', 'pump', [[cNa('c_Na', 'owner', 'self'), cNa('c_i')]]), edge('leak', 'pump', [[cNa('c_x'), cNa('c_o')]]), edge('leak', 'cell', [[cNa('c_x'), cNa('c_Na', 'owner', 'self')]])]
    expect(deriveCaPorts(nodes, edges).problems).toContain("pump's c_i and c_o are coupled through the same variables, which CA would join in one port")
  })

  it('refuses a pairing CA would make that PhLynx does not', () => {
    // cell.c_Na reaches pump through relay; the cell → pump edge couples only volume, but shares the port_type.
    const owner = cNa('c_Na', 'owner', 'self')
    const vol = annotated('W', { property: VOLUME, role: 'owner', location: 'self' })
    const nodes = [node('cell', []), node('relay', []), node('pump', [])]
    const edges = [
      edge('cell', 'relay', [[owner, cNa('c_r')]]),
      edge('relay', 'pump', [[cNa('c_r'), cNa('c_i')]]),
      edge('cell', 'pump', [[vol, annotated('W_i', { property: VOLUME })]]),
    ]
    expect(deriveCaPorts(nodes, edges).problems).toContain('CA would couple cell.c_Na to pump.c_i through "c_Na", which PhLynx doesn\'t')
  })

  describe('a variable both a label port and an annotation coupling use', () => {
    const owner = cNa('c_Na', 'owner', 'self')
    const workspace = (variables) => {
      const label = labelled('conc', variables)
      const nodes = [node('cell', [label, owner]), node('heart', [label]), node('pump', [])]
      const edges = [edge('heart', 'cell', [[label, label]]), edge('cell', 'pump', [[owner, cNa('c_i')]])]
      return { nodes, edges }
    }
    const conflict = (choice) => ({
      key: caPortChoiceKey('cell', 'c_Na'),
      nodeId: 'cell',
      instance: 'cell',
      variable: 'c_Na',
      labelPort: 'conc',
      annotationPort: 'c_Na',
      choice,
    })

    it('is written in the annotation port by default, its label port going when it has nothing left', () => {
      const { nodes, edges } = workspace(['c_Na'])
      const { ports, problems, conflicts } = deriveCaPorts(nodes, edges)
      expect(problems).toEqual([])
      expect(conflicts).toEqual([conflict('annotation')])
      expect(ports.get('cell')).toEqual([{ portType: 'exit_ports', label: 'c_Na', variables: ['c_Na'], multiportType: 'True' }])
    })

    it('stays in its label port when chosen, with no annotation port on that instance', () => {
      const { nodes, edges } = workspace(['c_Na'])
      const choices = new Map([[caPortChoiceKey('cell', 'c_Na'), 'label']])
      const { ports, problems, conflicts } = deriveCaPorts(nodes, edges, { choices })
      expect(problems).toEqual([])
      expect(conflicts).toEqual([conflict('label')])
      expect(ports.get('cell')).toEqual([labelled('conc', ['c_Na'])])
      expect(ports.get('pump').map((port) => port.label)).toEqual(['c_Na'])
    })

    it("keeps its label port's other variables", () => {
      const { nodes, edges } = workspace(['V', 'c_Na'])
      nodes[0].data.ports[0].multiportType = ['None', 'True']
      const { ports, problems } = deriveCaPorts(nodes, edges)
      expect(problems).toEqual([])
      expect(ports.get('cell')).toEqual([
        { portType: 'general_ports', label: 'conc', variables: ['V'], multiportType: ['None'] },
        { portType: 'exit_ports', label: 'c_Na', variables: ['c_Na'], multiportType: 'True' },
      ])
    })

    it('refuses a choice that would shift the pairing of its label port', () => {
      const { nodes, edges } = workspace(['c_Na', 'V'])
      expect(deriveCaPorts(nodes, edges).problems).toEqual(['CA would couple heart.c_Na to cell.V through "conc", which PhLynx doesn\'t'])
    })
  })
})
