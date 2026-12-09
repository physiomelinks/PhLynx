import { describe, expect, it } from 'vitest'

import {
  buildParameterOverrides,
  computeScanBounds,
  createSliderDefinition,
  groupBySliderValue,
  pickDefaultValue,
  putSlider,
  removeSlider,
  slidableTest,
  sliderValueKey,
} from '../../../../src/services/simulation/parameterSliders.js'

const GLOBALS = { R: { value: '8.314' } }
const getGlobalConstant = (name) => GLOBALS[name]
const node = {
  id: 'n1',
  data: {
    name: 'cell',
    variables: [
      { name: 'k', type: 'constant', value: '2', units: 'per_second' },
      { name: 'R', type: 'global_constant', value: '1' },
      { name: 'x_init', type: 'constant', value: '0.5' },
      { name: 'v', type: 'variable' },
      { name: 'u', type: 'boundary_condition', value: '1' },
    ],
  },
}

describe('slidableTest', () => {
  const slidableNames = (nodes, edges) => {
    const isSlidable = slidableTest(nodes, edges)
    return nodes.flatMap((each) => each.data.variables.filter((row) => isSlidable(each.id, row)).map((row) => `${each.id}.${row.name}`))
  }
  const port = (variables) => ({ label: 'p', variables })
  const edge = (source, target, name) => ({
    source,
    target,
    data: { couplings: [{ sourcePort: port([name]), targetPort: port([name]) }] },
  })

  it('offers constants, global constants, initial values and boundary conditions that use their own value', () => {
    expect(slidableNames([node], [])).toEqual(['n1.k', 'n1.R', 'n1.x_init', 'n1.u'])
  })

  it('offers neither a constant nor a boundary condition whose value a connection supplies', () => {
    const source = { id: 'src', data: { name: 'src', variables: [{ name: 'q', type: 'variable' }, { name: 'P', type: 'variable' }] } }
    const sink = {
      id: 'sink',
      data: {
        name: 'sink',
        variables: [
          { name: 'q', type: 'constant', value: '1' },
          { name: 'P', type: 'boundary_condition', value: '100' },
          { name: 'P_out', type: 'boundary_condition', value: '' },
        ],
      },
    }
    expect(slidableNames([source, sink], [edge('src', 'sink', 'q'), edge('src', 'sink', 'P')])).toEqual([])
  })

  it('offers only constants while a port the export rejects stops the connections resolving', () => {
    const broken = { ...node, data: { ...node.data, ports: [{ label: 'p', variables: ['k', 'u'], multiportType: ['Sum'] }] } }
    expect(slidableNames([broken], [])).toEqual(['n1.k', 'n1.R', 'n1.x_init'])
  })
})

describe('parameter sliders', () => {

  it('takes a global constant’s shared value rather than the node’s copy', () => {
    expect(pickDefaultValue(node.data.variables[1], getGlobalConstant)).toBe(8.314)
    expect(pickDefaultValue({ type: 'constant', value: 'abc' }, getGlobalConstant)).toBeNull()
  })

  it('starts a slider 10% either side of the value', () => {
    expect(computeScanBounds(2)).toEqual({ min: 1.8, max: 2.2 })
    expect(computeScanBounds(null)).toEqual({ min: null, max: null })
  })

  it('defines a slider as a parameter scan selection', () => {
    expect(createSliderDefinition(node, node.data.variables[0], getGlobalConstant)).toEqual({
      key: 'n1::k',
      nodeId: 'n1',
      nodeName: 'cell',
      parameterName: 'k',
      selected: true,
      units: 'per_second',
      type: 'constant',
      min: 1.8,
      default: 2,
      max: 2.2,
      step: null,
      label: null,
    })
  })

  it('adds, replaces and removes sliders, keeping other config', () => {
    const definition = createSliderDefinition(node, node.data.variables[0], getGlobalConstant)
    const added = putSlider({ other: true, selections: [] }, definition)
    const replaced = putSlider(added, { ...definition, max: 9 })
    expect(replaced).toEqual({ other: true, selections: [{ ...definition, max: 9 }] })
    expect(removeSlider(replaced, 'n1::k')).toEqual({ other: true, selections: [] })
  })

  it('keeps one value for every slider on a global constant', () => {
    const onA = createSliderDefinition(node, node.data.variables[1], getGlobalConstant)
    const onB = createSliderDefinition({ ...node, id: 'n2' }, node.data.variables[1], getGlobalConstant)
    expect(sliderValueKey(onA)).toBe('global::R')
    expect(sliderValueKey(onB)).toBe('global::R')
    expect(sliderValueKey(createSliderDefinition(node, node.data.variables[0], getGlobalConstant))).toBe('n1::k')
  })

  it('turns slider values into row and global overrides, for defined sliders only', () => {
    const definitions = [
      createSliderDefinition(node, node.data.variables[0], getGlobalConstant),
      createSliderDefinition(node, node.data.variables[1], getGlobalConstant),
    ]
    const overrides = buildParameterOverrides(definitions, new Map([['n1::k', 3], ['global::R', 9], ['gone::x', 1]]))
    expect([...overrides.rows]).toEqual([['n1::k', 3]])
    expect([...overrides.globals]).toEqual([['R', 9]])
  })
})

describe('groupBySliderValue', () => {
  it('groups a global constant’s sliders from several instances, in the order first met', () => {
    const a = { key: 'a.k', type: 'constant', parameterName: 'k' }
    const r1 = { key: 'a.R', type: 'global_constant', parameterName: 'R' }
    const r2 = { key: 'b.R', type: 'global_constant', parameterName: 'R' }
    expect(groupBySliderValue([r1, a, r2])).toEqual([
      { valueKey: sliderValueKey(r1), items: [r1, r2] },
      { valueKey: 'a.k', items: [a] },
    ])
  })

  it('reads the definitions from the items it is given', () => {
    const r = { definition: { key: 'a.R', type: 'global_constant', parameterName: 'R' } }
    expect(groupBySliderValue([r], (item) => item.definition)[0].items).toEqual([r])
  })
})
