import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { analyzeMathXml } from '../../../src/services/math/analyzeMath.js'
import { reconcileRows } from '../../../src/services/math/reconcileRows.js'
import { migrateWorkspace } from '../../../src/services/workspaceMigrator.js'
import { useLibraryStore } from '../../../src/stores/libraryStore.js'
import { resolvePortCouplings } from '../../../src/utils/edges.js'
import { generateFlattenedModel } from '../../../src/utils/cellml.js'
import { multiportSummary } from '../../../src/utils/multiport.js'
import { interpretUnitExpression } from '../../../src/utils/unitExpression.js'
import { resolveBoundaryValues } from '../../../src/services/export/boundaryValues.js'
import {
  applyParameterOverrides,
  checkScope,
  resolveScope,
  scopedModelInputs,
} from '../../../src/services/simulation/scopedModel.js'
import { buildVariableMapping, mapInspectionModules, readNodeSeries } from '../../../src/services/simulation/variableMapping.js'
import { variableKey } from '../../../src/utils/variableKeys.js'
import { setNodePlotVariables } from '../../../src/services/simulation/plotSelections.js'
import { ensureLibCellmlReady } from '../helpers/libcellml-bootstrap.js'
import { syntheticCase } from '../helpers/syntheticWorkspaces/index.js'

/** Flattens a scope on the main thread, as the libCellML worker does for a run. */
function buildScopedModel(scope, libraryStore, options = {}) {
  const { nodes, edges, inspectionModules, options: scoped } = scopedModelInputs(scope, libraryStore)
  return generateFlattenedModel(nodes, edges, libraryStore, inspectionModules, { ...scoped, ...options })
}

const MATH_REF = 'file:decay'
// dx/dt = g - k * x. The initialiser is private, as math saved before variables were always public may have.
const XML = `<model xmlns="http://www.cellml.org/cellml/2.0#" name="decay">
  <component name="decay">
    <variable name="t" units="second" interface="public"/>
    <variable name="x" units="dimensionless" initial_value="x_init" interface="public"/>
    <variable name="x_init" units="dimensionless" initial_value="2" interface="private"/>
    <variable name="k" units="per_second" initial_value="0.5"/>
    <variable name="g" units="per_second"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML">
      <apply><eq/>
        <apply><diff/><bvar><ci>t</ci></bvar><ci>x</ci></apply>
        <apply><minus/><ci>g</ci><apply><times/><ci>k</ci><ci>x</ci></apply></apply>
      </apply>
    </math>
  </component>
</model>`
const UNITS = `<model xmlns="http://www.cellml.org/cellml/2.0#" name="units">
  <units name="per_second"><unit units="second" exponent="-1"/></units>
</model>`

describe('generateFlattenedModel with values only in the rows', () => {
  let store

  beforeAll(async () => {
    await ensureLibCellmlReady()
  }, 120000)

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useLibraryStore()
    store.addUnitsFile({ componentFile: 'units.cellml', model: UNITS })
    store.addMath(MATH_REF, XML)
    store.assignGlobalConstant('g', '0.1', 'per_second')
  })

  /** A node whose rows are built from the stored math, as a new instance's are. */
  function buildNode(changes = {}) {
    const rows = reconcileRows(analyzeMathXml(store.availableMath.get(MATH_REF)), [{ name: 'g', type: 'global_constant' }], {
      defaults: store.getMathDefaults(MATH_REF),
    }).map((row) => (row.name in changes ? { ...row, value: changes[row.name] } : row))
    return { id: 'n1', type: 'instanceNode', data: { name: 'decay_1', mathRef: MATH_REF, variables: rows, ports: [] } }
  }

  it('initialises the state and constants from the rows, and the result analyses cleanly', async () => {
    const node = buildNode()
    expect(Object.fromEntries(node.data.variables.map((row) => [row.name, row.value]))).toMatchObject({ x_init: '2', k: '0.5' })

    const text = await (await generateFlattenedModel([node], [], store)).text()
    expect(text).toMatch(/<variable name="x" units="dimensionless" initial_value="x_init"/)
    expect(text).toMatch(/<variable name="x_init"[^>]*initial_value="2"/)
    expect(text).toMatch(/<variable name="x_init" units="dimensionless" interface="public"\/>/)
    expect(text).toMatch(/<variable name="k"[^>]*initial_value="0\.5"/)
    expect(text).toMatch(/<variable name="g"[^>]*initial_value="0\.1"/)
  })

  it('names the parameters left without a value', () => {
    expect(() => generateFlattenedModel([buildNode({ k: '' })], [], store)).toThrow(/Missing parameter values: decay_1\.k/)
  })

  describe('a coupling naming a variable the math lacks', () => {
    const port = (variable, multiportType = 'None', label = '') => ({
      portType: 'general_ports',
      label,
      variables: [variable],
      multiportType,
    })
    const edgeOf = (sourcePort, targetPort) => ({
      id: 'e1',
      source: 'n1',
      target: 'n2',
      data: { couplings: [{ sourcePort, targetPort }] },
    })
    const twoNodes = () => {
      const second = buildNode()
      return [buildNode(), { ...second, id: 'n2', data: { ...second.data, name: 'decay_2' } }]
    }

    it('generates from the couplings only, never the manual ones annotated couplings set aside', () => {
      const edge = edgeOf(port('I_K', 'None', 'potassium'), port('x', 'Sum'))
      edge.data = { couplings: [], manualCouplings: edge.data.couplings }
      expect(() => generateFlattenedModel(twoNodes(), [edge], store)).not.toThrow()
    })

    it('names the instance, variable and port for a Sum term', () => {
      const edge = edgeOf(port('I_K', 'None', 'potassium'), port('k', 'Sum'))
      expect(() => generateFlattenedModel(twoNodes(), [edge], store)).toThrow(
        'Cannot connect "decay_1": it has no variable "I_K" (port "potassium").'
      )
    })

    it('names the instance, variable and port for a Sum variable', () => {
      const edge = edgeOf(port('x'), port('v_tot', 'Sum', 'total'))
      expect(() => generateFlattenedModel(twoNodes(), [edge], store)).toThrow(
        'Cannot connect "decay_2": it has no variable "v_tot" (port "total").'
      )
    })

    it('names the instance, variable and port for a plain link and a Multiply', () => {
      expect(() => generateFlattenedModel(twoNodes(), [edgeOf(port('x'), port('y', 'None', 'why'))], store)).toThrow(
        'Cannot connect "decay_2": it has no variable "y" (port "why").'
      )
      const scaled = { ...port('x', 'Multiply'), multiplyFactor: 2 }
      expect(() => generateFlattenedModel(twoNodes(), [edgeOf(scaled, port('z', 'None', 'zed'))], store)).toThrow(
        'Cannot connect "decay_2": it has no variable "z" (port "zed").'
      )
    })

    it('still connects the variables the math has', async () => {
      const edges = [edgeOf(port('k'), port('k'))]
      const text = await (await generateFlattenedModel(twoNodes(), edges, store, [], { check: false })).text()
      expect(text).toMatch(/<connection component_1="decay_1" component_2="decay_2">/)
    })
  })
})

describe('generateFlattenedModel with math too wide for libcellml.js', () => {
  const WIDE_REF = 'file:wide'
  const N = 500
  // N equations in one <math>, one of them a sum of 400 terms: either alone overflowed libcellml.js's stack.
  const terms = Array.from({ length: 400 }, (_, i) => `<apply><times/><cn cellml:units="dimensionless">${i}</cn><ci>x${i}</ci></apply>`)
  const WIDE_XML = `<model xmlns="http://www.cellml.org/cellml/2.0#" xmlns:cellml="http://www.cellml.org/cellml/2.0#" name="wide">
  <component name="wide">
    ${Array.from({ length: N }, (_, i) => `<variable name="x${i}" units="dimensionless" initial_value="1" interface="public"/><variable name="z${i}" units="dimensionless" interface="public"/>`).join('')}
    <variable name="y" units="dimensionless" interface="public"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML">
      <apply><eq/><ci>y</ci><apply><plus/>${terms.join('')}</apply></apply>
      ${Array.from({ length: N }, (_, i) => `<apply><eq/><ci>z${i}</ci><ci>x${i}</ci></apply>`).join('')}
    </math>
  </component>
</model>`

  beforeAll(async () => {
    await ensureLibCellmlReady()
  }, 120000)

  it('checks and analyses the model, its math split into narrower parts', async () => {
    setActivePinia(createPinia())
    const store = useLibraryStore()
    store.addMath(WIDE_REF, WIDE_XML)
    const rows = reconcileRows(analyzeMathXml(store.availableMath.get(WIDE_REF)), [], { defaults: store.getMathDefaults(WIDE_REF) })
    const node = { id: 'n1', type: 'instanceNode', data: { name: 'wide_1', mathRef: WIDE_REF, variables: rows, ports: [] } }

    const text = await (await generateFlattenedModel([node], [], store)).text()
    const doc = new DOMParser().parseFromString(text, 'application/xml')
    const mathMl = 'http://www.w3.org/1998/Math/MathML'
    expect(doc.getElementsByTagNameNS(mathMl, 'math').length).toBeGreaterThan(5)
    const widest = Math.max(...Array.from(doc.getElementsByTagNameNS(mathMl, 'apply'), (apply) => apply.children.length - 1))
    expect(widest).toBeLessThanOrEqual(100)
  })
})

describe('generateFlattenedModel with units made from expressions', () => {
  const FLOW_REF = 'file:flow'
  // dV/dt = Q, in units only the generated units file defines.
  const FLOW_XML = `<model xmlns="http://www.cellml.org/cellml/2.0#" name="flow">
  <component name="flow">
    <variable name="t" units="second" interface="public"/>
    <variable name="V" units="uL" initial_value="1" interface="public"/>
    <variable name="Q" units="uL_per_s" initial_value="2"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML">
      <apply><eq/><apply><diff/><bvar><ci>t</ci></bvar><ci>V</ci></apply><ci>Q</ci></apply>
    </math>
  </component>
</model>`

  beforeAll(async () => {
    await ensureLibCellmlReady()
  }, 120000)

  it('imports the generated units, and the result analyses cleanly', async () => {
    setActivePinia(createPinia())
    const store = useLibraryStore()
    const library = { names: store.availableUnitNames, definitions: store.unitDefinitions, expansions: store.unitExpansions }
    for (const text of ['uL', 'uL/s']) store.addGeneratedUnits(interpretUnitExpression(text, library))
    store.addMath(FLOW_REF, FLOW_XML)

    const rows = reconcileRows(analyzeMathXml(store.availableMath.get(FLOW_REF)), [], { defaults: store.getMathDefaults(FLOW_REF) })
    const node = { id: 'n1', type: 'instanceNode', data: { name: 'flow_1', mathRef: FLOW_REF, variables: rows, ports: [] } }

    const text = await (await generateFlattenedModel([node], [], store)).text()
    expect(text).toMatch(/<units name="uL_per_s">/)
    expect(text).toMatch(/<unit (?=[^>]*units="litre")(?=[^>]*prefix="micro")[^>]*\/>/)
  })

  it('imports a unit only a number uses, and makes a celsius number dimensionless', async () => {
    setActivePinia(createPinia())
    const store = useLibraryStore()
    store.addUnitsFile({
      componentFile: 'units.cellml',
      model: `<model xmlns="http://www.cellml.org/cellml/2.0#" name="units">
  <units name="celsius"><unit units="kelvin"/></units>
  <units name="per_second"><unit units="second" exponent="-1"/></units>
</model>`,
    })
    store.addMath(
      'file:temp',
      `<model xmlns="http://www.cellml.org/cellml/2.0#" name="temp">
  <component name="temp">
    <variable name="t" units="second" interface="public"/>
    <variable name="T" units="dimensionless" interface="public"/>
    <variable name="x" units="dimensionless" initial_value="1" interface="public"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML" xmlns:cellml="http://www.cellml.org/cellml/2.0#">
      <apply><eq/><ci>T</ci><cn cellml:units="celsius">37</cn></apply>
      <apply><eq/><apply><diff/><bvar><ci>t</ci></bvar><ci>x</ci></apply><cn cellml:units="per_second">1</cn></apply>
    </math>
  </component>
</model>`
    )

    const rows = reconcileRows(analyzeMathXml(store.availableMath.get('file:temp')), [], { defaults: store.getMathDefaults('file:temp') })
    const node = { id: 'n1', type: 'instanceNode', data: { name: 'temp_1', mathRef: 'file:temp', variables: rows, ports: [] } }

    const text = await (await generateFlattenedModel([node], [], store)).text()
    expect(text).toMatch(/<units name="per_second">/)
    expect(text).not.toMatch(/celsius/)
    expect(text.match(/<cn [^>]*>37<\/cn>/)[0].match(/units="[^"]*"/g)).toEqual(['units="dimensionless"'])
  })
})

describe('generateFlattenedModel imports the units the build adds', () => {
  // dx/dt = -k * x, with k in per_second; its row, a global constant or an inspection module can use other units.
  const DECAY_XML = `<model xmlns="http://www.cellml.org/cellml/2.0#" name="decay">
  <component name="decay">
    <variable name="t" units="second" interface="public"/>
    <variable name="x" units="dimensionless" initial_value="1" interface="public"/>
    <variable name="k" units="per_second" interface="public"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML">
      <apply><eq/><apply><diff/><bvar><ci>t</ci></bvar><ci>x</ci></apply><apply><minus/><apply><times/><ci>k</ci><ci>x</ci></apply></apply></apply>
    </math>
  </component>
</model>`
  let store

  beforeAll(async () => {
    await ensureLibCellmlReady()
  }, 120000)

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useLibraryStore()
    store.addUnitsFile({
      componentFile: 'units.cellml',
      model: `<model xmlns="http://www.cellml.org/cellml/2.0#" name="units">
  <units name="per_second"><unit units="second" exponent="-1"/></units>
  <units name="per_minute"><unit units="minute" exponent="-1"/></units>
  <units name="minute"><unit units="second" multiplier="60"/></units>
</model>`,
    })
    store.addMath(MATH_REF, DECAY_XML)
  })

  /** A decay instance with k's row changed. */
  function buildNode(kRow, index = 1) {
    const rows = reconcileRows(analyzeMathXml(store.availableMath.get(MATH_REF)), [], { defaults: store.getMathDefaults(MATH_REF) })
    const variables = rows.map((row) => (row.name === 'k' ? { ...row, value: '6', ...kRow } : row))
    return { id: `n${index}`, type: 'instanceNode', data: { name: `decay_${index}`, mathRef: MATH_REF, variables, ports: [] } }
  }

  it("imports a parameter row's units, and the result analyses cleanly", async () => {
    const text = await (await generateFlattenedModel([buildNode({ units: 'per_minute' })], [], store)).text()
    expect(text).toMatch(/<units name="per_minute">/)
    expect(text).toMatch(/<variable name="k" units="per_minute" initial_value="6"/)
  })

  it("imports a global constant's units", async () => {
    store.assignGlobalConstant('k', '6', 'per_minute')
    const node = buildNode({ type: 'global_constant', value: '' })
    const text = await (await generateFlattenedModel([node], [], store)).text()
    expect(text).toMatch(/<variable name="k" units="per_minute" initial_value="6"/)
  })

  it("imports an inspection module's units", async () => {
    const module = { name: 'k_total', units: 'per_minute', variables: [{ nodeId: 'n1', variableName: 'k', units: 'per_second' }] }
    const text = await (await generateFlattenedModel([buildNode({ units: 'per_second' })], [], store, [module])).text()
    expect(text).toMatch(/<variable name="k_total" units="per_minute"/)
  })

  it('names units no units file defines, and what uses them', () => {
    store.assignGlobalConstant('k', '6', 'per_week')
    const module = { name: 'k_total', units: 'per_day', variables: [] }
    const nodes = [buildNode({ units: 'per_fortnight' }), buildNode({ type: 'global_constant', value: '' }, 2)]
    expect(() => generateFlattenedModel(nodes, [], store, [module])).toThrow(
      "Units no units file defines: per_fortnight (used by decay_1.k's parameter row); per_week (used by global constant k); " +
        'per_day (used by inspection module k_total).'
    )
  })

  it('shortens a long list of them', () => {
    const units = ['per_fortnight', 'per_fortnight', 'per_fortnight', 'per_fortnight', 'per_week', 'per_day', 'per_year']
    const nodes = units.map((u, i) => buildNode({ units: u }, i + 1))
    expect(() => generateFlattenedModel(nodes, [], store)).toThrow(
      "Units no units file defines: per_fortnight (used by decay_1.k's parameter row, decay_2.k's parameter row, " +
        "decay_3.k's parameter row and 1 more); per_week (used by decay_5.k's parameter row); " +
        "per_day (used by decay_6.k's parameter row) and 1 more."
    )
  })
})

describe('boundary values in a migrated workspace', () => {
  beforeAll(async () => {
    await ensureLibCellmlReady()
  }, 120000)

  // Checks the boundary conditions the workspace hands to generateFlattenedModel.
  it('sets each boundary condition group once, from the module that supplies it', () => {
    setActivePinia(createPinia())
    const migrated = migrateWorkspace(syntheticCase('legacy', 'edgesWithoutCouplings'))

    // Legacy edges have no couplings yet; the workspace resolves them on load, in this order.
    const { nodes, edges } = migrated.flow
    const nodeById = new Map(nodes.map((node) => [node.id, node]))
    const outCount = new Map()
    const inCount = new Map()
    for (const edge of edges) {
      const sourceIndex = outCount.get(edge.source) ?? 0
      const targetIndex = inCount.get(edge.target) ?? 0
      const couplings = resolvePortCouplings(
        nodeById.get(edge.source).data.ports ?? [],
        nodeById.get(edge.target).data.ports ?? [],
        sourceIndex,
        targetIndex
      )
      edge.data = { ...edge.data, couplings }
      outCount.set(edge.source, sourceIndex + 1)
      inCount.set(edge.target, targetIndex + 1)
    }

    const { supplied, missing, conflicts } = resolveBoundaryValues(nodes, edges)
    const environment = nodes.find((node) => node.data.name === 'Environment')
    expect(conflicts).toEqual([])
    expect(missing.size).toBe(0)
    expect([...supplied.get(environment.id)]).toEqual(expect.arrayContaining(['Na_o', 'Cl_o']))
    const suppliedNa = [...supplied.values()].filter((names) => names.has('Na_o'))
    expect(suppliedNa).toHaveLength(1)
  })
})

// A hub whose q drains through v_sum into leaves, each passing on a flow v = k * u of the hub's u.
const HUB_XML = `<model xmlns="http://www.cellml.org/cellml/2.0#" name="hub">
  <component name="hub">
    <variable name="t" units="second" interface="public"/>
    <variable name="q" units="dimensionless" initial_value="q_init" interface="public"/>
    <variable name="q_init" units="dimensionless" initial_value="1" interface="public"/>
    <variable name="v_sum" units="per_second" interface="public"/>
    <variable name="u" units="dimensionless" interface="public"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML">
      <apply><eq/>
        <apply><diff/><bvar><ci>t</ci></bvar><ci>q</ci></apply>
        <apply><minus/><ci>v_sum</ci></apply>
      </apply>
      <apply><eq/><ci>u</ci><ci>q</ci></apply>
    </math>
  </component>
</model>`
// A tank filled through v_in: dq/dt = v_in - q.
const TANK_XML = `<model xmlns="http://www.cellml.org/cellml/2.0#" name="tank">
  <component name="tank">
    <variable name="t" units="second" interface="public"/>
    <variable name="q" units="dimensionless" initial_value="q_init" interface="public"/>
    <variable name="q_init" units="dimensionless" initial_value="0" interface="public"/>
    <variable name="v_in" units="per_second" interface="public"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML">
      <apply><eq/>
        <apply><diff/><bvar><ci>t</ci></bvar><ci>q</ci></apply>
        <apply><minus/><ci>v_in</ci><apply><times/><cn cellml:units="per_second" xmlns:cellml="http://www.cellml.org/cellml/2.0#">1</cn><ci>q</ci></apply></apply>
      </apply>
    </math>
  </component>
</model>`
const LEAF_XML = `<model xmlns="http://www.cellml.org/cellml/2.0#" name="leaf">
  <component name="leaf">
    <variable name="u" units="dimensionless" interface="public"/>
    <variable name="v" units="per_second" interface="public"/>
    <variable name="k" units="per_second" initial_value="0.5" interface="public"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML">
      <apply><eq/><ci>v</ci><apply><times/><ci>k</ci><ci>u</ci></apply></apply>
    </math>
  </component>
</model>`

describe('generateFlattenedModel multiport couplings', () => {
  let store

  beforeAll(async () => {
    await ensureLibCellmlReady()
  }, 120000)

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useLibraryStore()
    store.addUnitsFile({ componentFile: 'units.cellml', model: UNITS })
    store.addMath('file:hub', HUB_XML)
    store.addMath('file:leaf', LEAF_XML)
  })

  /** A node built from the stored math, its port inputs typed as boundary conditions. */
  function buildNode(id, mathRef, ports, values = {}) {
    const portVariables = new Set(ports.flatMap((port) => port.variables))
    const rows = reconcileRows(analyzeMathXml(store.availableMath.get(mathRef)), [], {
      defaults: store.getMathDefaults(mathRef),
    }).map((row) => ({
      ...row,
      type: row.type === 'constant' && portVariables.has(row.name) ? 'boundary_condition' : row.type,
      ...(row.name in values && { value: values[row.name] }),
    }))
    return { id, type: 'instanceNode', data: { name: id, mathRef, variables: rows, ports } }
  }

  /** An edge between two nodes, coupling their first ports of each label. */
  function connect(source, target, id = `${source.id}_${target.id}`) {
    return { id, source: source.id, target: target.id, data: { couplings: resolvePortCouplings(source.data.ports, target.data.ports) } }
  }

  const leafPorts = () => [
    { portType: 'entrance_ports', label: 'flow', variables: ['v'], multiportType: 'None' },
    { portType: 'entrance_ports', label: 'pressure', variables: ['u'], multiportType: 'None' },
  ]

  const vesselPort = (portType, variables, multiportType, multiplyFactor) => ({
    portType,
    label: 'vessel',
    variables,
    multiportType,
    ...(multiplyFactor !== undefined && { multiplyFactor }),
  })

  const flatten = async (nodes, edges) => (await generateFlattenedModel(nodes, edges, store)).text()

  /** The MathML of a generated component. */
  const componentOf = (text, name) => text.match(new RegExp(`<component name="${name}"[^>]*>[\\s\\S]*?</component>`))?.[0] ?? ''

  /** The MathML of the generated summation component. */
  const summationMath = async (nodes, edges) => componentOf(await flatten(nodes, edges), 'generated_summations')

  afterEach(() => vi.restoreAllMocks())

  it('adds every term of a Sum port on the source side of its edges', async () => {
    const hub = buildNode('hub', 'file:hub', [
      { portType: 'exit_ports', label: 'flow', variables: ['v_sum'], multiportType: 'Sum' },
      { portType: 'exit_ports', label: 'pressure', variables: ['u'], multiportType: 'True' },
    ])
    const leaves = ['leaf_1', 'leaf_2'].map((id) => buildNode(id, 'file:leaf', leafPorts()))

    const math = await summationMath([hub, ...leaves], leaves.map((leaf) => connect(hub, leaf)))
    expect(math).toMatch(/<plus\/>/)
    expect(math).not.toMatch(/<minus\/>/)
    expect(math.match(/<ci>op_v[^<]*<\/ci>/g)).toHaveLength(2)
  })

  it('sums one variable of a per-variable port and shares the other', async () => {
    const hub = buildNode('hub', 'file:hub', [vesselPort('exit_ports', ['v_sum', 'u'], ['sum', 'True'])])
    const leaves = ['leaf_1', 'leaf_2'].map((id) => buildNode(id, 'file:leaf', [vesselPort('entrance_ports', ['v', 'u'], 'None')]))

    const math = await summationMath([hub, ...leaves], leaves.map((leaf) => connect(hub, leaf)))
    expect(math).toMatch(/<plus\/>/)
    expect(math).not.toMatch(/<minus\/>/)
    expect(math.match(/<ci>op_v[^<]*<\/ci>/g)).toHaveLength(2)
  })

  it.each([
    ['per-variable', [vesselPort('exit_ports', ['v_sum', 'u'], ['sum', 'True'])]],
    ['whole-port', [{ portType: 'exit_ports', label: 'flow', variables: ['v_sum'], multiportType: 'Sum' }]],
  ])('sets a blank %s Sum variable nothing is connected to to 0, with a warning', async (_, ports) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const math = await summationMath([buildNode('hub', 'file:hub', ports)], [])
    expect(math).toMatch(/<cn cellml:units="per_second">0<\/cn>/)
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/"hub" variable "v_sum" sums over its connections/))
  })

  it('sets a Sum variable nothing is connected to to 0, ignoring its value', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const hub = buildNode('hub', 'file:hub', [vesselPort('exit_ports', ['v_sum', 'u'], ['sum', 'True'])], { v_sum: '0.25' })
    const text = await flatten([hub], [])
    expect(componentOf(text, 'generated_summations')).toMatch(/<cn cellml:units="per_second">0<\/cn>/)
    expect(text).not.toMatch(/initial_value="0\.25"/)
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/"hub" variable "v_sum" .* ignoring its value 0\.25 and setting it to 0/))
  })

  it('multiplies a variable on either end of the edge by its own factor', async () => {
    const hub = buildNode('hub', 'file:hub', [vesselPort('exit_ports', ['v_sum', 'u'], ['None', 'multiply'], [null, 3])])
    const leaf = buildNode('leaf', 'file:leaf', [vesselPort('entrance_ports', ['v', 'u'], ['multiply', 'None'], [2, null])])

    const math = componentOf(await flatten([hub, leaf], [connect(hub, leaf)]), 'generated_multiplications')
    expect(math).toMatch(/<ci>scaled_v<\/ci>\s*<apply>\s*<times\/>\s*<cn cellml:units="dimensionless">2<\/cn>/)
    expect(math).toMatch(/<ci>scaled_u<\/ci>\s*<apply>\s*<times\/>\s*<cn cellml:units="dimensionless">3<\/cn>/)
  })

  it('adds multiplied variables to a sum', async () => {
    const hub = buildNode('hub', 'file:hub', [vesselPort('exit_ports', ['v_sum', 'u'], ['sum', 'True'])])
    const leaves = ['leaf_1', 'leaf_2'].map((id) =>
      buildNode(id, 'file:leaf', [vesselPort('entrance_ports', ['v', 'u'], ['multiply', 'None'], 2)])
    )

    const math = await summationMath([hub, ...leaves], leaves.map((leaf) => connect(hub, leaf)))
    expect(math.match(/<ci>op_scaled_v[^<]*<\/ci>/g)).toHaveLength(2)
    expect(math).not.toMatch(/<minus\/>/)
  })

  it.each([
    [['sum', 'True'], ['sum', 'None'], /"v_sum" and "v" are both Sum variables/],
    [['multiply', 'True'], ['multiply', 'None'], /"v_sum" and "v" are both Multiply variables/],
  ])('rejects a pair %j to %j', (hubTypes, leafTypes, message) => {
    const hub = buildNode('hub', 'file:hub', [vesselPort('exit_ports', ['v_sum', 'u'], hubTypes)])
    const leaf = buildNode('leaf', 'file:leaf', [vesselPort('entrance_ports', ['v', 'u'], leafTypes)])
    expect(() => generateFlattenedModel([hub, leaf], [connect(hub, leaf)], store)).toThrow(message)
  })

  it('summarises the same sum the export builds', async () => {
    const hub = buildNode('hub', 'file:hub', [vesselPort('exit_ports', ['v_sum', 'u'], ['sum', 'True'])])
    const leaves = [
      buildNode('leaf_1', 'file:leaf', [vesselPort('entrance_ports', ['v', 'u'], ['multiply', 'None'], 2)]),
      buildNode('leaf_2', 'file:leaf', [vesselPort('entrance_ports', ['v', 'u'], 'None')]),
    ]
    const edges = leaves.map((leaf) => connect(hub, leaf))
    const ownPorts = hub.data.ports.map((port) => ({ original: port, current: port }))

    const [entry] = multiportSummary('hub', edges, { ownPorts })
    const math = await summationMath([hub, ...leaves], edges)
    expect(math.match(/<ci>op_[^<]*<\/ci>/g)).toHaveLength(entry.terms.length)
    expect(math.match(/<ci>op_scaled_v[^<]*<\/ci>/g)).toHaveLength(entry.terms.filter((term) => term.factor === 2).length)
  })

  it('rejects a state coupled to an algebraic variable, which libCellML would solve as a DAE dropping one', () => {
    const statePort = (portType, variable) => ({ portType, label: 'state', variables: [variable], multiportType: 'None' })
    const owner = buildNode('owner', 'file:hub', [statePort('exit_ports', 'q')], { v_sum: '0' })
    const reader = buildNode('reader', 'file:hub', [statePort('entrance_ports', 'u')], { v_sum: '0' })
    expect(() => generateFlattenedModel([owner, reader], [connect(owner, reader)], store)).toThrow(
      'owner.q and reader.u are both computed; only one module can set a connected variable.'
    )
    expect(checkScope(resolveScope(null, [owner, reader], [connect(owner, reader)]), store).conflicts).toEqual([
      'owner.q and reader.u are both computed; only one module can set a connected variable.',
    ])
  })

  it('builds an input a saved row still types as a variable, which its math only reads', async () => {
    const pressure = (portType) => ({ portType, label: 'pressure', variables: ['u'], multiportType: 'None' })
    const hub = buildNode('hub', 'file:hub', [pressure('exit_ports')], { v_sum: '0' })
    const leaf = buildNode('leaf', 'file:leaf', [pressure('entrance_ports')])
    leaf.data.variables = leaf.data.variables.map((row) => (row.name === 'u' ? { ...row, type: 'variable' } : row))
    const edges = [connect(hub, leaf)]
    await expect(flatten([hub, leaf], edges)).resolves.toContain('<component name="leaf" id="leaf">')
    expect(checkScope(resolveScope(null, [hub, leaf], edges), store).conflicts).toEqual([])
  })

  /** A leaf whose rate k is a constant coupled through a port. */
  function rateLeaf(id, portType, k) {
    const leaf = buildNode(id, 'file:leaf', [{ portType, label: 'rate', variables: ['k'], multiportType: 'None' }], { u: '1', k })
    leaf.data.variables = leaf.data.variables.map((row) => (row.name === 'k' ? { ...row, type: 'constant' } : row))
    return leaf
  }

  it('rejects constants coupled with different values, which would both initialise the variable', () => {
    const a = rateLeaf('a', 'exit_ports', '0.5')
    const b = rateLeaf('b', 'entrance_ports', '0.25')
    expect(() => generateFlattenedModel([a, b], [connect(a, b)], store)).toThrow('a.k=0.5 and b.k=0.25 are connected but set to different values')
  })

  it('builds constants coupled with the same value, initialising them once', async () => {
    const a = rateLeaf('a', 'exit_ports', '0.5')
    const b = rateLeaf('b', 'entrance_ports', '0.5')
    const text = await (await generateFlattenedModel([a, b], [connect(a, b)], store)).text()
    expect(text.match(/initial_value="0\.5"/g)).toHaveLength(1)
  })

  it('rejects a sum between ports with different numbers of variables', () => {
    const hub = buildNode('hub', 'file:hub', [vesselPort('exit_ports', ['v_sum', 'u'], ['sum', 'True'])])
    const leaf = buildNode('leaf', 'file:leaf', [vesselPort('entrance_ports', ['v'], 'None')], { u: '1' })
    // Couplings no longer pair them, so only a coupling stored before that reaches the export.
    const stored = { id: 'hub_leaf', source: hub.id, target: leaf.id, data: { couplings: [{ sourcePort: hub.data.ports[0], targetPort: leaf.data.ports[0] }] } }
    expect(() => generateFlattenedModel([hub, leaf], [stored], store)).toThrow(/same number of variables/)
  })

  it('sums a variable through two separate ports of the same instance', async () => {
    const hub = buildNode('hub', 'file:hub', [
      { portType: 'exit_ports', label: 'flow', variables: ['v_sum'], multiportType: 'Sum' },
      { portType: 'exit_ports', label: 'drain', variables: ['v_sum'], multiportType: 'Sum' },
    ])
    const leaves = ['leaf_1', 'leaf_2'].map((id) => buildNode(id, 'file:leaf', leafPorts(), { u: '1' }))
    const edges = leaves.map((leaf, i) => ({
      id: `e${i}`,
      source: hub.id,
      target: leaf.id,
      data: { couplings: [{ sourcePort: hub.data.ports[i], targetPort: leaf.data.ports[0] }] },
    }))

    const math = await summationMath([hub, ...leaves], edges)
    expect(math).toMatch(/<plus\/>/)
    expect(math.match(/<ci>op_v[^<]*<\/ci>/g)).toHaveLength(2)
  })
})

describe('scoped models', () => {
  let store

  beforeAll(async () => {
    await ensureLibCellmlReady()
  }, 120000)

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useLibraryStore()
    store.addUnitsFile({ componentFile: 'units.cellml', model: UNITS })
    store.addMath('file:hub', HUB_XML)
    store.addMath('file:leaf', LEAF_XML)
  })

  afterEach(() => vi.restoreAllMocks())

  /** A node built from the stored math, its port inputs typed as boundary conditions. */
  function buildNode(id, mathRef, ports, values = {}) {
    const portVariables = new Set(ports.flatMap((port) => port.variables))
    const rows = reconcileRows(analyzeMathXml(store.availableMath.get(mathRef)), [], {
      defaults: store.getMathDefaults(mathRef),
    }).map((row) => ({
      ...row,
      type: row.type === 'constant' && portVariables.has(row.name) ? 'boundary_condition' : row.type,
      ...(row.name in values && { value: values[row.name] }),
    }))
    return { id, type: 'instanceNode', data: { name: id, mathRef, variables: rows, ports } }
  }

  /** A hub summing the flows of two leaves, each given the hub's pressure. */
  function buildNetwork(leafValues = {}) {
    const hub = buildNode('hub', 'file:hub', [
      { portType: 'exit_ports', label: 'vessel', variables: ['v_sum', 'u'], multiportType: ['sum', 'True'] },
    ])
    const leaves = ['leaf_1', 'leaf_2'].map((id) =>
      buildNode(id, 'file:leaf', [{ portType: 'entrance_ports', label: 'vessel', variables: ['v', 'u'], multiportType: 'None' }], leafValues)
    )
    const edges = leaves.map((leaf) => ({
      id: `hub_${leaf.id}`,
      source: hub.id,
      target: leaf.id,
      data: { couplings: resolvePortCouplings(hub.data.ports, leaf.data.ports) },
    }))
    return { nodes: [hub, ...leaves], edges }
  }

  const componentOf = (text, name) => text.match(new RegExp(`<component name="${name}"[^>]*>[\\s\\S]*?</component>`))?.[0] ?? ''

  it('builds a selection with nothing to integrate as an algebraic system, with no clock', async () => {
    const { nodes, edges } = buildNetwork()
    const scope = resolveScope(['leaf_1'], nodes, edges)
    const report = checkScope(scope, store)

    expect(report.errors).toEqual([])
    expect(report.zeroedBoundaries).toEqual([{ nodeId: 'leaf_1', nodeName: 'leaf_1', variableName: 'u' }])
    expect(report.canBuild).toBe(true)
    const text = await buildScopedModel(scope, store).text()
    expect(text).not.toMatch(/phlynx_environment/)
  })

  it('sets a boundary condition the cut leaves without a value to 0', async () => {
    store.addMath('file:tank', TANK_XML)
    const tank = buildNode('tank', 'file:tank', [{ portType: 'entrance_ports', label: 'inflow', variables: ['v_in'], multiportType: 'None' }])
    const source = buildNode('source', 'file:hub', [{ portType: 'exit_ports', label: 'inflow', variables: ['u'], multiportType: 'None' }])
    const edges = [{ id: 'e', source: 'source', target: 'tank', data: { couplings: resolvePortCouplings(source.data.ports, tank.data.ports) } }]
    const scope = resolveScope(['tank'], [source, tank], edges)

    const report = checkScope(scope, store)
    expect(report.canBuild).toBe(true)
    expect(report.zeroedBoundaries).toEqual([{ nodeId: 'tank', nodeName: 'tank', variableName: 'v_in' }])

    const text = await buildScopedModel(scope, store).text()
    expect(text).toMatch(/<variable name="v_in"[^>]*initial_value="0"/)
    expect(tank.data.variables.find((row) => row.name === 'v_in').value).toBeFalsy()
  })

  /** Two leaves sharing u through a link, the first fed u by the hub when `fed`. */
  function linkedLeaves({ fed }) {
    const leaf = (id, portType) =>
      buildNode(id, 'file:leaf', [
        { portType: 'entrance_ports', label: 'vessel', variables: ['v', 'u'], multiportType: 'None' },
        { portType, label: 'link', variables: ['u'], multiportType: 'None' },
      ])
    const leaves = [leaf('leaf_1', 'exit_ports'), leaf('leaf_2', 'entrance_ports')]
    const link = (source, target) => ({
      id: `${source.id}_${target.id}`,
      source: source.id,
      target: target.id,
      data: { couplings: resolvePortCouplings([source.data.ports[1]], [target.data.ports[1]]) },
    })
    const edges = [link(...leaves)]
    if (!fed) return { nodes: leaves, edges }
    const { nodes, edges: hubEdges } = buildNetwork()
    return { nodes: [nodes[0], ...leaves], edges: [...edges, { ...hubEdges[0], target: 'leaf_1' }] }
  }

  it('builds boundary conditions the cut leaves coupled only to each other', async () => {
    const { nodes, edges } = linkedLeaves({ fed: true })
    const scope = resolveScope(['leaf_1', 'leaf_2'], nodes, edges)

    const report = checkScope(scope, store)
    expect(report.errors).toEqual([])
    expect(report.canBuild).toBe(true)
    await expect(buildScopedModel(scope, store).text()).resolves.toMatch(/initial_value="0"/)
  })

  it('stops boundary conditions coupled only to each other in the whole model', () => {
    const { nodes, edges } = linkedLeaves({ fed: false })
    const report = checkScope(resolveScope(['leaf_1', 'leaf_2'], nodes, edges), store)
    expect(report.errors).toEqual(['Boundary conditions connected only to each other, so nothing computes them: leaf_1.u, leaf_2.u.'])
    expect(report.canBuild).toBe(false)
  })

  it('refuses a single port two edges couple, as CA does (#700)', () => {
    const { nodes, edges } = buildNetwork()
    const single = { ...nodes[0].data.ports[0], multiportType: 'None' }
    const hub = { ...nodes[0], data: { ...nodes[0].data, ports: [single] } }
    const reused = edges.map((edge) => ({ ...edge, data: { couplings: [{ ...edge.data.couplings[0], sourcePort: single }] } }))
    expect(() => generateFlattenedModel([hub, ...nodes.slice(1)], reused, store)).toThrow(
      'module hub has a single port vessel, connected to multiple ports (leaf_1, leaf_2).'
    )
  })

  it('flattens a single instance on its own', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { nodes, edges } = buildNetwork()
    const scope = resolveScope(['hub'], nodes, edges)
    expect(checkScope(scope, store).canBuild).toBe(true)

    const text = await buildScopedModel(scope, store).text()
    expect(text).toMatch(/<component name="hub" id="hub">/)
    expect(text).not.toMatch(/<component name="leaf_/)
  })

  it('sums only the terms inside the scope, and warns about the one left out', async () => {
    const { nodes, edges } = buildNetwork()
    const scope = resolveScope(['hub', 'leaf_1'], nodes, edges)

    const report = checkScope(scope, store)
    expect(report.canBuild).toBe(true)
    expect(report.lostSumTerms).toEqual([{ nodeId: 'hub', nodeName: 'hub', variableName: 'v_sum', lost: 1 }])

    const math = componentOf(await buildScopedModel(scope, store).text(), 'generated_summations')
    expect(math.match(/<ci>op_v[^<]*<\/ci>/g)).toHaveLength(1)
  })

  it('keeps an inspection module’s variables inside the scope', async () => {
    const { nodes, edges } = buildNetwork()
    const total = {
      name: 'total_flow',
      units: 'per_second',
      variables: ['leaf_1', 'leaf_2'].map((nodeId) => ({ nodeId, variableName: 'v', units: 'per_second', sign: 1 })),
    }
    const scope = resolveScope(['hub', 'leaf_1'], nodes, edges, [total])
    expect(scope.trimmedModules).toEqual([{ name: 'total_flow', removed: 1, isLeftOut: false }])

    const math = componentOf(await buildScopedModel(scope, store).text(), 'inspection_modules')
    expect(math.match(/<variable name="op_v[^"]*"/g)).toHaveLength(1)
  })

  it('stops an empty selection, which the build would reject', () => {
    const scope = resolveScope([], [], [])
    expect(checkScope(scope, store).canBuild).toBe(false)
    expect(() => buildScopedModel(scope, store)).toThrow()
  })

  it('flattens the whole model as the scope of every node', async () => {
    const { nodes, edges } = buildNetwork()
    const scope = resolveScope(null, nodes, edges)
    expect(checkScope(scope, store).lostSumTerms).toEqual([])

    const math = componentOf(await buildScopedModel(scope, store).text(), 'generated_summations')
    expect(math.match(/<ci>op_v[^<]*<\/ci>/g)).toHaveLength(2)
  })
})

describe('mapping a scoped run’s results back to instances', () => {
  let store, libcellml

  beforeAll(async () => {
    ;({ instance: libcellml } = await ensureLibCellmlReady())
  }, 120000)

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useLibraryStore()
    store.addUnitsFile({ componentFile: 'units.cellml', model: UNITS })
    store.addMath('file:hub', HUB_XML)
    store.addMath('file:leaf', LEAF_XML)
  })

  /** A hub summing the flows of two leaves, each given the hub's pressure, flattened as a scope. */
  async function buildFlattenedNetwork() {
    const node = (id, mathRef, ports) => ({
      id,
      type: 'instanceNode',
      data: {
        name: id,
        mathRef,
        // Port inputs are boundary conditions, as the editor types them.
        variables: reconcileRows(analyzeMathXml(store.availableMath.get(mathRef)), [], { defaults: store.getMathDefaults(mathRef) }).map((row) =>
          row.type === 'constant' && ports.some((port) => port.variables.includes(row.name)) ? { ...row, type: 'boundary_condition' } : row
        ),
        ports,
      },
    })
    const hub = node('hub', 'file:hub', [{ portType: 'exit_ports', label: 'vessel', variables: ['v_sum', 'u'], multiportType: ['sum', 'True'] }])
    const leaves = ['leaf_1', 'leaf_2'].map((id) => node(id, 'file:leaf', [{ portType: 'entrance_ports', label: 'vessel', variables: ['v', 'u'], multiportType: 'None' }]))
    const edges = leaves.map((leaf) => ({ id: `hub_${leaf.id}`, source: 'hub', target: leaf.id, data: { couplings: resolvePortCouplings(hub.data.ports, leaf.data.ports) } }))
    const scope = resolveScope(null, [hub, ...leaves], edges)
    return { scope, cellml: await buildScopedModel(scope, store).text() }
  }

  /** Results reporting values under the given names, as the engine returns them, over the hub's VoI t. */
  const resultsFor = (names) => ({
    voi: { name: 'phlynx_environment/t', unit: 'second', values: new Float64Array([0, 1]) },
    variables: new Map(names.map((name, i) => [name, { kind: 'algebraic', unit: '', values: new Float64Array([i, i]) }])),
  })

  it('maps each row to whichever member of its equivalent variables the run reported', async () => {
    const { scope, cellml } = await buildFlattenedNetwork()
    const results = resultsFor(['hub/q', 'hub/u', 'leaf_1/v', 'leaf_2/v', 'instance_parameters/leaf_1_k', 'instance_parameters/leaf_2_k'])

    const mapping = buildVariableMapping({ libcellml, cellml, nodes: scope.nodes, results })

    expect(mapping.get(variableKey('hub', 't'))).toBe('phlynx_environment/t')
    expect(mapping.get(variableKey('hub', 'u'))).toBe('hub/u')
    expect(mapping.get(variableKey('leaf_1', 'u'))).toBe('hub/u')
    expect(mapping.get(variableKey('leaf_2', 'u'))).toBe('hub/u')
    expect(mapping.get(variableKey('leaf_1', 'v'))).toBe('leaf_1/v')
    expect(mapping.get(variableKey('leaf_2', 'k'))).toBe('instance_parameters/leaf_2_k')
    expect(readNodeSeries(results, mapping, 'leaf_2', 'u')).toMatchObject({ name: 'hub/u', kind: 'algebraic' })
    expect(readNodeSeries(results, mapping, 'hub', 't')).toMatchObject({ name: 'phlynx_environment/t', kind: 'voi' })
  })

  it('plots a boundary condition as the series of the instance that supplies it', async () => {
    const { scope, cellml } = await buildFlattenedNetwork()
    const results = resultsFor(['hub/q', 'hub/u', 'leaf_1/v', 'leaf_2/v'])
    const mapping = buildVariableMapping({ libcellml, cellml, nodes: scope.nodes, results })
    const leaf = scope.nodes.find((node) => node.id === 'leaf_1')
    expect(leaf.data.variables.find((row) => row.name === 'u').type).toBe('boundary_condition')

    const { selections } = setNodePlotVariables({}, leaf, [{ name: 'u' }])

    expect(selections.map((selection) => [selection.key, selection.type])).toEqual([['leaf_1::u', 'boundary_condition']])
    expect(readNodeSeries(results, mapping, 'leaf_1', 'u')).toMatchObject({ name: 'hub/u' })
  })

  it('follows the run when it reports another member of the same variables', async () => {
    const { scope, cellml } = await buildFlattenedNetwork()
    const results = resultsFor(['hub/q', 'leaf_2/u'])

    const mapping = buildVariableMapping({ libcellml, cellml, nodes: scope.nodes, results })

    expect(mapping.get(variableKey('hub', 'u'))).toBe('leaf_2/u')
    expect(mapping.get(variableKey('leaf_1', 'u'))).toBe('leaf_2/u')
  })

  it('finds each inspection module’s output under the name the flatten gave it', async () => {
    const { scope } = await buildFlattenedNetwork()
    const sumOfLeaves = (name) => ({
      id: name,
      name,
      units: 'per_second',
      variables: ['leaf_1', 'leaf_2'].map((nodeId) => ({ nodeId, variableName: 'v', units: 'per_second', sign: 1 })),
    })
    // The second module's name collides with the first's terms, op_v and op_v_1.
    const modules = [sumOfLeaves('total flow'), sumOfLeaves('op_v')]
    const scoped = resolveScope(null, scope.nodes, scope.internalEdges, modules)
    const text = await buildScopedModel(scoped, store).text()
    const inspection = text.match(/<component name="inspection_modules"[^>]*>[\s\S]*?<\/component>/)[0]
    const declared = [...inspection.matchAll(/<variable name="([^"]+)"/g)].map(([, name]) => `inspection_modules/${name}`)
    const results = resultsFor(declared)

    const outputs = mapInspectionModules(scoped.inspectionModules, scoped.nodes, results)

    expect(outputs).toEqual([
      { id: 'total flow', name: 'total flow', units: 'per_second', reportedName: 'inspection_modules/total_flow' },
      { id: 'op_v', name: 'op_v', units: 'per_second', reportedName: 'inspection_modules/op_v_2' },
    ])
    expect(mapInspectionModules(scoped.inspectionModules, scoped.nodes, resultsFor([]))).toEqual([])
  })

  it('leaves out rows whose values the run didn’t report', async () => {
    const { scope, cellml } = await buildFlattenedNetwork()
    const results = resultsFor(['hub/q'])

    const mapping = buildVariableMapping({ libcellml, cellml, nodes: scope.nodes, results })

    expect(mapping.has(variableKey('leaf_1', 'v'))).toBe(false)
    expect(readNodeSeries(results, mapping, 'leaf_1', 'v')).toBeNull()
    expect(readNodeSeries(results, mapping, 'missing', 'v')).toBeNull()
  })
})

describe('trying out parameter values', () => {
  let store

  beforeAll(async () => {
    await ensureLibCellmlReady()
  }, 120000)

  beforeEach(() => {
    setActivePinia(createPinia())
    store = useLibraryStore()
    store.addUnitsFile({ componentFile: 'units.cellml', model: UNITS })
    store.addMath(MATH_REF, XML)
    store.assignGlobalConstant('g', '0.1', 'per_second')
  })

  /** A decay node with its rows from the math, as a new instance has. */
  function buildNode() {
    const rows = reconcileRows(analyzeMathXml(store.availableMath.get(MATH_REF)), [{ name: 'g', type: 'global_constant' }], {
      defaults: store.getMathDefaults(MATH_REF),
    })
    return { id: 'n1', type: 'instanceNode', data: { name: 'decay_1', mathRef: MATH_REF, variables: rows, ports: [] } }
  }

  it('flattens with overridden constants, initial values and global constants, changing neither', async () => {
    const node = buildNode()
    const scope = resolveScope(null, [node], [])
    const overrides = { rows: new Map([['n1::k', 0.9], ['n1::x_init', 4]]), globals: new Map([['g', 0.3]]) }

    const applied = applyParameterOverrides(scope, store, overrides)
    const text = await buildScopedModel(applied.scope, applied.libraryStore).text()

    expect(text).toMatch(/<variable name="k"[^>]*initial_value="0\.9"/)
    expect(text).toMatch(/<variable name="x_init"[^>]*initial_value="4"/)
    expect(text).toMatch(/<variable name="g"[^>]*initial_value="0\.3"/)
    expect(node.data.variables.find((row) => row.name === 'k').value).toBe('0.5')
    expect(store.getGlobalConstant('g').value).toBe('0.1')
  })

  it('leaves the scope and library as they are without overrides', () => {
    const scope = resolveScope(null, [buildNode()], [])
    const applied = applyParameterOverrides(scope, store)
    expect(applied.scope.nodes[0]).toBe(scope.nodes[0])
    expect(applied.libraryStore).toBe(store)
  })
})

describe('generateFlattenedModel couplings of incompatible units', () => {
  // a = 1, in units the test sets; c = b, both in metre.
  const sourceXml = (units) => `<model xmlns="http://www.cellml.org/cellml/2.0#" name="src">
  <component name="src">
    <variable name="a" units="${units}" interface="public"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML">
      <apply><eq/><ci>a</ci><cn xmlns:cellml="http://www.cellml.org/cellml/2.0#" cellml:units="${units}">1</cn></apply>
    </math>
  </component>
</model>`
  const TARGET_XML = `<model xmlns="http://www.cellml.org/cellml/2.0#" name="dst">
  <component name="dst">
    <variable name="b" units="metre" interface="public"/>
    <variable name="c" units="metre" interface="public"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML">
      <apply><eq/><ci>c</ci><ci>b</ci></apply>
    </math>
  </component>
</model>`
  const MM_UNITS = `<model xmlns="http://www.cellml.org/cellml/2.0#" name="units">
  <units name="mm"><unit prefix="milli" units="metre"/></units>
</model>`

  beforeAll(async () => {
    await ensureLibCellmlReady()
  }, 120000)

  /** Couples a source's a, in `units`, to a target's b, in metre. */
  function build(units) {
    setActivePinia(createPinia())
    const store = useLibraryStore()
    store.addUnitsFile({ componentFile: 'units.cellml', model: MM_UNITS })
    store.addMath('file:src', sourceXml(units))
    store.addMath('file:dst', TARGET_XML)
    const node = (id, mathRef, port) => {
      const rows = reconcileRows(analyzeMathXml(store.availableMath.get(mathRef)), [], { defaults: store.getMathDefaults(mathRef) })
      const typed = rows.map((row) => (row.name === port.variables[0] && row.type === 'constant' ? { ...row, type: 'boundary_condition' } : row))
      return { id, type: 'instanceNode', data: { name: id, mathRef, variables: typed, ports: [port] } }
    }
    const source = node('A', 'file:src', { portType: 'exit_ports', label: 'p', variables: ['a'], multiportType: 'None' })
    const target = node('B', 'file:dst', { portType: 'entrance_ports', label: 'p', variables: ['b'], multiportType: 'None' })
    const edge = { id: 'e', source: 'A', target: 'B', data: { couplings: resolvePortCouplings(source.data.ports, target.data.ports) } }
    return () => generateFlattenedModel([source, target], [edge], store)
  }

  it('names the instances, variables and units, before libcellml validates', () => {
    expect(build('second')).toThrow('Cannot connect "A" to "B": "a" (second) and "b" (metre) have incompatible units.')
  })

  it('exports units that differ only in scale', async () => {
    const text = await (await build('mm')()).text()
    expect(text).toMatch(/<variable name="a" units="mm"/)
  })
})
