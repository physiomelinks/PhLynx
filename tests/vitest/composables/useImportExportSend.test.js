import { nextTick, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const confirm = vi.fn(async () => true)
const pickEach = vi.fn(async () => new Map())
vi.mock('../../../src/composables/useConfirmDialog', () => ({ useConfirmDialog: () => ({ confirm, pickEach }) }))
vi.mock('../../../src/utils/notify', () => ({ notify: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warn: vi.fn(), warning: vi.fn() } }))
vi.mock('../../../src/utils/save', () => ({ getFileHandle: vi.fn(async () => ({ success: true, handle: {}, cleanName: 'model' })) }))
vi.mock('../../../src/services/compress', async (importActual) => ({
  buildOpenCorUrl: (await importActual()).buildOpenCorUrl,
  OPENCOR_URL_LIMIT: (await importActual()).OPENCOR_URL_LIMIT,
  createOmexDataFragment: vi.fn(async () => 'data:application/zip;base64,UEsF'),
}))
vi.mock('../../../src/services/export/omex', () => ({ generateOmexArchive: vi.fn(async () => new Blob(['omex'])) }))
vi.mock('../../../src/services/libcellml/libcellmlClient', () => import('../helpers/inlineLibcellmlClient.js'))
vi.mock('../../../src/utils/cellml', () => ({
  extractVoiAndParametersFromModel: vi.fn(() => ({ voi: null, mappedParameters: {} })),
}))
vi.mock('../../../src/services/export/modularCellml', () => ({
  zipModularModel: vi.fn(async () => new Blob(['zip'])),
}))
vi.mock('../../../src/services/libcellml/modelBuilding', () => ({
  buildModularModelInBackground: vi.fn(async () => ({ main: '<model/>', flat: '<model/>', files: [], sidecars: [], warnings: [] })),
}))
const { getModuleFormat } = vi.hoisted(() => ({ getModuleFormat: vi.fn() }))
const caExportBlocker = vi.hoisted(() => vi.fn(() => null))
const caPortConflicts = vi.hoisted(() => vi.fn(() => []))
const caExportBuild = vi.hoisted(() => vi.fn(async () => ({ module_config: [], instance_array: [], parametersText: '{}', cellmlFiles: new Map() })))
const caExportZip = vi.hoisted(() => vi.fn(async () => new Blob(['zip'])))
vi.mock('../../../src/services/export/ca', async (importActual) => ({
  ...(await importActual()),
  findCaExportBlocker: caExportBlocker,
  findCaPortConflicts: caPortConflicts,
  buildCaExport: caExportBuild,
  generateExportZip: caExportZip,
}))
vi.mock('../../../src/services/moduleFormats', async (importActual) => {
  const actual = await importActual()
  getModuleFormat.mockImplementation(actual.getModuleFormat)
  return { ...actual, getModuleFormat }
})

const { useImportExportSend } = await import('../../../src/composables/useImportExportSend.js')
const { createOmexDataFragment, OPENCOR_URL_LIMIT } = await import('../../../src/services/compress')
const { generateOmexArchive } = await import('../../../src/services/export/omex')
const { buildModularModelInBackground: buildModularModel } = await import('../../../src/services/libcellml/modelBuilding')
const { notify } = await import('../../../src/utils/notify')
const { getFileHandle } = await import('../../../src/utils/save')
const { useLibraryStore } = await import('../../../src/stores/libraryStore.js')
const { useDefaultParametersStore } = await import('../../../src/stores/defaultParametersStore.js')
const { useOmexStore } = await import('../../../src/stores/omexStore.js')
const { useSimulationSettingsStore } = await import('../../../src/stores/simulationSettingsStore.js')
const { EXPORT_KEYS } = await import('../../../src/utils/constants.js')

const ODE_XML = `<model xmlns="http://www.cellml.org/cellml/2.0#" name="decay">
  <component name="decay">
    <variable name="t" units="second"/>
    <variable name="x" units="dimensionless" initial_value="1"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML">
      <apply><eq/><apply><diff/><bvar><ci>t</ci></bvar><ci>x</ci></apply><apply><minus/><ci>x</ci></apply></apply>
    </math>
  </component>
</model>`

// The decay, also computing the flow v that the other nodes take through their ports.
const SOURCE_XML = ODE_XML.replace('name="decay">\n  <component name="decay">', 'name="source">\n  <component name="source">')
  .replace('<variable name="x"', '<variable name="k" units="per_second"/>\n    <variable name="v" units="per_second"/>\n    <variable name="x"')
  .replace('</math>', '  <apply><eq/><ci>v</ci><ci>k</ci></apply>\n    </math>')

const flowPort = (portType, multiportType = 'None') => ({ portType, label: 'flow', variables: ['v'], multiportType })

/**
 * Creates a decay node with a flow port.
 *
 * @param {string} id
 * @param {Object} [options]
 * @returns {Object}
 */
function createNode(id, { vType = 'variable', ports = [flowPort('general_ports')], mathRef = 'file:decay' } = {}) {
  return {
    id,
    data: {
      name: id,
      mathRef,
      variables: [
        { name: 'x', type: 'variable', units: 'dimensionless' },
        { name: 'v', type: vType, value: '', units: 'per_second' },
        { name: 'k', type: 'constant', value: '1', units: 'per_second' },
      ],
      ports,
    },
  }
}

const connect = (source, target) => ({
  id: `${source.id}_${target.id}`,
  source: source.id,
  target: target.id,
  data: { couplings: [{ sourcePort: source.data.ports[0], targetPort: target.data.ports[0] }] },
})

describe('useImportExportSend selection exports', () => {
  let nodes, edges, selectedNodeIds, snapshotFlowState, onExportConfirm

  beforeEach(() => {
    setActivePinia(createPinia())
    vi.clearAllMocks()
    useLibraryStore().addMath('file:decay', ODE_XML)
    useLibraryStore().addMath('file:source', SOURCE_XML)
    // Only a computes v; b and c take it from the connections.
    nodes = ref([createNode('a', { mathRef: 'file:source' }), createNode('b', { vType: 'boundary_condition' }), createNode('c', { vType: 'boundary_condition' })])
    edges = ref([connect(nodes.value[0], nodes.value[1]), connect(nodes.value[1], nodes.value[2])])
    selectedNodeIds = ref([])
    snapshotFlowState = vi.fn(() => '{}')
    onExportConfirm = vi.fn()
  })

  /**
   * Sets up the composable over the test's workspace.
   *
   * @param {boolean} [modelChanged] - Whether the model has changed since its archive was opened.
   * @returns {ReturnType<typeof useImportExportSend>}
   */
  function setup(modelChanged = false) {
    return useImportExportSend({
      nodes,
      edges,
      importDialogVisible: ref(false),
      exportDialogVisible: ref(false),
      currentImportConfig: ref(null),
      onExportConfirm,
      hasModelChanged: ref(modelChanged),
      snapshotFlowState,
      selectedNodeIds,
    })
  }

  const menuItem = (items, label) => items.value.find((item) => item.label === label)

  it("writes a CUFLynx study's workflow with its derivations, which may read the archive's obs data", async () => {
    const json = (location, value) => ({ location, format: 'application/json', payload: JSON.stringify(value) })
    const target = { module_array: 'a_module_array.json', parameters: 'a_parameters.json' }
    const extras = [
      json('a_cuflynx_study.json', { study_name: 'a', model: 'a.cellml', workflow: 'workflow.json' }),
      json('workflow.json', { target, steps: [] }),
      json('a_obs_data.json', { data_items: [], protocol_info: { pre_times: [0], sim_times: [[1]] } }),
    ]
    extras.forEach((extra) => useOmexStore().writeExtra(extra))
    const defaults = useDefaultParametersStore()
    defaults.addDerivations([{ name: 'a_E', entry: { name: 'a_E', outputs: { E: 'a/E' }, cellml: 'r.cellml' }, cellml: '<model/>' }])
    const { exportMenuItems, currentExportMode } = setup()

    await menuItem(exportMenuItems, 'CUFLynx').command()
    await currentExportMode.value.action('model')

    const options = caExportBuild.mock.calls[0][4]
    expect(options).toMatchObject({ forWorkflow: true, hasObsData: true })
    expect([...options.derivations.keys()]).toEqual(['a_E'])
    expect(options.derivationParameters).toBe(defaults.derivationParameters)
  })

  it('offers the selection exports after a separator, only while something is selected', () => {
    const { exportMenuItems, sendMenuItems } = setup()

    const labels = exportMenuItems.value.map((item) => (item.separator ? '---' : item.label))
    expect(labels.slice(-3)).toEqual(['---', 'CellML (selection)', 'OpenCOR (selection)'])
    expect(menuItem(exportMenuItems, 'CellML (selection)').disabled).toBe(true)
    expect(menuItem(sendMenuItems, 'OpenCOR (selection)').disabled).toBe(true)

    selectedNodeIds.value = ['a']
    expect(menuItem(exportMenuItems, 'CellML (selection)').disabled).toBe(false)
    expect(menuItem(sendMenuItems, 'OpenCOR (selection)').disabled).toBe(false)
  })

  it('offers the Circulatory Autogen export without waiting for libCellML, which loads in its worker on first use', () => {
    expect(menuItem(setup().exportMenuItems, 'Circulatory Autogen').disabled).toBe(false)
  })

  it('stops a Circulatory Autogen export CA can’t take, with one error, before asking where to save', async () => {
    caExportBlocker.mockReturnValueOnce('Driving a CellDL store from a connection isn’t supported in the CA export yet: b.x')
    const { exportMenuItems } = setup()

    await menuItem(exportMenuItems, 'Circulatory Autogen').command()

    expect(caExportBlocker).toHaveBeenCalledWith(nodes.value, edges.value, expect.anything(), { portChoices: new Map() })
    expect(notify.error).toHaveBeenCalledTimes(1)
    expect(notify.error).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('b.x') }))
    expect(getFileHandle).not.toHaveBeenCalled()
    expect(onExportConfirm).not.toHaveBeenCalled()
  })

  it('asks where to save a Circulatory Autogen export CA can take', async () => {
    const { exportMenuItems } = setup()

    await menuItem(exportMenuItems, 'Circulatory Autogen').command()

    expect(pickEach).not.toHaveBeenCalled()
    expect(notify.error).not.toHaveBeenCalled()
    expect(getFileHandle).toHaveBeenCalled()
    expect(onExportConfirm).toHaveBeenCalled()
  })

  describe('a variable in both a label port and an annotation port', () => {
    const conflict = { key: 'k', nodeId: 'b', instance: 'b', variable: 'v', labelPort: 'flow', annotationPort: 'v_Na', choice: 'annotation' }

    it('asks which port to write it in, the annotation port first, and exports with the choice', async () => {
      caPortConflicts.mockReturnValueOnce([conflict])
      const choices = new Map([['k', 'label']])
      pickEach.mockResolvedValueOnce(choices)
      const { exportMenuItems, currentExportMode } = setup()

      await menuItem(exportMenuItems, 'Circulatory Autogen').command()

      expect(pickEach).toHaveBeenCalledWith(
        expect.objectContaining({
          acceptLabel: 'Export',
          rows: [
            {
              key: 'k',
              label: 'b.v',
              choices: [
                { label: 'v_Na (annotation)', value: 'annotation' },
                { label: 'flow (label)', value: 'label' },
              ],
              value: 'annotation',
            },
          ],
        })
      )
      expect(caExportBlocker).toHaveBeenCalledWith(nodes.value, edges.value, expect.anything(), { portChoices: choices })
      expect(onExportConfirm).toHaveBeenCalled()
      await currentExportMode.value.action('model')
      expect(caExportZip).toHaveBeenCalledWith('model', nodes.value, edges.value, expect.anything(), null, expect.objectContaining({ portChoices: choices }))
    })

    it('stops the export when the choice is cancelled', async () => {
      caPortConflicts.mockReturnValueOnce([conflict])
      pickEach.mockResolvedValueOnce(null)
      const { exportMenuItems } = setup()

      await menuItem(exportMenuItems, 'Circulatory Autogen').command()

      expect(caExportBlocker).not.toHaveBeenCalled()
      expect(getFileHandle).not.toHaveBeenCalled()
    })
  })

  it('exports a selection that builds cleanly without asking', async () => {
    selectedNodeIds.value = ['a', 'b']
    const { exportMenuItems } = setup()

    await menuItem(exportMenuItems, 'CellML (selection)').command()

    expect(confirm).not.toHaveBeenCalled()
    expect(onExportConfirm).toHaveBeenCalled()
  })

  it('stops a selection that can’t be built, before asking where to save', async () => {
    nodes.value[0].data.variables[2].value = ''
    selectedNodeIds.value = ['a']
    const { exportMenuItems } = setup()

    await menuItem(exportMenuItems, 'CellML (selection)').command()

    expect(notify.error).toHaveBeenCalledWith(expect.objectContaining({ message: '"a.k" needs a value.' }))
    expect(onExportConfirm).not.toHaveBeenCalled()
  })

  it('asks before exporting a selection with warnings, going on only if accepted', async () => {
    nodes.value[1] = createNode('b', { vType: 'boundary_condition' })
    selectedNodeIds.value = ['b']
    const { exportMenuItems } = setup()

    confirm.mockResolvedValueOnce(false)
    await menuItem(exportMenuItems, 'CellML (selection)').command()
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('"b.v" has no value') }))
    expect(onExportConfirm).not.toHaveBeenCalled()

    confirm.mockResolvedValueOnce(true)
    await menuItem(exportMenuItems, 'CellML (selection)').command()
    expect(onExportConfirm).toHaveBeenCalled()
  })

  it('sets an unsupplied boundary condition to 0 in the selection’s CellML', async () => {
    nodes.value[1] = createNode('b', { vType: 'boundary_condition' })
    selectedNodeIds.value = ['b']
    const { exportMenuItems, currentExportMode } = setup()

    await menuItem(exportMenuItems, 'CellML (selection)').command()
    await currentExportMode.value.action('model')

    const [flattenedNodes] = buildModularModel.mock.calls.at(-1)
    expect(flattenedNodes[0].data.variables.find((row) => row.name === 'v').value).toBe('0')
    expect(nodes.value[1].data.variables.find((row) => row.name === 'v').value).toBe('')
  })

  it('stops sending a selection that can’t be built, and reports a send that fails', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    nodes.value[0].data.variables[2].value = ''
    selectedNodeIds.value = ['a']
    const { sendMenuItems } = setup()

    await menuItem(sendMenuItems, 'OpenCOR (selection)').command()
    expect(notify.error).toHaveBeenCalledWith(expect.objectContaining({ title: 'Selection can’t be exported' }))
    expect(open).not.toHaveBeenCalled()

    nodes.value[0].data.variables[2].value = '1'
    buildModularModel.mockRejectedValueOnce(new Error('Analyser error count: 1'))
    await menuItem(sendMenuItems, 'OpenCOR (selection)').command()
    expect(notify.error).toHaveBeenLastCalledWith({ title: 'Send failed', message: 'Analyser error count: 1' })
    expect(open).not.toHaveBeenCalled()
    open.mockRestore()
  })

  it('opens the archive in Web OpenCOR, unless its link is too long for the browser', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null)
    const { sendMenuItems } = setup()

    await menuItem(sendMenuItems, 'OpenCOR').command()
    expect(open).toHaveBeenCalledWith('https://opencor.ws/app/?opencor://openFile/#data:application/zip;base64,UEsF', '_blank', 'noreferrer')

    open.mockClear()
    createOmexDataFragment.mockResolvedValueOnce(`data:application/zip;base64,${'A'.repeat(OPENCOR_URL_LIMIT)}`)
    await menuItem(sendMenuItems, 'OpenCOR').command()
    expect(open).not.toHaveBeenCalled()
    expect(notify.error).toHaveBeenLastCalledWith(expect.objectContaining({ title: 'Send failed', message: expect.stringContaining('too large') }))
    open.mockRestore()
  })

  it('falls back to the last whole-model mode when the selection empties', async () => {
    selectedNodeIds.value = ['a']
    const { exportMenuItems, currentExportMode, currentExportDisabled } = setup()
    await menuItem(exportMenuItems, 'OpenCOR').command()
    await menuItem(exportMenuItems, 'CellML (selection)').command()
    expect(currentExportMode.value.key).toBe(EXPORT_KEYS.CELLML_SELECTION)

    selectedNodeIds.value = []
    await nextTick()
    expect(currentExportMode.value.key).toBe(EXPORT_KEYS.OMEX)
    expect(currentExportDisabled.value).toBe(false)
  })

  it('builds the selection’s archive from its own model, plots, scans and snapshot', async () => {
    selectedNodeIds.value = ['a', 'b']
    useSimulationSettingsStore().setPlotConfig({
      groups: [{ id: 'plot-1', name: 'Plot 1' }],
      selections: ['a', 'c'].map((id) => ({ key: `${id}::x`, nodeId: id, nodeName: id, variableName: 'x', units: '', type: 'variable', plot: true, groupId: 'plot-1' })),
    })
    useSimulationSettingsStore().setParameterScanConfig({
      selections: ['b', 'c'].map((id) => ({ key: `${id}::k`, nodeId: id, nodeName: id, parameterName: 'k', min: 0, default: 1, max: 2 })),
    })
    const { exportMenuItems, currentExportMode } = setup()

    await menuItem(exportMenuItems, 'OpenCOR (selection)').command()
    expect(currentExportMode.value.key).toBe(EXPORT_KEYS.OMEX_SELECTION)
    await currentExportMode.value.action('model')

    const [flattenedNodes, flattenedEdges] = buildModularModel.mock.calls.at(-1)
    expect(flattenedNodes.map((node) => node.id)).toEqual(['a', 'b'])
    expect(flattenedEdges.map((edge) => edge.id)).toEqual(['a_b'])
    expect(snapshotFlowState).toHaveBeenCalledWith(['a', 'b'])

    const [, , simData, addInfo] = generateOmexArchive.mock.calls.at(-1)
    expect(simData.plotConfig.selections.map((selection) => selection.nodeId)).toEqual(['a'])
    expect(simData.parameterScanConfig.selections.map((selection) => selection.nodeId)).toEqual(['b'])
    expect(addInfo.modified).toBe(true)
  })

  it('builds the whole model’s archive as before', async () => {
    const { exportMenuItems, currentExportMode } = setup()

    await menuItem(exportMenuItems, 'OpenCOR').command()
    expect(currentExportMode.value.key).toBe(EXPORT_KEYS.OMEX)
    await currentExportMode.value.action('model')

    const [flattenedNodes] = buildModularModel.mock.calls.at(-1)
    expect(flattenedNodes).toHaveLength(3)
    expect(snapshotFlowState).toHaveBeenLastCalledWith(null)
  })

  it('adds the module files and their sidecars beside the main model', async () => {
    const files = [{ location: 'file.cellml', text: '<model/>' }]
    const sidecars = [{ location: 'annotations/file.cellml/decay.ttl', format: 'text/turtle', text: '' }]
    buildModularModel.mockResolvedValueOnce({ main: '<model/>', flat: '<model/>', files, sidecars, warnings: [] })
    const { currentExportMode, exportMenuItems } = setup()
    await menuItem(exportMenuItems, 'OpenCOR').command()
    await currentExportMode.value.action('model')

    const [cellmlData, , , addInfo] = generateOmexArchive.mock.calls.at(-1)
    expect(cellmlData.flat).toBe('<model/>')
    expect(addInfo.moduleFiles).toBe(files)
    expect(addInfo.annotationFiles).toBe(sidecars)
    expect(buildModularModel.mock.calls.at(-1)[4]).toEqual({ mainFileName: addInfo.cellmlFileName })
  })

  describe('to CUFLynx, with the workflow an imported study carries', () => {
    /** Exports a model CA can't take, as it has a module named `global`, from a study whose workflow has the target. */
    async function exportStudy(target, modelChanged) {
      nodes.value[0].data.name = 'global'
      const file = (location, content) => ({ location, format: 'application/json', payload: new TextEncoder().encode(JSON.stringify(content)) })
      useOmexStore().setArchive({
        cellmlFileName: 'flat.cellml',
        extras: [
          file('flat_cuflynx_study.json', { study_name: 'flat', model: 'flat.cellml', workflow: 'workflow/w.json' }),
          file('workflow/w.json', { target }),
        ],
      })
      const { exportMenuItems, currentExportMode } = setup(modelChanged)
      await menuItem(exportMenuItems, 'CUFLynx').command()
      return currentExportMode.value.action('model')
    }

    it('leaves a workflow that targets a plain CellML model as it came when the model is unchanged', async () => {
      await exportStudy({ cellml_model_path: 'inputs/_target/flat.cellml' })
      expect(caExportBuild).not.toHaveBeenCalled()
      expect(generateOmexArchive.mock.calls.at(-1)[3].extraFiles).toEqual([])
    })

    it("writes a changed model, flattened, over the workflow's copy, without exporting it to CA", async () => {
      buildModularModel.mockResolvedValueOnce({ main: '<main/>', flat: '<flat/>', files: [], sidecars: [], warnings: [] })
      await exportStudy({ cellml_model_path: 'inputs/_target/flat.cellml' }, true)
      expect(generateOmexArchive.mock.calls.at(-1)[3].extraFiles).toEqual([
        { location: 'workflow/inputs/_target/flat.cellml', format: 'http://identifiers.org/combine.specifications/cellml', text: '<flat/>' },
      ])
      expect(notify.warning).not.toHaveBeenCalled()
    })

    it("leaves the workflow's copy, with a warning, when a parameters file goes with it", async () => {
      await exportStudy({ cellml_model_path: 'inputs/_target/flat.cellml', parameters: 'values.json' }, true)
      expect(notify.warning).toHaveBeenCalledWith(expect.objectContaining({ message: expect.stringContaining('values.json') }))
      expect(generateOmexArchive.mock.calls.at(-1)[3].extraFiles).toEqual([])
    })

    it.each([[undefined], ['values.json']])(
      "adds nothing, and warns of nothing, when the target is the study's model, its parameters file %s",
      async (parameters) => {
        await exportStudy({ cellml_model_path: '../flat.cellml', parameters }, true)
        expect(generateOmexArchive.mock.calls.at(-1)[3].extraFiles).toEqual([])
        expect(notify.warning).not.toHaveBeenCalled()
      }
    )

    it('stops when a workflow that targets a module array can’t be brought up to date', async () => {
      caExportBuild.mockRejectedValueOnce(new Error('rename: global'))
      await expect(exportStudy({ module_array: 'array.json', parameters: 'parameters.json' })).rejects.toThrow('rename: global')
    })
  })

  it('exports the CellML as a zip of the modular model', async () => {
    const { currentExportMode, exportMenuItems } = setup()
    await menuItem(exportMenuItems, 'CellML').command()
    expect(currentExportMode.value.suffix).toBe('.zip')
    const blob = await currentExportMode.value.action('model')
    expect(await blob.text()).toBe('zip')
    expect(buildModularModel.mock.calls.at(-1)[0]).toHaveLength(3)
  })
})

describe('useImportExportSend import options', () => {
  beforeEach(() => setActivePinia(createPinia()))

  /** The import menu's labels. */
  const importLabels = () =>
    useImportExportSend({
      nodes: ref([]),
      edges: ref([]),
      importDialogVisible: ref(false),
      exportDialogVisible: ref(false),
      currentImportConfig: ref(null),
      onExportConfirm: vi.fn(),
      hasModelChanged: ref(false),
      snapshotFlowState: vi.fn(),
      selectedNodeIds: ref([]),
    }).importMenuItems.value.map((item) => item.label)

  it('offers CellDL diagrams in builds that can convert them', () => {
    expect(importLabels()).toContain('CellDL Diagram')
    expect(importLabels()).toContain('CellML File')
  })

  it('offers module annotations next to the archive import', () => {
    const labels = importLabels()
    expect(labels.indexOf('Module Annotations')).toBe(labels.indexOf('COMBINE Archive') - 1)
  })

  it('leaves CellDL diagrams out of builds that can not, such as Electron', () => {
    getModuleFormat.mockReturnValueOnce({ id: 'celldl', isAvailable: false })
    expect(importLabels()).not.toContain('CellDL Diagram')
  })
})
