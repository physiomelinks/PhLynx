import { ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const notify = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }))
const save = vi.hoisted(() => ({ legacyDownload: vi.fn(), saveFileHandle: vi.fn(), writeFileHandle: vi.fn() }))
const trackEvent = vi.hoisted(() => vi.fn())
const clearWorkspace = vi.hoisted(() => vi.fn())

vi.mock('../../../src/utils/notify', () => ({ notify }))
vi.mock('../../../src/utils/save', async (importOriginal) => ({ ...(await importOriginal()), ...save }))
vi.mock('../../../src/composables/useGA4', () => ({ useGA4: () => ({ trackEvent }) }))
vi.mock('../../../src/composables/useClearWorkspace', () => ({ useClearWorkspace: () => ({ clearWorkspace }) }))
vi.mock('@vue-flow/core', async (importOriginal) => ({ ...(await importOriginal()), useVueFlow: () => ({}) }))

import { useWorkspaceSaveLoad } from '../../../src/composables/useWorkspaceSaveLoad'
import { loadWorkspaceFile } from '../../../src/services/workspaceFile'
import { useDefaultParametersStore } from '../../../src/stores/defaultParametersStore'
import { getBuiltInPieceTemplate } from '../../../src/services/bioView/pieces/builtInTemplates'
import { writtenPieces } from '../../../src/services/bioView/pieces/model'
import { useBioPiecesStore } from '../../../src/stores/bioPiecesStore'
import { useInspectionModuleStore } from '../../../src/stores/inspectionModuleStore'
import { useLibraryStore } from '../../../src/stores/libraryStore'
import { useOmexStore } from '../../../src/stores/omexStore'
import { useSessionMetadataStore } from '../../../src/stores/sessionMetadataStore'
import { useSimulationSettingsStore } from '../../../src/stores/simulationSettingsStore'
import { useWorkspaceAppearanceStore } from '../../../src/stores/workspaceAppearanceStore'
import { PHLYNX_PROJECT_IDENTIFIER, PHLYNX_PROJECT_VERSION } from '../../../src/utils/constants'
import { isAnnotatedCoupling } from '../../../src/utils/portIdentity'
import { ensureLibCellmlReady } from '../helpers/libcellml-bootstrap.js'
import { syntheticWorkspace } from '../helpers/syntheticWorkspaces/index.js'
import { TOY_PLACEMENTS, loadToyNodes } from '../helpers/toy/toyNodes.js'
import { readToy } from '../helpers/toy/toyModel.js'

const FLOW = { nodes: [{ id: 'n1', position: { x: 1, y: 2 } }], edges: [], viewport: { x: 5, y: 6, zoom: 2 } }
const COLLECTIONS = [['parts.cellml', ['modA', 'modB']]]
const PARAM = { value: '1.0', units: 'mM', data_reference: '', extra: {} }

const nodes = ref([])
const edges = ref([])
let saveDialogVisible
let flow
let view

function setup() {
  saveDialogVisible = ref(false)
  flow = {
    toObject: vi.fn(() => FLOW),
    fromObject: vi.fn(),
    setViewport: vi.fn(),
    rebuildNodeEdgeIndex: vi.fn(),
    recomputeMissingCouplings: vi.fn(),
  }
  view = useWorkspaceSaveLoad({ saveDialogVisible, nodes, edges, ...flow })
}

const readBlob = async (blob) => JSON.parse(await blob.text())

/** Fills the saved stores with recognisable state. */
function fillStores() {
  useLibraryStore().loadState({ availableCollections: COLLECTIONS })
  useSimulationSettingsStore().setSimulationSettings({ endingPoint: 42, maxSteps: 77 })
  useInspectionModuleStore().addModule({ id: 'insp-1', name: 'Flow probe', units: 'mL', variables: [] })
  useOmexStore().setArchive({ archiveName: 'model.omex', cellmlFileName: 'model.cellml' })
  useDefaultParametersStore().addSet(
    {
      ref: 'NKA',
      source: { file: 'NKA_parameters.json', importedAt: 'now' },
      globals: new Map(),
      values: new Map([['K', PARAM]]),
    },
    { mathRef: 'NKA.cellml:NKA' },
  )
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  nodes.value = []
  edges.value = []
  setup()
})

describe('onSaveConfirm', () => {
  it('downloads the workspace as JSON under the chosen name with a .json extension', async () => {
    fillStores()
    await view.onSaveConfirm('my-model')

    expect(save.legacyDownload).toHaveBeenCalledOnce()
    const [name, blob] = save.legacyDownload.mock.calls[0]
    expect(name).toBe('my-model.json')
    expect(blob.type).toBe('application/json')
    expect(trackEvent).toHaveBeenCalledWith('save_action', {
      category: 'Save',
      action: 'save_workflow',
      label: 'File: my-model.json',
      file_type: 'json',
    })

    const saved = await readBlob(blob)
    expect(saved.id).toBe(PHLYNX_PROJECT_IDENTIFIER)
    expect(saved.version).toBe(PHLYNX_PROJECT_VERSION)
    expect(saved.flow).toEqual(FLOW)
    expect(saved.store.availableCollections).toEqual(COLLECTIONS)
    expect(saved.simulation.simulationSettings).toMatchObject({ endingPoint: 42, maxSteps: 77 })
    expect(saved).toHaveProperty('inspectionModules')
    expect(saved).toHaveProperty('workspace')
    expect(saved.parameters.sets.map(([key]) => key)).toEqual(['NKA.cellml:NKA:NKA'])
  })

  it('shows and records a failed download as the native save does, leaving the workspace unsaved', async () => {
    save.legacyDownload.mockImplementationOnce(() => {
      throw new Error('blocked')
    })
    await view.onSaveConfirm('my-model')

    expect(notify.error).toHaveBeenCalledWith({ title: 'Error Saving Workflow', message: 'blocked' })
    expect(trackEvent).toHaveBeenCalledWith('save_action', {
      category: 'Save',
      action: 'save_workflow',
      label: 'Error: blocked',
      file_type: 'json',
    })
    expect(notify.success).not.toHaveBeenCalled()
    expect(useSessionMetadataStore().lastSaveName).not.toBe('my-model')
  })

  it('notifies and remembers the name', async () => {
    await view.onSaveConfirm('my-model')

    expect(notify.success).toHaveBeenCalledWith({ title: 'Workflow saved!' })
    expect(useSessionMetadataStore().lastSaveName).toBe('my-model')
  })

  it('falls back to the last save name, and keeps it', async () => {
    const session = useSessionMetadataStore()
    session.setLastSaveName('earlier')
    await view.onSaveConfirm('')

    expect(save.legacyDownload.mock.calls[0][0]).toBe('earlier.json')
    expect(session.lastSaveName).toBe('earlier')
  })

  it('remembers the name without its extension', async () => {
    await view.onSaveConfirm('my-model.json')

    expect(save.legacyDownload.mock.calls[0][0]).toBe('my-model.json')
    expect(useSessionMetadataStore().lastSaveName).toBe('my-model')
  })
})

describe('handleSaveWorkspace', () => {
  it('offers the last save name, with .json, to the native picker', async () => {
    useSessionMetadataStore().setLastSaveName('earlier')
    save.saveFileHandle.mockResolvedValue({ status: true, handle: null })
    await view.handleSaveWorkspace()

    expect(save.saveFileHandle).toHaveBeenCalledWith('earlier.json', expect.any(Array))
  })

  it('writes the workspace to the picked file and records its name without the extension', async () => {
    fillStores()
    const handle = { name: 'picked.json' }
    save.saveFileHandle.mockResolvedValue({ status: true, handle })
    await view.handleSaveWorkspace()

    expect(save.writeFileHandle).toHaveBeenCalledOnce()
    const [writtenTo, blob] = save.writeFileHandle.mock.calls[0]
    expect(writtenTo).toBe(handle)
    const saved = await readBlob(blob)
    expect(saved.id).toBe(PHLYNX_PROJECT_IDENTIFIER)
    expect(saved.store.availableCollections).toEqual(COLLECTIONS)
    expect(useSessionMetadataStore().lastSaveName).toBe('picked')
    expect(notify.success).toHaveBeenCalledWith({ title: 'Workflow saved!' })
    expect(trackEvent).toHaveBeenCalledWith('save_action', {
      category: 'Save',
      action: 'save_workflow',
      label: 'File: picked.json',
      file_type: 'json',
    })
    expect(save.legacyDownload).not.toHaveBeenCalled()
    expect(saveDialogVisible.value).toBe(false)
  })

  it('does nothing when the user cancels the picker', async () => {
    save.saveFileHandle.mockResolvedValue({ status: true, handle: null })
    await view.handleSaveWorkspace()

    expect(save.writeFileHandle).not.toHaveBeenCalled()
    expect(notify.success).not.toHaveBeenCalled()
    expect(notify.error).not.toHaveBeenCalled()
    expect(saveDialogVisible.value).toBe(false)
  })

  it('opens the save dialog when the browser has no native picker', async () => {
    save.saveFileHandle.mockResolvedValue({ status: false, handle: null })
    await view.handleSaveWorkspace()

    expect(saveDialogVisible.value).toBe(true)
    expect(save.writeFileHandle).not.toHaveBeenCalled()
  })

  it('reports a write that throws, without remembering the name', async () => {
    save.saveFileHandle.mockResolvedValue({ status: true, handle: { name: 'picked.json' } })
    save.writeFileHandle.mockImplementation(() => {
      throw new Error('disk full')
    })
    await view.handleSaveWorkspace()

    expect(notify.error).toHaveBeenCalledWith({ title: 'Error Saving Workflow', message: 'disk full' })
    expect(notify.success).not.toHaveBeenCalled()
    expect(useSessionMetadataStore().lastSaveName).not.toMatch(/^picked/)
    expect(trackEvent).toHaveBeenCalledWith('save_action', {
      category: 'Save',
      action: 'save_workflow',
      label: 'Error: disk full',
      file_type: 'json',
    })
  })

  it('reads a write the user aborts (resolves true) as cancelled, not saved', async () => {
    save.saveFileHandle.mockResolvedValue({ status: true, handle: { name: 'picked.json' } })
    save.writeFileHandle.mockResolvedValue(true)
    useSessionMetadataStore().setLastSaveName('earlier')

    expect(await view.handleSaveWorkspace()).toBe('cancelled')

    expect(notify.success).not.toHaveBeenCalled()
    expect(notify.error).not.toHaveBeenCalled()
    expect(trackEvent).not.toHaveBeenCalled()
    expect(useSessionMetadataStore().lastSaveName).toBe('earlier')
  })
})

describe('applyWorkspaceState', () => {
  it.each([[{}], [{ foo: 1 }], [{ flow: FLOW }], [{ store: {} }]])('rejects %j untouched', async (bad) => {
    fillStores()
    const before = {
      library: useLibraryStore().getState(),
      simulation: useSimulationSettingsStore().getState(),
    }

    await expect(view.applyWorkspaceState(bad)).rejects.toThrow('Invalid workflow file format.')

    expect(clearWorkspace).not.toHaveBeenCalled()
    expect(flow.fromObject).not.toHaveBeenCalled()
    expect(useLibraryStore().getState()).toEqual(before.library)
    expect(useSimulationSettingsStore().getState()).toEqual(before.simulation)
    expect(notify.success).not.toHaveBeenCalled()
    expect(trackEvent).toHaveBeenCalledWith(
      'workflow_load_action',
      expect.objectContaining({ label: 'Error: Invalid workflow file format.', file_type: 'json' }),
    )
  })

  it('shows the Failed to load notification when applied through loadWorkspaceFile', async () => {
    const file = new File(['{"foo":1}'], 'bad.json', { type: 'application/json' })

    expect(await loadWorkspaceFile(file, view.applyWorkspaceState)).toBe(false)

    expect(notify.error).toHaveBeenCalledWith({
      title: 'Failed to load workflow',
      message: 'Invalid workflow file format.',
    })
  })

  it('restores a saved workspace into fresh stores', async () => {
    fillStores()
    await view.onSaveConfirm('round-trip')
    const saved = await readBlob(save.legacyDownload.mock.calls[0][1])

    setActivePinia(createPinia())
    setup()
    expect(useLibraryStore().getState().availableCollections).toEqual([])

    nodes.value = [{ id: 'n1' }]
    edges.value = []
    await view.applyWorkspaceState(saved, { source: 'file' })

    expect(clearWorkspace).toHaveBeenCalledWith({ recordHistory: false })
    expect(flow.setViewport).toHaveBeenCalledWith(FLOW.viewport)
    expect(flow.fromObject).toHaveBeenCalledWith(expect.objectContaining({ nodes: FLOW.nodes }))
    expect(flow.rebuildNodeEdgeIndex).toHaveBeenCalledOnce()
    expect(flow.recomputeMissingCouplings).toHaveBeenCalledOnce()
    expect(useLibraryStore().getState().availableCollections).toEqual(COLLECTIONS)
    expect(useSimulationSettingsStore().simulationSettings).toMatchObject({ endingPoint: 42, maxSteps: 77 })
    expect(saved.inspectionModules).toHaveLength(1)
    expect(useInspectionModuleStore().getState()).toEqual(saved.inspectionModules)
    expect(useInspectionModuleStore().getState()[0]).toMatchObject({ id: 'insp-1', name: 'Flow probe' })
    expect(saved.workspace.archiveName).toBe('model.omex')
    expect(useOmexStore().getState()).toEqual(saved.workspace)
    expect(useDefaultParametersStore().getSet('NKA.cellml:NKA', 'NKA').values.get('K')).toEqual(PARAM)
    expect(notify.success).toHaveBeenCalledWith({ title: 'Workflow loaded successfully!' })
    expect(trackEvent).toHaveBeenCalledWith('workflow_load_action', {
      category: 'Workflow',
      action: 'load_workflow',
      label: 'Nodes: 1, Edges: 0',
      file_type: 'file',
    })
  })

  it('says so when the physiology pieces it saved don’t validate, and loads none of them', async () => {
    fillStores()
    await view.onSaveConfirm('bad-pieces')
    const saved = await readBlob(save.legacyDownload.mock.calls[0][1])
    saved.bioPieces = { pieces: [{ id: 'z', kind: 'zone', label: 'Z', compartment: 'nowhere' }] }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    setActivePinia(createPinia())
    setup()
    await view.applyWorkspaceState(saved, { source: 'file' })
    warn.mockRestore()

    expect(useBioPiecesStore().pieces).toEqual([])
    expect(notify.warning).toHaveBeenCalledWith({
      title: 'Physiology pieces not loaded',
      duration: 10000,
      message: expect.stringMatching(/^The file’s physiology pieces are not valid, so none were loaded\. ./),
    })
  })

  it('round trips module sidecars', async () => {
    const sidecar = '@prefix bqbiol: <http://biomodels.net/biology-qualifiers/> .\n'
    const data = { name: 'cell' }
    const annotatedFlow = { ...FLOW, nodes: [{ id: 'n1', position: { x: 1, y: 2 }, data }] }
    flow.toObject.mockReturnValue(annotatedFlow)
    useLibraryStore().setModuleAnnotations('pool.cellml:pool', sidecar)
    await view.onSaveConfirm('annotated')
    const saved = await readBlob(save.legacyDownload.mock.calls[0][1])

    expect(saved.version).toBe(PHLYNX_PROJECT_VERSION)
    expect(saved.store.moduleAnnotations).toEqual([['pool.cellml:pool', sidecar]])

    setActivePinia(createPinia())
    setup()
    await view.applyWorkspaceState(saved)

    expect(flow.fromObject).toHaveBeenCalledWith(expect.objectContaining({ nodes: annotatedFlow.nodes }))
    expect(useLibraryStore().getModuleAnnotations('pool.cellml:pool')).toBe(sidecar)
  })

  it('saves a workspace without sidecars as before, and loading one empties the library sidecars', async () => {
    fillStores()
    await view.onSaveConfirm('plain')
    const saved = await readBlob(save.legacyDownload.mock.calls[0][1])
    expect(saved.store).not.toHaveProperty('moduleAnnotations')

    useLibraryStore().setModuleAnnotations('stale.cellml:stale', '# stale')
    await view.applyWorkspaceState(saved)
    expect(useLibraryStore().moduleAnnotations.size).toBe(0)
  })

  it('round trips the pieces, and the modules bound to their sites', async () => {
    const bound = {
      ...FLOW,
      nodes: [{ id: 'n1', position: { x: 1, y: 2 }, data: { bioView: { site: 'pieces/a-membrane.apical' } } }],
    }
    useBioPiecesStore().addTemplate(getBuiltInPieceTemplate('two-cell-epithelium'), { x: 30, y: 40 })
    const pieces = useBioPiecesStore().pieces
    flow.toObject.mockReturnValue(bound)
    await view.onSaveConfirm('built')
    const saved = await readBlob(save.legacyDownload.mock.calls[0][1])

    expect(saved.version).toBe(PHLYNX_PROJECT_VERSION)
    expect(saved.bioPieces).toEqual({ pieces: writtenPieces(pieces) })

    setActivePinia(createPinia())
    setup()
    await view.applyWorkspaceState(saved)

    expect(flow.fromObject).toHaveBeenCalledWith(expect.objectContaining({ nodes: bound.nodes }))
    expect(useBioPiecesStore().pieces).toEqual(pieces)
  })

  it('fills the pieces loaded with no module once the pieces and library are in, outside the history', async () => {
    useBioPiecesStore().addTemplate(getBuiltInPieceTemplate('cell'), { x: 0, y: 0 })
    await view.onSaveConfirm('cell')
    const saved = await readBlob(save.legacyDownload.mock.calls[0][1])

    setActivePinia(createPinia())
    const seen = []
    const fillOwedModules = vi.fn(() => seen.push(useBioPiecesStore().pieces.length))
    view = useWorkspaceSaveLoad({ saveDialogVisible, nodes, edges, ...flow, fillOwedModules })
    await view.applyWorkspaceState(saved)

    expect(fillOwedModules).toHaveBeenCalledTimes(1)
    expect(seen[0]).toBeGreaterThan(0)
  })

  it('saves a workspace without pieces without the key, and loading one empties the pieces store', async () => {
    fillStores()
    await view.onSaveConfirm('plain')
    const saved = await readBlob(save.legacyDownload.mock.calls[0][1])
    expect(saved).not.toHaveProperty('bioPieces')

    useBioPiecesStore().addTemplate(getBuiltInPieceTemplate('cell'), { x: 0, y: 0 })
    await view.applyWorkspaceState(saved)
    expect(useBioPiecesStore().getState()).toBeNull()
  })

  it('saves and restores the default for new connections and the edge appearances', async () => {
    const styledEdge = { id: 'e1', source: 'n1', target: 'n1', data: { couplings: [], appearance: { path: 'step', width: 'thick' } } }
    flow.toObject.mockReturnValue({ ...FLOW, edges: [styledEdge] })
    useWorkspaceAppearanceStore().setConnectionDefaults({ arrow: 'large' })
    await view.onSaveConfirm('styled')
    const saved = await readBlob(save.legacyDownload.mock.calls[0][1])
    expect(saved.appearance).toEqual({ connections: { arrow: 'large' } })

    setActivePinia(createPinia())
    setup()
    await view.applyWorkspaceState(saved)

    expect(useWorkspaceAppearanceStore().connectionDefaults).toEqual({ arrow: 'large' })
    expect(flow.fromObject).toHaveBeenCalledWith(expect.objectContaining({ edges: [styledEdge] }))
  })

  it('leaves the appearance block out while it is the default, and loads a file without one', async () => {
    await view.onSaveConfirm('plain')
    const saved = await readBlob(save.legacyDownload.mock.calls[0][1])
    expect(saved).not.toHaveProperty('appearance')

    useWorkspaceAppearanceStore().setConnectionDefaults({ width: 'thin' })
    await view.applyWorkspaceState(saved)

    expect(useWorkspaceAppearanceStore().isDefault).toBe(true)
    save.legacyDownload.mockClear()
    await view.onSaveConfirm('plain-again')
    expect(await readBlob(save.legacyDownload.mock.calls[0][1])).toEqual(saved)
  })

  it('clears the workspace before it restores the flow', async () => {
    const order = []
    clearWorkspace.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
      order.push('clear')
    })
    flow.fromObject.mockImplementation(() => order.push('fromObject'))
    await view.applyWorkspaceState({
      id: PHLYNX_PROJECT_IDENTIFIER,
      version: PHLYNX_PROJECT_VERSION,
      flow: FLOW,
      store: {},
    })

    expect(order).toEqual(['clear', 'fromObject'])
  })

  it('drops annotated ports on variables the math lacks, with their couplings, and says so', async () => {
    const stale = { portType: 'general_ports', variables: ['I_K'], multiportType: 'True', annotation: { subject: 's' } }
    const kept = { portType: 'general_ports', variables: ['x'], multiportType: 'True', annotation: { subject: 't' } }
    flow.fromObject.mockImplementation(() => {
      nodes.value = [{ id: 'n1', data: { name: 'pump', variables: [{ name: 'x' }], ports: [stale, kept] } }]
      const couplings = [{ sourcePort: stale, targetPort: kept }]
      edges.value = [{ id: 'e1', source: 'n1', target: 'n1', data: { couplings } }]
    })
    const state = { id: PHLYNX_PROJECT_IDENTIFIER, version: PHLYNX_PROJECT_VERSION, flow: FLOW, store: {} }
    await view.applyWorkspaceState(state)

    expect(nodes.value[0].data.ports).toEqual([kept])
    expect(edges.value[0].data.couplings).toEqual([])
    const message = expect.stringContaining('pump.I_K')
    expect(notify.warning).toHaveBeenCalledWith(expect.objectContaining({ message }))
  })

  it('loads a workspace saved when zones were process zones: flux zones, with the modules in them', async () => {
    const saved = syntheticWorkspace('1.4.0', ['physiologyView'])
    saved.bioPieces.pieces.push(
      { id: 'zone', kind: 'zone', label: 'Process zone', compartment: 'cell' },
      { id: 'zone-3', kind: 'zone', label: 'Process zone 3', compartment: 'cell' },
    )
    const card = { id: 'card', position: { x: 1, y: 2 }, data: { bioView: { role: 'cytosolic', site: 'pieces/zone' } } }
    saved.flow.nodes.push(card)

    await view.applyWorkspaceState(saved)

    const zones = useBioPiecesStore().pieces.filter((piece) => piece.kind === 'zone')
    expect(zones.map(({ id, label }) => [id, label])).toEqual([
      ['metabolism', 'Metabolism'],
      ['zone', 'Flux zone'],
      ['zone-3', 'Flux zone 3'],
    ])
    const loaded = flow.fromObject.mock.calls.at(-1)[0].nodes.find((node) => node.id === 'card')
    expect(loaded.data.bioView).toEqual(card.data.bioView)
  })

  it('moves values into parameter sets: each valued instance its own, each config its type and subtype', async () => {
    const MATH = 'parts.cellml:compartment'
    const row = (name, value) => ({ name, value, units: 'mM', access: 'access', type: 'constant', data_reference: null })
    const variables = [row('area', '1e-3'), row('pH', '7')]
    flow.fromObject.mockImplementation(() => {
      nodes.value = [{ id: 'n1', type: 'instanceNode', data: { name: 'lumen', mathRef: MATH, moduleRef: 'compartment:lumen', variables } }]
    })
    const module = { moduleRef: 'compartment:lumen', mathRef: MATH, ports: [], variables: [row('area', '1e-3'), row('pH', '7.4')] }
    const store = { availableModules: [['compartment:lumen', module]] }
    await view.applyWorkspaceState({ id: PHLYNX_PROJECT_IDENTIFIER, version: PHLYNX_PROJECT_VERSION, flow: FLOW, store })

    const parameters = useDefaultParametersStore()
    expect(nodes.value[0].data).toMatchObject({ parameterisation: 'lumen', variables })
    expect(parameters.getSet(MATH, 'lumen')).toMatchObject({ source: { kind: 'instance', nodeId: 'n1' } })
    // The config's values differ from the instance's, so they keep a set of their own.
    const loaded = useLibraryStore().availableModules.get('compartment:lumen')
    expect(loaded.defaultParameterisation).toBe('compartment_lumen')
    expect(loaded.variables.map((each) => each.value)).toEqual([null, null])
    expect(parameters.getSet(MATH, 'compartment_lumen').values.get('pH').value).toBe('7.4')
  })

  it('migrates an older workspace before it applies it', async () => {
    await view.applyWorkspaceState({
      id: PHLYNX_PROJECT_IDENTIFIER,
      version: '1.1.0',
      flow: FLOW,
      store: {},
      simulation: { simulationSettings: { maxSteps: 99 } },
      inspectionModules: [],
      workspace: {},
    })

    // The 1.1.0 -> 1.2.0 step restores the solver settings older files were run with.
    expect(useSimulationSettingsStore().simulationSettings.maxSteps).toBe(500)
  })
})

describe('loading a workspace with annotated ports', () => {
  beforeAll(() => ensureLibCellmlReady())

  const manual = (variable) => ({ portType: 'general_ports', label: variable, variables: [variable] })
  const coupling = { sourcePort: manual('c_A_i'), targetPort: manual('c_A') }
  const pairOf = ({ sourcePort, targetPort }) => `${sourcePort.variables[0]} -> ${targetPort.variables[0]}`

  /**
   * Saves a porter and a cell joined by a manual coupling, placed on the pieces unless `placed` is false, then sets up
   * a fresh view to load it into.
   */
  async function saveToy({ placed = true } = {}) {
    const toy = await loadToyNodes()
    useBioPiecesStore().addTemplate(getBuiltInPieceTemplate('epithelial-cell'), { x: 0, y: 0 })
    const at = (name) => (placed ? { bioView: { site: `pieces/${TOY_PLACEMENTS[name]}` } } : { bioView: undefined })
    const portsOf = (name, own, variables) => [manual(own), ...variables.map((v) => toy.port(name, v))]
    const porterIn = toy.node('porter_in', portsOf('porter_in', 'c_A_i', ['area', 'c_A_i', 'v_A_i']), at('porter_in'))
    const cell = toy.node('cell', portsOf('cell', 'c_A', ['area', 'c_A', 'v_A']), at('cell'))
    const savedFlow = {
      nodes: [porterIn, cell],
      edges: [{ id: 'e', source: porterIn.id, target: cell.id, data: { couplings: [coupling] } }],
      viewport: FLOW.viewport,
    }
    const library = useLibraryStore()
    for (const name of ['pool', 'porter']) {
      library.addMathFile(`${name}.cellml`, [{ name, math: readToy(`${name}.cellml`) }])
      library.setModuleAnnotations(`${name}.cellml:${name}`, readToy(`${name}.ttl`))
    }
    flow.toObject.mockReturnValue(savedFlow)
    await view.onSaveConfirm('annotated')
    const saved = await readBlob(save.legacyDownload.mock.calls[0][1])

    setActivePinia(createPinia())
    setup()
    flow.fromObject.mockImplementation((loaded) => {
      nodes.value = loaded.nodes
      edges.value = loaded.edges
    })
    return saved
  }

  it('adds annotated couplings to connections between placed annotated nodes, beside the manual ones', async () => {
    const saved = await saveToy()
    await view.applyWorkspaceState(saved)

    const [edge] = edges.value
    // The matcher's c_A_i -> c_A replaces the manual one joining the same variables.
    expect(edge.data.couplings).not.toContainEqual(coupling)
    expect(edge.data.couplings.every(isAnnotatedCoupling)).toBe(true)
    expect(edge.data.couplings.map(pairOf).sort()).toEqual(['area -> area', 'c_A_i -> c_A', 'v_A_i -> v_A'])
    expect(edge.data).not.toHaveProperty('manualCouplings')
    expect(notify.success).toHaveBeenCalledWith({
      title: 'Workflow loaded successfully!',
      message: '1 connection also couples through annotation ports.',
    })
  })

  it('leaves the stored couplings of unplaced nodes as they were', async () => {
    const saved = await saveToy({ placed: false })
    await view.applyWorkspaceState(saved)

    const [edge] = edges.value
    expect(edge.data).toEqual({ couplings: [coupling] })
    expect(notify.success).toHaveBeenCalledWith({ title: 'Workflow loaded successfully!' })
  })
})
