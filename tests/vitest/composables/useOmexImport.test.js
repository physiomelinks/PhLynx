import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import JSZip from 'jszip'

const mocks = vi.hoisted(() => ({
  parameters: vi.fn(),
  sedml: vi.fn(),
  simulationJson: vi.fn(),
  restoreOmexAnnotations: vi.fn(),
  buildRestoredPorts: vi.fn(),
  prepareCellmlImport: vi.fn(),
  parseCellMLConnections: vi.fn(),
}))
vi.mock('../../../src/services/libcellml/cellmlImport', () => ({ processCellMLDataInBackground: vi.fn() }))
vi.mock('../../../src/services/libcellml/modelQueries', () => ({
  loadParametersFromCellMLInBackground: mocks.parameters,
}))
vi.mock('../../../src/services/import/sedml', () => ({ extractSimDataFromSedml: mocks.sedml }))
vi.mock('../../../src/services/import/simulation', () => ({ extractSimDataFromSimulationJson: mocks.simulationJson }))
vi.mock('../../../src/services/import/omexAnnotations', () => ({
  restoreOmexAnnotations: mocks.restoreOmexAnnotations,
  buildRestoredPorts: mocks.buildRestoredPorts,
}))
vi.mock('../../../src/services/import/prepareCellml', () => ({ prepareCellmlImport: mocks.prepareCellmlImport }))
vi.mock('../../../src/services/import/parseCellmlConnections', () => ({
  parseCellMLConnections: mocks.parseCellMLConnections,
}))
vi.mock('../../../src/utils/notify', () => ({
  notify: { success: vi.fn(), info: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))

import { useOmexImport } from '../../../src/composables/useOmexImport.js'
import { notify } from '../../../src/utils/notify'

/** An archive's bytes, from its files by location. */
async function archiveOf(files) {
  const zip = new JSZip()
  for (const [location, content] of Object.entries(files)) zip.file(location, content)
  return zip.generateAsync({ type: 'arraybuffer' })
}

function setUp() {
  const libraryStore = { assignGlobalConstant: vi.fn(), addUnitsFile: vi.fn(), getGlobalConstant: vi.fn() }
  const simulationSettingsStore = {
    plotConfig: null,
    parameterScanConfig: { kept: true },
    simulationSettings: { start: 0 },
    setPlotConfig: vi.fn(),
    setParameterScanConfig: vi.fn(),
    setSimulationSettings: vi.fn(),
  }
  const omexStore = { setHash: vi.fn(), setArchive: vi.fn() }
  const defaultParametersStore = { addDerivations: vi.fn(), addDerivationParameters: vi.fn(), addSet: vi.fn() }
  const loaders = {
    loadCellMLData: vi.fn(async () => ({ ok: true })),
    loadFlowSnapshot: vi.fn(async () => ({
      nodeNameToIdMap: new Map([['heart', 'n1']]),
      globalValues: new Map([['G', { value: '3', units: 'm', data_reference: '' }]]),
    })),
    loadFromCellML: vi.fn(async () => true),
  }
  const diagram = {
    nodes: ref([]),
    edges: ref([]),
    updateNodeData: vi.fn(),
    fitView: vi.fn(),
    fitViewParams: ref({ padding: 1 }),
    rebuildNodeEdgeIndex: vi.fn(),
    recomputeMissingCouplings: vi.fn(),
    snapshotFlowState: vi.fn(() => '{}'),
  }
  const driving = { prepareDriving: vi.fn(), driveEdgesNow: vi.fn(() => [{ kind: 'added' }]) }
  const { processImportedOmexArchive } = useOmexImport({
    libraryReady: Promise.resolve(),
    stores: { libraryStore, simulationSettingsStore, omexStore, defaultParametersStore },
    loaders,
    diagram,
    driving,
  })
  return { processImportedOmexArchive, libraryStore, simulationSettingsStore, omexStore, defaultParametersStore, loaders, diagram, driving }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.parameters.mockResolvedValue({ parameters: { heart: [] }, globalParameters: [] })
  mocks.buildRestoredPorts.mockResolvedValue(new Map())
})

describe('useOmexImport', () => {
  it('builds nothing from an archive without its CellML file', async () => {
    const { processImportedOmexArchive, loaders, omexStore } = setUp()
    const archive = await archiveOf({ 'manifest.xml': '<omexManifest/>' })
    expect(await processImportedOmexArchive(archive, { files: { cellml: 'model.cellml' } }, 'a.omex')).toBeUndefined()
    expect(notify.error).toHaveBeenCalledOnce()
    expect(loaders.loadCellMLData).not.toHaveBeenCalled()
    expect(omexStore.setArchive).not.toHaveBeenCalled()
  })

  it('builds the workspace from its flow snapshot, with its simulation settings, keeping its other files', async () => {
    const { processImportedOmexArchive, libraryStore, simulationSettingsStore, omexStore, loaders, diagram } = setUp()
    mocks.parameters.mockResolvedValue({
      parameters: { heart: [] },
      globalParameters: [{ name: 'P', value: '1', units: 'm', data_reference: 'r' }],
    })
    mocks.simulationJson.mockResolvedValue({ plotConfig: { plots: 1 }, parameterScanConfig: { scanned: true } })
    mocks.sedml.mockResolvedValue({ end: 10 })
    const files = {
      'manifest.xml': '<omexManifest/>',
      'model.cellml': '<model/>',
      'flow.json': JSON.stringify({ nodeData: [], edges: [] }),
      'simulation.json': '{}',
      'sim.sedml': '<sedML/>',
      'notes.txt': 'kept',
    }
    const result = {
      fileType: 'omex',
      files: {
        cellml: 'model.cellml',
        flowSnapshot: 'flow.json',
        simulationJson: 'simulation.json',
        sedml: 'sim.sedml',
      },
      extras: [{ location: 'notes.txt', format: 'text/plain' }],
    }
    const driven = await processImportedOmexArchive(await archiveOf(files), result, 'a.omex')

    expect(loaders.loadFlowSnapshot).toHaveBeenCalledWith(
      'a.omex',
      { nodeData: [], edges: [] },
      { heart: [] },
      {
        notify: false,
      },
    )
    expect(loaders.loadCellMLData).not.toHaveBeenCalled()
    expect(libraryStore.assignGlobalConstant.mock.calls).toEqual([
      ['P', '1', 'm', 'r'],
      ['G', '3', 'm', ''],
    ])
    expect(mocks.simulationJson).toHaveBeenCalledWith('{}', {
      notify: false,
      nodeNameToIdMap: new Map([['heart', 'n1']]),
    })
    expect(simulationSettingsStore.setPlotConfig).toHaveBeenCalledWith({ plots: 1 })
    expect(simulationSettingsStore.setParameterScanConfig).toHaveBeenCalledWith({ kept: true, scanned: true })
    expect(simulationSettingsStore.setSimulationSettings).toHaveBeenCalledWith({ start: 0, end: 10 })
    // A saved workspace's nodes came back with their ports.
    expect(mocks.buildRestoredPorts).not.toHaveBeenCalled()
    expect(diagram.rebuildNodeEdgeIndex).toHaveBeenCalledOnce()
    expect(diagram.recomputeMissingCouplings).toHaveBeenCalledOnce()
    expect(diagram.fitView).toHaveBeenCalledWith({ padding: 1 })
    expect(omexStore.setArchive).toHaveBeenCalledWith({
      archiveName: 'a.omex',
      archiveType: 'omex',
      cellmlFileName: 'model.cellml',
      manifestXml: '<omexManifest/>',
      extras: [expect.objectContaining({ location: 'notes.txt', format: 'text/plain' })],
    })
    expect(driven).toBe('1 connection also couples through annotation ports.')
  })

  it('builds the workspace from its CellML alone without a flow snapshot, restoring its ports', async () => {
    const { processImportedOmexArchive, loaders, diagram } = setUp()
    mocks.prepareCellmlImport.mockResolvedValue('<prepared/>')
    mocks.parseCellMLConnections.mockReturnValue({ payload: true })
    mocks.buildRestoredPorts.mockResolvedValue(new Map([['n1', [{ label: 'p' }]]]))
    const archive = await archiveOf({ 'model.cellml': '<model/>' })
    await processImportedOmexArchive(archive, { files: { cellml: 'model.cellml' } }, 'a.omex')

    expect(loaders.loadCellMLData).toHaveBeenCalledWith('<prepared/>', 'model.cellml', { notify: false })
    expect(loaders.loadFromCellML).toHaveBeenCalledWith({ payload: true }, 'model.cellml', {
      parameters: { heart: [] },
      globalParameters: [],
    })
    expect(loaders.loadFlowSnapshot).not.toHaveBeenCalled()
    expect(diagram.updateNodeData).toHaveBeenCalledWith('n1', { ports: [{ label: 'p' }] })
  })

  it("builds a CUFLynx study without a workflow from its CellML, as CUFLynx sends a model's study", async () => {
    const { processImportedOmexArchive, loaders } = setUp()
    mocks.prepareCellmlImport.mockResolvedValue('<prepared/>')
    mocks.parseCellMLConnections.mockReturnValue({ payload: true })
    const study = { schema: 1, study_name: 'flat', model: 'flat.cellml', params_for_id: 'flat_params_for_id.json' }
    const archive = await archiveOf({ 'flat.cellml': '<model/>', 'flat_cuflynx_study.json': JSON.stringify(study) })
    await processImportedOmexArchive(
      archive,
      { files: { cellml: 'flat.cellml', study: 'flat_cuflynx_study.json', moduleConfigs: ['module_config.json'] } },
      'url_imported.omex',
    )

    expect(loaders.loadFromCellML).toHaveBeenCalledWith({ payload: true }, 'flat.cellml', {
      parameters: { heart: [] },
      globalParameters: [],
    })
  })

  it("puts a study's modules in the library before its flow snapshot, which names them", async () => {
    const { processImportedOmexArchive, libraryStore, loaders } = setUp()
    const order = []
    libraryStore.addConfigFile = vi.fn(() => order.push('config'))
    libraryStore.availableModules = new Map()
    loaders.loadFlowSnapshot.mockImplementation(async () => order.push('snapshot'))
    const config = [{ module_type: 'pump', module_subtype: 'v1', component_file: 'pump.cellml' }]
    const archive = await archiveOf({
      'model.cellml': '<model/>',
      'flow-snapshot.json': JSON.stringify({ nodeData: [], edges: [] }),
      's_cuflynx_study.json': JSON.stringify({ study_name: 's', model: 'model.cellml', workflow: 'workflow/w.json' }),
      'workflow/w.json': JSON.stringify({ target: { module_array: 'array.json' } }),
      'workflow/array.json': JSON.stringify([]),
      'workflow/modules/pump/pump_v1_modules_config.json': JSON.stringify(config),
      'workflow/modules/pump/pump.cellml': '<pump/>',
    })
    await processImportedOmexArchive(
      archive,
      {
        files: {
          cellml: 'model.cellml',
          flowSnapshot: 'flow-snapshot.json',
          study: 's_cuflynx_study.json',
          moduleConfigs: ['workflow/modules/pump/pump_v1_modules_config.json'],
        },
      },
      'a.omex',
    )

    expect(loaders.loadCellMLData).toHaveBeenCalledWith('<pump/>', expect.stringContaining('pump.cellml'), {
      notify: false,
      trackEvents: false,
    })
    expect(libraryStore.addConfigFile).toHaveBeenCalledWith(expect.any(String), config, { namespace: 's', replace: true })
    expect(order).toEqual(['config', 'snapshot'])
    expect(loaders.loadFlowSnapshot.mock.lastCall[3]).toEqual({ notify: false, studyNamespace: 's' })
  })

  it("adds a study's derivations after its flow snapshot, own parameters and obs_data", async () => {
    const { processImportedOmexArchive, defaultParametersStore, loaders, omexStore } = setUp()
    const entry = { name: 'gain', inputs: {}, outputs: { k: 'C/k' }, cellml: 'gain.cellml' }
    const archive = await archiveOf({
      'model.cellml': '<model/>',
      'flow-snapshot.json': JSON.stringify({ nodeData: [], edges: [] }),
      's_cuflynx_study.json': JSON.stringify({ study_name: 's', model: 'model.cellml', workflow: 'w.json' }),
      'w.json': JSON.stringify({ target: { module_array: 'array.json', parameters: 's_parameters.json' } }),
      'array.json': JSON.stringify([]),
      's_parameters.json': JSON.stringify({ schema_version: 1, derivation_gain: { P0: { value: 133.32, units: 'Pa' } } }),
      's_derivations.json': JSON.stringify({ derivations: [entry] }),
      'gain.cellml': '<gain/>',
    })
    const files = { cellml: 'model.cellml', flowSnapshot: 'flow-snapshot.json', study: 's_cuflynx_study.json', moduleConfigs: [] }
    await processImportedOmexArchive(archive, { files }, 'a.omex')

    expect(defaultParametersStore.addDerivations).toHaveBeenCalledWith([{ name: 'gain', entry, cellml: '<gain/>' }])
    const [ownParameters] = defaultParametersStore.addDerivationParameters.mock.lastCall
    expect(ownParameters.get('gain').get('P0')).toMatchObject({ value: '133.32', units: 'Pa' })
    // Loading a snapshot clears the last study's.
    expect(defaultParametersStore.addDerivations.mock.invocationCallOrder[0]).toBeGreaterThan(
      loaders.loadFlowSnapshot.mock.invocationCallOrder[0],
    )
    // They are evaluated as they arrive, so the obs_data they read is there first.
    expect(defaultParametersStore.addDerivations.mock.invocationCallOrder[0]).toBeGreaterThan(
      omexStore.setArchive.mock.invocationCallOrder[0],
    )
  })

  it('fails when the CellML has no modules to place', async () => {
    const { processImportedOmexArchive, loaders } = setUp()
    loaders.loadFromCellML.mockResolvedValue(false)
    const archive = await archiveOf({ 'model.cellml': '<model/>' })
    await expect(processImportedOmexArchive(archive, { files: { cellml: 'model.cellml' } }, 'a.omex')).rejects.toThrow(
      'model.cellml has no modules to place.',
    )
  })
})
