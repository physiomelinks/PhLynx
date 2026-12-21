import { computed, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import ToastEventBus from 'primevue/toasteventbus'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { useWorkspaceClipboard } from '../../../src/composables/useWorkspaceClipboard.js'
import { useLibraryStore } from '../../../src/stores/libraryStore.js'
import { ensureLibCellmlReady } from '../helpers/libcellml-bootstrap.js'

const nodes = ref([])
const edges = ref([])

// Flow coordinates are the screen ones shifted, so a test can tell the conversion was applied.
const screenToFlowCoordinate = vi.fn(({ x, y }) => ({ x: x - 10, y: y - 20 }))

const flow = vi.hoisted(() => ({}))
vi.mock('@vue-flow/core', async (importOriginal) => ({
  ...(await importOriginal()),
  useVueFlow: () => flow,
}))
Object.assign(flow, {
  nodes,
  edges,
  getSelectedNodes: computed(() => nodes.value.filter((node) => node.selected)),
  getSelectedEdges: computed(() => edges.value.filter((edge) => edge.selected)),
  addNodes: (added) => nodes.value.push(...added),
  addEdges: (added) => edges.value.push(...added),
  screenToFlowCoordinate,
})

const MATH_REF = 'file:decay'
const MODULE_REF = 'mod:decay'
const DECAY_XML = `<model xmlns="http://www.cellml.org/cellml/2.0#" name="decay">
  <component name="decay">
    <variable name="t" units="second" interface="public_and_private"/>
    <variable name="x" units="metre" initial_value="1" id="vdecayx01"/>
    <variable name="k" units="per_second" initial_value="0.5"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML">
      <apply><eq/>
        <apply><diff/><bvar><ci>t</ci></bvar><ci>x</ci></apply>
        <apply><times/><apply><minus/><ci>k</ci></apply><ci>x</ci></apply>
      </apply>
    </math>
  </component>
</model>`

const DECAY_SIDECAR = `@prefix bqbiol: <http://biomodels.net/biology-qualifiers/> .
@prefix semsim: <http://bime.uw.edu/semsim/> .
@prefix opb: <https://identifiers.org/opb/OPB_> .
@prefix sbo: <https://identifiers.org/sbo/SBO:> .
@prefix m: <./file#> .
@prefix local: <./decay.ttl#> .
m:decay bqbiol:is sbo:0000290 .
local:entity_self bqbiol:is sbo:0000290 .
m:vdecayx01 bqbiol:isVersionOf opb:00154 ; bqbiol:isPropertyOf local:entity_self .
`
const X_SUBJECT = 'https://phlynx.invalid/modules/file#vdecayx01'

const createNode = (id, name, x, y, extra = {}) => ({
  id,
  type: 'moduleNode',
  position: { x, y },
  dimensions: { width: 100, height: 60 },
  selected: false,
  data: { name, moduleRef: MODULE_REF, mathRef: MATH_REF, variables: [], ports: [] },
  ...extra,
})

const createEdge = (id, source, target, extra = {}) => ({
  id,
  source,
  target,
  selected: false,
  data: { couplings: [] },
  ...extra,
})

const findNode = (id) => nodes.value.find((node) => node.id === id)

describe('useWorkspaceClipboard', () => {
  let systemClipboard, mousePosition, clipboard, library, emit

  /** Creates a clipboard on the active pinia, as one window of the app would. */
  const createClipboard = () => {
    const allNodeNames = computed(() => nodes.value.map((node) => node.data.name))
    return useWorkspaceClipboard({ mousePosition, allNodeNames })
  }

  const registerDecay = (store) => {
    store.addMath(MATH_REF, DECAY_XML)
    store.addModule({ moduleRef: MODULE_REF, mathRef: MATH_REF, name: 'decay', ports: [], variables: [] })
  }

  /** Marks nodes and edges as the selection. */
  const select = (nodeIds, edgeIds = []) => {
    nodes.value.forEach((node) => (node.selected = nodeIds.includes(node.id)))
    edges.value.forEach((edge) => (edge.selected = edgeIds.includes(edge.id)))
  }

  /** The nodes that were not on the workspace before the paste. */
  const pastedNodes = (beforeIds) => nodes.value.filter((node) => !beforeIds.includes(node.id))

  beforeAll(async () => {
    await ensureLibCellmlReady()
  })

  beforeEach(() => {
    setActivePinia(createPinia())
    library = useLibraryStore()
    registerDecay(library)

    systemClipboard = { text: '' }
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: vi.fn(async (text) => {
          systemClipboard.text = text
        }),
        readText: vi.fn(async () => systemClipboard.text),
      },
    })
    emit = vi.spyOn(ToastEventBus, 'emit')
    screenToFlowCoordinate.mockClear()

    mousePosition = ref({ x: 0, y: 0 })
    nodes.value = [
      createNode('dndnode_0', 'A', 0, 0),
      createNode('dndnode_1', 'B', 200, 100),
      createNode('dndnode_2', 'C', 500, 500),
    ]
    edges.value = [createEdge('edge_0', 'dndnode_0', 'dndnode_1'), createEdge('edge_1', 'dndnode_1', 'dndnode_2')]
    clipboard = createClipboard()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    emit.mockRestore()
  })

  describe('copySelection', () => {
    it('writes the selected nodes and edges, with the modules and maths they use, as JSON', async () => {
      select(['dndnode_0', 'dndnode_1'], ['edge_0'])

      await clipboard.copySelection()

      const payload = JSON.parse(systemClipboard.text)
      expect(payload.nodes.map((node) => node.id)).toEqual(['dndnode_0', 'dndnode_1'])
      expect(payload.edges.map((edge) => edge.id)).toEqual(['edge_0'])
      const snapshot = payload.storeSnapshot[`${MODULE_REF}::${MATH_REF}`]
      expect(Object.keys(payload.storeSnapshot)).toEqual([`${MODULE_REF}::${MATH_REF}`])
      expect(snapshot.mathRef).toBe(MATH_REF)
      expect(snapshot.moduleRef).toBe(MODULE_REF)
      expect(snapshot.math).toBe(library.availableMath.get(MATH_REF))
      expect(snapshot.module.moduleRef).toBe(MODULE_REF)
    })

    it('snapshots each module and math once, however many nodes use it', async () => {
      library.addMath('file:other', DECAY_XML)
      library.addModule({ moduleRef: 'mod:other', mathRef: 'file:other', name: 'other', ports: [], variables: [] })
      const data = { name: 'D', moduleRef: 'mod:other', mathRef: 'file:other' }
      nodes.value.push(createNode('dndnode_3', 'D', 0, 0, { data }))
      // Two nodes share the first module, and the one after them uses another.
      select(['dndnode_0', 'dndnode_1', 'dndnode_3'])

      await clipboard.copySelection()

      expect(Object.keys(JSON.parse(systemClipboard.text).storeSnapshot)).toEqual([
        `${MODULE_REF}::${MATH_REF}`,
        'mod:other::file:other',
      ])
    })

    it('leaves out of the snapshot nodes whose module or math is not in the library', async () => {
      const data = { name: 'D', moduleRef: 'mod:gone', mathRef: 'file:gone' }
      nodes.value.push(createNode('dndnode_3', 'D', 0, 0, { data }))
      select(['dndnode_3'])

      await clipboard.copySelection()

      const payload = JSON.parse(systemClipboard.text)
      expect(payload.nodes.map((node) => node.id)).toEqual(['dndnode_3'])
      expect(payload.storeSnapshot).toEqual({})
    })

    it('does nothing when nothing is selected', async () => {
      select([])

      await clipboard.copySelection()

      expect(navigator.clipboard.writeText).not.toHaveBeenCalled()
      await clipboard.pasteSelection()
      expect(nodes.value).toHaveLength(3)
    })

    it('still pastes within the window when the system clipboard cannot be written', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      navigator.clipboard.writeText.mockRejectedValue(new Error('denied'))
      select(['dndnode_0'])

      await clipboard.copySelection()
      await clipboard.pasteSelection()

      expect(warn).toHaveBeenCalled()
      expect(nodes.value).toHaveLength(4)
      warn.mockRestore()
    })
  })

  describe('pasteSelection', () => {
    it('restores the module and math into a fresh library, as a new window would, and adds the nodes', async () => {
      select(['dndnode_0'])
      await clipboard.copySelection()

      setActivePinia(createPinia())
      const freshLibrary = useLibraryStore()
      expect(freshLibrary.availableModules.has(MODULE_REF)).toBe(false)
      expect(freshLibrary.availableMath.has(MATH_REF)).toBe(false)
      nodes.value = []
      edges.value = []
      const otherWindow = createClipboard()

      await otherWindow.pasteSelection()

      expect(freshLibrary.availableModules.get(MODULE_REF).mathRef).toBe(MATH_REF)
      expect(freshLibrary.availableMath.get(MATH_REF)).toBe(library.availableMath.get(MATH_REF))
      expect(nodes.value).toHaveLength(1)
      expect(nodes.value[0].data.moduleRef).toBe(MODULE_REF)
      expect(nodes.value[0].data.mathRef).toBe(MATH_REF)
    })

    it('makes a pasted instance a second user of a config another instance owns, not its owner', async () => {
      library.replaceModule({ ...library.availableModules.get(MODULE_REF), source: { kind: 'instance', nodeId: 'dndnode_0' } })
      select(['dndnode_0'])
      await clipboard.copySelection()
      await clipboard.pasteSelection()

      expect(nodes.value[3]).toMatchObject({ id: 'dndnode_3', data: { moduleRef: MODULE_REF } })
      expect(library.availableModules.get(MODULE_REF).source).toEqual({ kind: 'instance', nodeId: 'dndnode_0' })
    })

    it('drops the owner of a config pasted into a library without it, as that instance is not there', async () => {
      library.replaceModule({ ...library.availableModules.get(MODULE_REF), source: { kind: 'instance', nodeId: 'dndnode_0' } })
      select(['dndnode_0'])
      await clipboard.copySelection()

      setActivePinia(createPinia())
      const freshLibrary = useLibraryStore()
      nodes.value = []
      edges.value = []
      await createClipboard().pasteSelection()

      expect(freshLibrary.availableModules.get(MODULE_REF)).not.toHaveProperty('source')
    })

    it('restores the math layout into a fresh library, and drops a layout that is not valid', async () => {
      const layout = {
        format: 'cellml-text-layout',
        version: 1,
        components: [{ name: 'decay', leading: ['// decay'], statements: [], footer: [] }],
      }
      library.setMathLayout(MATH_REF, layout)
      select(['dndnode_0'])
      await clipboard.copySelection()
      const copied = systemClipboard.text

      for (const [text, expected] of [
        [copied, layout],
        [copied.replace('cellml-text-layout', 'bogus'), null],
      ]) {
        setActivePinia(createPinia())
        const freshLibrary = useLibraryStore()
        nodes.value = []
        edges.value = []
        systemClipboard.text = text

        await createClipboard().pasteSelection()

        expect(freshLibrary.getMathLayout(MATH_REF)).toEqual(expected)
      }
    })

    it('restores the math source into a fresh library, and drops a source that is not valid', async () => {
      const source = { format: 'celldl', document: '<svg/>', documentUri: 'https://example.org/decay.celldl', elements: {} }
      library.setMathSource(MATH_REF, source)
      select(['dndnode_0'])
      await clipboard.copySelection()
      const copied = systemClipboard.text

      for (const [text, expected] of [
        [copied, source],
        [copied.replace('"documentUri":', '"otherUri":'), null],
      ]) {
        setActivePinia(createPinia())
        const freshLibrary = useLibraryStore()
        nodes.value = []
        edges.value = []
        systemClipboard.text = text

        await createClipboard().pasteSelection()

        expect(freshLibrary.getMathSource(MATH_REF)).toEqual(expected)
      }
    })

    it('keeps the reservoir state and skin of pasted nodes, not their place', async () => {
      const overlay = { heldConstant: true }
      const bioView = { role: 'membraneProtein', skin: 'pump', site: 'bt-1/cell.apical', order: 0 }
      findNode('dndnode_0').data = { ...findNode('dndnode_0').data, annotationOverlay: overlay, bioView }
      select(['dndnode_0'])
      await clipboard.copySelection()

      await clipboard.pasteSelection()

      const pasted = nodes.value.at(-1)
      expect(pasted.data.annotationOverlay).toEqual({ heldConstant: true })
      expect(pasted.data.bioView).toEqual({ skin: 'pump' })
      expect(findNode('dndnode_0').data.bioView).toEqual(bioView)
    })

    it('restores the module side-car into a fresh library', async () => {
      library.setModuleAnnotations(MATH_REF, '# side-car')
      select(['dndnode_0'])
      await clipboard.copySelection()

      setActivePinia(createPinia())
      const freshLibrary = useLibraryStore()
      nodes.value = []
      edges.value = []
      await createClipboard().pasteSelection()
      expect(freshLibrary.getModuleAnnotations(MATH_REF)).toBe('# side-car')
    })

    it('gives pasted nodes new unique ids and names, and selects only them', async () => {
      select(['dndnode_0', 'dndnode_1'])
      await clipboard.copySelection()

      await clipboard.pasteSelection()
      await clipboard.pasteSelection()

      expect(nodes.value.map((node) => [node.id, node.data.name])).toEqual([
        ['dndnode_0', 'A'],
        ['dndnode_1', 'B'],
        ['dndnode_2', 'C'],
        ['dndnode_3', 'A_1'],
        ['dndnode_4', 'B_1'],
        ['dndnode_5', 'A_2'],
        ['dndnode_6', 'B_2'],
      ])
      expect(nodes.value.filter((node) => node.selected).map((node) => node.id)).toEqual(['dndnode_5', 'dndnode_6'])
      expect(nodes.value.slice(3).map((node) => node.type)).toEqual(Array(4).fill('moduleNode'))
    })

    it('moves values out of older math into the rows of the pasted nodes', async () => {
      const row = { name: 'k', type: 'constant', units: 'per_second', value: '' }
      const old = createNode('x0', 'Old', 0, 0, { data: { ...createNode('', '', 0, 0).data, variables: [row] } })
      const module = library.availableModules.get(MODULE_REF)
      const entry = { mathRef: MATH_REF, math: DECAY_XML, moduleRef: MODULE_REF, module }
      systemClipboard.text = JSON.stringify({ nodes: [old], edges: [], storeSnapshot: { key: entry } })

      await clipboard.pasteSelection()

      const pasted = nodes.value.at(-1)
      expect(pasted.data.variables.find((variable) => variable.name === 'k').value).toBe('0.5')
    })

    it('keeps names unique within one paste, not only against the workspace', async () => {
      // Pasting 'A' takes 'A_1', which the second pasted node (named 'A_1' in the other window) must avoid.
      const pasted = [createNode('x0', 'A', 0, 0), createNode('x1', 'A_1', 0, 0)]
      systemClipboard.text = JSON.stringify({ nodes: pasted, edges: [] })

      await clipboard.pasteSelection()

      const names = nodes.value.slice(3).map((node) => node.data.name)
      expect(names).toHaveLength(2)
      expect(new Set([...names, 'A', 'B', 'C']).size).toBe(5)
    })

    it('gives each pasted edge its own data, keeping its appearance', async () => {
      edges.value[0].data = { couplings: [], appearance: { path: 'step' } }
      select(['dndnode_0', 'dndnode_1'], ['edge_0'])
      await clipboard.copySelection()
      navigator.clipboard.readText.mockRejectedValue(new Error('denied'))

      await clipboard.pasteSelection()
      await clipboard.pasteSelection()

      const [first, second] = edges.value.slice(2)
      expect(first.data.appearance).toEqual({ path: 'step' })
      expect(second.data.appearance).toEqual({ path: 'step' })
      expect(first.data).not.toBe(second.data)
      expect(first.data.appearance).not.toBe(second.data.appearance)
    })

    it('recreates edges between pasted nodes and drops edges to nodes that were not copied', async () => {
      select(['dndnode_0', 'dndnode_1'], ['edge_0', 'edge_1'])
      await clipboard.copySelection()

      await clipboard.pasteSelection()

      expect(edges.value).toHaveLength(3)
      const pasted = edges.value[2]
      expect(pasted).toMatchObject({
        id: 'edge_2',
        source: 'dndnode_3',
        target: 'dndnode_4',
        selected: true,
        data: { couplings: [] },
      })
      expect(edges.value.filter((edge) => edge.selected).map((edge) => edge.id)).toEqual(['edge_2'])
    })

    it('moves pasted edge routes with their nodes', async () => {
      edges.value[0].data = { couplings: [], waypoints: [{ x: 120, y: 30 }] }
      select(['dndnode_0', 'dndnode_1'], ['edge_0'])
      await clipboard.copySelection()

      await clipboard.pasteSelection()

      expect(edges.value.at(-1).data.waypoints).toEqual([{ x: 170, y: 80 }])
      expect(edges.value[0].data.waypoints).toEqual([{ x: 120, y: 30 }])
    })

    it('gives every pasted edge its own id', async () => {
      select(['dndnode_0', 'dndnode_1', 'dndnode_2'], ['edge_0', 'edge_1'])
      await clipboard.copySelection()

      await clipboard.pasteSelection()

      expect(edges.value.slice(2).map((edge) => [edge.id, edge.source, edge.target])).toEqual([
        ['edge_2', 'dndnode_3', 'dndnode_4'],
        ['edge_3', 'dndnode_4', 'dndnode_5'],
      ])
    })

    it('offsets pasted nodes by 50 in both directions by default', async () => {
      select(['dndnode_1'])
      await clipboard.copySelection()

      await clipboard.pasteSelection()

      expect(findNode('dndnode_3').position).toEqual({ x: 250, y: 150 })
      expect(screenToFlowCoordinate).not.toHaveBeenCalled()
    })

    it('centres the pasted nodes on the mouse when pasting at the mouse', async () => {
      // Node centres are (50, 30) and (250, 130), so the clipboard centre is (150, 80).
      select(['dndnode_0', 'dndnode_1'])
      await clipboard.copySelection()
      mousePosition.value = { x: 400, y: 300 }

      await clipboard.pasteSelection(true)

      expect(screenToFlowCoordinate).toHaveBeenCalledWith({ x: 400, y: 300 })
      // The mouse is at (390, 280) in the flow, so every node shifts by (240, 200).
      expect(findNode('dndnode_3').position).toEqual({ x: 240, y: 200 })
      expect(findNode('dndnode_4').position).toEqual({ x: 440, y: 300 })
    })

    it('falls back to the in-memory clipboard, without a notification, when the system clipboard is not ours', async () => {
      select(['dndnode_0'])
      await clipboard.copySelection()

      for (const text of ['not json at all', '{"nodes": 1}', '[]', '']) {
        systemClipboard.text = text
        await clipboard.pasteSelection()
      }

      expect(nodes.value).toHaveLength(7)
      expect(nodes.value.slice(3).every((node) => node.data.name.startsWith('A_'))).toBe(true)
      expect(emit).not.toHaveBeenCalled()
    })

    it('prefers the system clipboard over the in-memory one when it holds a copy', async () => {
      select(['dndnode_0'])
      await clipboard.copySelection()
      systemClipboard.text = JSON.stringify({ nodes: [createNode('x', 'Other', 0, 0)], edges: [] })

      await clipboard.pasteSelection()

      expect(nodes.value.at(-1).data.name).toBe('Other')
    })

    it('does nothing when there is nothing to paste, leaving the selection as it was', async () => {
      select(['dndnode_1'], ['edge_0'])

      await clipboard.pasteSelection()

      expect(nodes.value).toHaveLength(3)
      expect(edges.value).toHaveLength(2)
      expect(nodes.value.filter((node) => node.selected).map((node) => node.id)).toEqual(['dndnode_1'])
      expect(edges.value.filter((edge) => edge.selected).map((edge) => edge.id)).toEqual(['edge_0'])
    })
  })

  describe('pasting into a workspace that differs', () => {
    const EDITED_XML = DECAY_XML.replace(
      '<variable name="k" units="per_second" initial_value="0.5"/>',
      '<variable name="k" units="per_second" initial_value="0.5"/>\n    <variable name="j" units="per_second" initial_value="0.1"/>'
    ).replace('<apply><minus/><ci>k</ci></apply>', '<apply><minus/><apply><plus/><ci>k</ci><ci>j</ci></apply></apply>')
    const GLOBAL_ROW = { name: 'F', type: 'global_constant', units: 'C_per_mol', value: '' }

    /** Copies node A from a workspace whose decay math was edited and whose F differs, then opens another window. */
    async function copyEditedThenOpenOriginal(choose) {
      library.addMath(MATH_REF, EDITED_XML)
      library.setModuleAnnotations(MATH_REF, DECAY_SIDECAR)
      library.assignGlobalConstant('F', '96485', 'C_per_mol', null, true)
      findNode('dndnode_0').data.variables = [GLOBAL_ROW]
      select(['dndnode_0'])
      await clipboard.copySelection()

      setActivePinia(createPinia())
      const here = useLibraryStore()
      registerDecay(here)
      here.assignGlobalConstant('F', '96000', 'C_per_mol', null, true)
      nodes.value = [createNode('dndnode_0', 'Here', 0, 0)]
      edges.value = []
      const allNodeNames = computed(() => nodes.value.map((node) => node.data.name))
      return { here, other: useWorkspaceClipboard({ mousePosition, allNodeNames, choose }) }
    }

    it('copies the global constants the nodes read, and adds those the workspace lacks', async () => {
      library.assignGlobalConstant('RT', '2577.34', 'J_per_mol', 'R T', true)
      findNode('dndnode_0').data.variables = [{ ...GLOBAL_ROW, name: 'RT' }]
      select(['dndnode_0'])
      await clipboard.copySelection()
      expect(JSON.parse(systemClipboard.text).globals).toEqual({
        RT: { value: '2577.34', units: 'J_per_mol', data_reference: 'R T' },
      })

      setActivePinia(createPinia())
      const fresh = useLibraryStore()
      nodes.value = []
      edges.value = []
      await createClipboard().pasteSelection()

      expect(fresh.getGlobalConstant('RT')).toEqual({ value: '2577.34', units: 'J_per_mol', data_reference: 'R T' })
    })

    it('copies the library units the math uses, and those they build on, adding those the workspace lacks', async () => {
      const unitsXml = (rate) => `<model xmlns="http://www.cellml.org/cellml/2.0#" name="my_units">
  <units name="per_ms"><unit units="second" prefix="milli" exponent="-1"/></units>
  <units name="${rate}"><unit units="per_ms"/><unit units="metre"/></units>
</model>`
      library.addUnitsFile({ componentFile: 'my_units.cellml', model: unitsXml('metre_per_ms') })
      library.addMath(MATH_REF, DECAY_XML.replace('units="metre"', 'units="metre_per_ms"'))
      select(['dndnode_0'])
      await clipboard.copySelection()
      expect(Object.keys(JSON.parse(systemClipboard.text).units).sort()).toEqual(['metre_per_ms', 'per_ms'])

      setActivePinia(createPinia())
      const fresh = useLibraryStore()
      nodes.value = []
      edges.value = []
      await createClipboard().pasteSelection()

      expect(fresh.availableUnitNames.has('metre_per_ms')).toBe(true)
      expect(fresh.availableUnitNames.has('per_ms')).toBe(true)
    })

    it('pastes without asking when the workspace holds the same math, configs and constants', async () => {
      const choose = vi.fn()
      const allNodeNames = computed(() => nodes.value.map((node) => node.data.name))
      const own = useWorkspaceClipboard({ mousePosition, allNodeNames, choose })
      select(['dndnode_0'])
      await own.copySelection()
      await own.pasteSelection()

      expect(choose).not.toHaveBeenCalled()
      expect(nodes.value).toHaveLength(4)
    })

    it('lists what differs, and Replace here gives every instance here the pasted math, side-car and constants', async () => {
      const choose = vi.fn(async () => 'accept')
      const { here, other } = await copyEditedThenOpenOriginal(choose)

      await other.pasteSelection()

      const { issues } = choose.mock.calls[0][0]
      expect(issues.map((issue) => issue.key)).toEqual(['math:file:decay', 'global:F'])
      expect(here.availableMath.get(MATH_REF)).toContain('name="j"')
      expect(here.getModuleAnnotations(MATH_REF)).toBe(DECAY_SIDECAR)
      expect(here.getGlobalConstant('F').value).toBe('96485')
      expect(findNode('dndnode_0').data.variables.map((row) => row.name)).toContain('j')
      expect(nodes.value[1].data.mathRef).toBe(MATH_REF)
    })

    it('Keep both moves the pasted math and its config to new names, leaving this workspace as it was', async () => {
      const choose = vi.fn(async () => 'extra')
      const { here, other } = await copyEditedThenOpenOriginal(choose)
      const original = here.availableMath.get(MATH_REF)

      await other.pasteSelection()

      const pasted = nodes.value[1]
      expect(pasted.data.mathRef).toBe('file:decay_2')
      expect(pasted.data.moduleRef).toBe('mod:decay_2')
      expect(here.availableMath.get(MATH_REF)).toBe(original)
      expect(here.availableMath.get('file:decay_2')).toContain('<component name="decay_2">')
      expect(here.availableModules.get('mod:decay_2').mathRef).toBe('file:decay_2')
      expect(here.getModuleAnnotations('file:decay_2')).toContain('decay_2')
      expect(here.getGlobalConstant('F').value).toBe('96000')
    })

    it('pastes nothing when the question is cancelled', async () => {
      const { here, other } = await copyEditedThenOpenOriginal(vi.fn(async () => 'reject'))
      const original = here.availableMath.get(MATH_REF)

      expect(await other.pasteSelection()).toEqual([])
      expect(nodes.value).toHaveLength(1)
      expect(here.availableMath.get(MATH_REF)).toBe(original)
    })
  })

  describe('selectAllNodes', () => {
    it('selects every node', () => {
      select(['dndnode_1'])

      clipboard.selectAllNodes()

      expect(nodes.value.map((node) => node.selected)).toEqual([true, true, true])
    })
  })

  describe('side-car ports', () => {
    it('gives pasted nodes the side-car ports of their math here, keeping label ports', async () => {
      const labelPort = { portType: 'general_ports', label: 'p', variables: ['x'], multiportType: 'None' }
      findNode('dndnode_0').data = { ...findNode('dndnode_0').data, variables: [{ name: 'x' }], ports: [labelPort] }
      library.setModuleAnnotations(MATH_REF, DECAY_SIDECAR)
      select(['dndnode_0'])
      await clipboard.copySelection()
      const beforeIds = nodes.value.map((node) => node.id)

      await clipboard.pasteSelection()

      const [pasted] = pastedNodes(beforeIds)
      expect(pasted.data.ports[0]).toEqual(labelPort)
      expect(pasted.data.ports.map((port) => port.annotation?.subject)).toEqual([undefined, X_SUBJECT])
      expect(findNode('dndnode_0').data.ports).toEqual([labelPort])
    })

    it('brings back the manual couplings of a pasted edge, as its copied ends are not placed', async () => {
      const labelPort = { portType: 'general_ports', label: 'p', variables: ['x'], multiportType: 'None' }
      const coupling = { sourcePort: labelPort, targetPort: labelPort }
      for (const id of ['dndnode_0', 'dndnode_1']) {
        findNode(id).data = { ...findNode(id).data, variables: [{ name: 'x' }], ports: [labelPort] }
      }
      edges.value[0].data = { couplings: [], manualCouplings: [coupling] }
      select(['dndnode_0', 'dndnode_1'], ['edge_0'])
      await clipboard.copySelection()

      await clipboard.pasteSelection()

      const pasted = edges.value.at(-1)
      expect(pasted.data.couplings).toEqual([coupling])
      expect(pasted.data).not.toHaveProperty('manualCouplings')
      expect(edges.value[0].data.manualCouplings).toEqual([coupling])
    })
  })
})
