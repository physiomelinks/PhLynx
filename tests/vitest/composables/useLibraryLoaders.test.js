import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const worker = vi.hoisted(() => ({ process: vi.fn() }))
vi.mock('../../../src/services/libcellml/cellmlImport', () => ({ processCellMLDataInBackground: worker.process }))
vi.mock('../../../src/utils/notify', () => {
  const notify = vi.fn()
  Object.assign(notify, { success: vi.fn(), info: vi.fn(), warning: vi.fn(), error: vi.fn() })
  return { notify }
})

import { useLibraryLoaders } from '../../../src/composables/useLibraryLoaders.js'
import { useBioPiecesStore } from '../../../src/stores/bioPiecesStore'
import { useLibraryStore } from '../../../src/stores/libraryStore'
import { useNodeThemeStore } from '../../../src/stores/nodeThemeStore'
import { notify } from '../../../src/utils/notify'

const variable = (name, value = '1') => ({ name, units: 'm', value, type: 'constant' })

function setUp({ nodes = [], library } = {}) {
  const libraryStore = library ?? {
    availableMath: new Map(),
    availableModules: new Map(),
    addMathFile: vi.fn(),
    addUnitsFile: vi.fn(),
    addConfigFile: vi.fn(() => 2),
    rebuiltInOtherNamespaces: vi.fn(() => []),
    assignGlobalConstant: vi.fn(),
    getGlobalConstant: vi.fn(),
    setMathSource: vi.fn(),
    addMath: vi.fn(),
    setModuleAnnotations: vi.fn(),
  }
  const historyStore = { startBatch: vi.fn(), endBatch: vi.fn(), addCommand: vi.fn() }
  const sessionMetadataStore = { lastSaveName: 'before', setLastSaveName: vi.fn() }
  const defaultParametersStore = { takeRecentLinks: vi.fn(() => []) }
  const diagram = { nodes: ref(nodes), addNodes: vi.fn(), addEdges: vi.fn(), clearWorkspace: vi.fn() }
  const parameters = {
    retryCsvAsModule: vi.fn((content) => content),
    importParameterFile: vi.fn(async (file, fileName) => ({ fileName, ok: true, count: 1 })),
    applyLinkedSets: vi.fn(),
  }
  const trackEvent = vi.fn()
  const loaders = useLibraryLoaders({
    stores: { libraryStore, historyStore, sessionMetadataStore, defaultParametersStore },
    diagram,
    parameters,
    trackEvent,
  })
  return { ...loaders, libraryStore, historyStore, sessionMetadataStore, diagram, parameters, trackEvent }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('useLibraryLoaders', () => {
  it('registers a CellML file’s math and units, and says so', async () => {
    worker.process.mockResolvedValue({ type: 'success', components: [{}, {}], units: { count: 1, model: 'units' } })
    const { loadCellMLData, libraryStore, trackEvent } = setUp()
    const result = await loadCellMLData('<model/>', 'a.cellml', { replaceUnits: false })
    expect(result).toEqual({ ok: true, componentCount: 2, unitsCount: 1 })
    expect(libraryStore.addMathFile).toHaveBeenCalledWith('a.cellml', [{}, {}])
    expect(libraryStore.addUnitsFile).toHaveBeenCalledWith(
      { componentFile: 'a.cellml', model: 'units' },
      { replace: false },
    )
    expect(trackEvent).toHaveBeenCalledOnce()
    expect(notify.success).toHaveBeenCalledOnce()
  })

  it('reports a CellML file with issues, quietly when asked', async () => {
    worker.process.mockResolvedValue({ type: 'error', issues: ['x'] })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { loadCellMLData, libraryStore, trackEvent } = setUp()
    const result = await loadCellMLData('<model/>', 'a.cellml', { notify: false, trackEvents: false })
    expect(result).toEqual({ ok: false, componentCount: 0, unitsCount: 0 })
    expect(libraryStore.addMathFile).not.toHaveBeenCalled()
    expect(trackEvent).not.toHaveBeenCalled()
    expect(notify.error).not.toHaveBeenCalled()
  })

  it('puts parameter rows on the instances they name and the globals they set', async () => {
    const node = { id: 'n1', data: { name: 'heart', variables: [variable('V'), { ...variable('R'), type: 'global_constant' }] } }
    const { loadParameterRows, libraryStore } = setUp({ nodes: [node] })
    const rows = [
      { variable_name: 'V_heart', units: 'm', value: '5', data_reference: '' },
      { variable_name: 'R ', units: 'm', value: '7', data_reference: 'ref' },
    ]
    const result = await loadParameterRows(rows, 'p.csv')
    expect(node.data.variables[0].value).toBe('5')
    expect(libraryStore.assignGlobalConstant).toHaveBeenCalledWith('R', '7', 'm', 'ref', true)
    expect(result).toEqual({ ok: true, count: 2 })
  })

  it('loads a CSV’s rows as rows, and anything else as a parameter file', async () => {
    const { loadParametersData, parameters } = setUp()
    expect(await loadParametersData({ rows: [] }, 'p.csv', { notify: false })).toEqual({
      fileName: 'p.csv',
      ok: false,
      count: 0,
    })
    expect(parameters.importParameterFile).not.toHaveBeenCalled()
    const file = { kind: 'module' }
    const result = await loadParametersData(file, 'set.json', { notify: false, namespace: 'ns' })
    expect(parameters.importParameterFile).toHaveBeenCalledWith(file, 'set.json', { record: true, namespace: 'ns' })
    expect(result).toEqual({ fileName: 'set.json', ok: true, count: 1 })
  })

  it('adds configurations to the namespace given', async () => {
    const { loadConfigData, libraryStore } = setUp()
    expect(await loadConfigData([{}], 'c.json', { replace: true, namespace: 'ns' })).toEqual({ ok: true, count: 2 })
    expect(libraryStore.addConfigFile).toHaveBeenCalledWith('c.json', [{}], { replace: true, namespace: 'ns' })
    await loadConfigData([{}], 'd.json')
    expect(libraryStore.addConfigFile).toHaveBeenLastCalledWith('d.json', [{}], { replace: false })
  })

  describe('with a flow snapshot whose math differs from the library’s', () => {
    const mathOf = (value) =>
      `<model xmlns="http://www.cellml.org/cellml/2.0#" name="m"><component name="pump"><variable name="${value}" units="second"/></component></model>`
    const mathRef = 'study/pump.cellml:pump'

    /** Loads an edited instance on its own config `pump:p1` over a library holding the original math. */
    async function loadEdited({ hasConfig = true, dataOverrides = {}, ...options }) {
      setActivePinia(createPinia())
      const library = useLibraryStore()
      library.addMath(mathRef, mathOf('original'))
      library.addMath('study/pump_p1.cellml:pump', mathOf('edited'))
      library.addModule({ moduleRef: 'pump:v1:study', mathRef, ports: [], variables: [] })
      if (hasConfig) {
        library.addModule({
          moduleRef: 'pump:p1:study',
          mathRef: 'study/pump_p1.cellml:pump',
          ports: [],
          variables: [],
          defaultParameterisation: 'default',
        })
      }
      const data = {
        name: 'p1',
        mathRef,
        moduleRef: 'pump:p1',
        mathHash: 'h',
        variables: [variable('V', '7')],
        ports: [{ _uid: 'u', label: 'flow', type: 'exit_ports', variables: ['V'] }],
        handles: [],
        ...dataOverrides,
      }
      const snapshot = {
        mathLibrary: { h: mathOf('edited') },
        nodeData: [{ id: 'n1', type: 'instance', position: { x: 0, y: 0 }, data }],
        edges: [],
      }
      await setUp({ library }).loadFlowSnapshot('a.omex', snapshot, {}, { notify: false, ...options })
      return library
    }

    it('keeps the edit of a study’s module, and the config the instance made for it', async () => {
      const library = await loadEdited({ studyNamespace: 'study' })
      expect(library.availableMath.get(mathRef)).toBe(mathOf('edited'))
      expect(library.availableModules.get('pump:p1')).toMatchObject({ mathRef, defaultParameterisation: 'default' })
      expect(notify.warning).not.toHaveBeenCalled()
    })

    it.each([undefined, 'other'])('uses the library’s math outside the study’s namespace (%s)', async (studyNamespace) => {
      const library = await loadEdited({ studyNamespace })
      expect(library.availableMath.get(mathRef)).toBe(mathOf('original'))
      expect(library.availableModules.get('pump:p1')).not.toHaveProperty('defaultParameterisation')
      expect(notify.warning).toHaveBeenCalledWith(expect.objectContaining({ title: 'Math Mismatch' }))
    })

    it.each([undefined, 'study'])('builds a config nothing holds from its instance (study: %s)', async (studyNamespace) => {
      const library = await loadEdited({ hasConfig: false, studyNamespace })
      expect(library.availableModules.get('pump:p1')).toEqual({
        moduleRef: 'pump:p1',
        mathRef,
        ports: [{ label: 'flow', type: 'exit_ports', variables: ['V'] }],
        variables: [expect.objectContaining({ name: 'V', value: '7', units: 'm', type: 'constant' })],
        source: { kind: 'instance', nodeId: 'n1' },
        isRebuilt: true,
      })
      expect(notify.warning).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Modules Rebuilt', message: expect.stringContaining('1 module, rebuilt from the instances: pump:p1 in "study".') }),
      )
    })

    it('builds a missing module that isn’t the instance’s own as no one’s', async () => {
      const library = await loadEdited({ hasConfig: false, dataOverrides: { moduleRef: 'pump:v2:lost' } })
      expect(library.availableModules.get('pump:v2:lost')).not.toHaveProperty('source')
    })

    it('gives way to the module’s real config when that is imported', async () => {
      const library = await loadEdited({ hasConfig: false, dataOverrides: { moduleRef: 'pump:v2:study' } })
      const config = {
        module_type: 'pump',
        module_subtype: 'v2',
        component_file: 'pump.cellml',
        component_type: 'pump',
        variables_and_units: [['V', 'm', 'access', 'constant']],
        licence: 'CC0-1.0',
      }
      const incoming = { configFiles: [{ key: 'study/c.json', configs: [config], namespace: 'study' }] }
      expect(await library.findClashes(incoming)).toEqual([])
      expect(library.addConfigFile('c.json', [config], { namespace: 'study' })).toBe(1)
      const module = library.availableModules.get('pump:v2:study')
      expect(module.configExtras).toMatchObject({ licence: 'CC0-1.0' })
      expect(module).not.toHaveProperty('isRebuilt')
      expect(library.addConfigFile('c.json', [config], { namespace: 'study' })).toBe(0)
    })

    const realConfig = {
      module_type: 'pump',
      module_subtype: 'p1',
      component_file: 'pump.cellml',
      component_type: 'pump',
      variables_and_units: [['V', 'm', 'access', 'constant']],
      licence: 'CC0-1.0',
    }

    it('gives way to its real config in the study’s namespace, which holds its math', async () => {
      const library = await loadEdited({ hasConfig: false })
      library.addModule({ moduleRef: 'pump:v1', mathRef, ports: [], variables: [], isRebuilt: true })
      library.addMath('pump.cellml:pump', mathOf('original'))
      library.addModule({ moduleRef: 'pump:p1:other', mathRef: 'pump.cellml:pump', ports: [], variables: [], isRebuilt: true })
      expect(library.addConfigFile('c.json', [realConfig], { namespace: 'study' })).toBe(1)
      for (const moduleRef of ['pump:p1', 'pump:p1:study']) {
        const module = library.availableModules.get(moduleRef)
        expect(module).toMatchObject({ moduleRef, mathRef, configExtras: { licence: 'CC0-1.0' } })
        expect(module).not.toHaveProperty('isRebuilt')
      }
      for (const moduleRef of ['pump:v1', 'pump:p1:other']) {
        expect(library.availableModules.get(moduleRef)).toMatchObject({ isRebuilt: true })
      }
      expect(library.addConfigFile('c.json', [realConfig], { namespace: 'study' })).toBe(0)
    })

    it('gives way to its real config after an export, with the study’s copy of it', async () => {
      const { library } = await reopen('pump:p1')
      const configs = [{ ...realConfig, variables_and_units: [['V', 'm', 'access', 'variable']] }]
      expect(await library.findClashes({ configFiles: [{ key: 'study/c.json', configs }] })).toEqual([])
      expect(library.addConfigFile('c.json', configs, { namespace: 'study' })).toBe(1)
      for (const moduleRef of ['pump:p1', 'pump:p1:study']) {
        const module = library.availableModules.get(moduleRef)
        expect(module.configExtras).toMatchObject({ licence: 'CC0-1.0' })
        expect(module).not.toHaveProperty('isRebuilt')
      }
    })

    describe('when its config is imported into another namespace', () => {
      const notReplaced = (name) =>
        expect.objectContaining({ title: 'Rebuilt Modules Not Replaced', message: expect.stringContaining(`: ${name}.`) })

      it.each([
        ['pump:p1', 'study', 'study', 'other', 'pump:p1 in "study"'],
        ['pump:p1', null, null, 'study', 'pump:p1 in "(no namespace)"'],
        ['pump:v2:study', null, 'study', '', 'pump:v2 in "study"'],
      ])('says where %s’s goes (study: %s)', async (moduleRef, studyNamespace, mathNamespace, wrong, name) => {
        const mathRefUsed = mathNamespace ? mathRef : 'pump.cellml:pump'
        const library = await loadEdited({
          hasConfig: false,
          studyNamespace,
          dataOverrides: { moduleRef, mathRef: mathRefUsed },
        })
        for (const file of ['pump.cellml', 'other/pump.cellml']) library.addMath(`${file}:pump`, mathOf('original'))
        notify.warning.mockClear()
        const config = { ...realConfig, module_subtype: moduleRef.split(':')[1] }
        const { loadConfigData } = setUp({ library, nodes: [{ data: { moduleRef } }] })

        await loadConfigData([config], 'c.json', { namespace: wrong })
        expect(notify.warning).toHaveBeenCalledExactlyOnceWith(notReplaced(name))
        // The second import into it adds nothing, and still says where.
        notify.warning.mockClear()
        expect(await loadConfigData([config], 'c.json', { namespace: wrong, notify: false })).toMatchObject({ count: 0 })
        expect(notify.warning).toHaveBeenCalledExactlyOnceWith(notReplaced(name))
        expect(notify.info).not.toHaveBeenCalled()

        notify.warning.mockClear()
        expect(await loadConfigData([config], 'c.json', { namespace: mathNamespace ?? '' })).toMatchObject({ count: 1 })
        expect(library.availableModules.get(moduleRef)).not.toHaveProperty('isRebuilt')
        expect(notify.warning).not.toHaveBeenCalled()
      })

      it.each([
        [['pump:p1', 'pump:p1:study'], 'once for both when instances use both'],
        [['pump:p1'], 'once when an instance uses only the module'],
      ])('names %j %s', async (refs) => {
        const { library } = await reopen('pump:p1')
        library.addMath('other/pump.cellml:pump', mathOf('original'))
        const nodes = refs.map((moduleRef) => ({ data: { moduleRef } }))
        await setUp({ library, nodes }).loadConfigData([realConfig], 'c.json', { namespace: 'other' })
        expect(notify.warning).toHaveBeenCalledExactlyOnceWith(notReplaced('pump:p1 in "study"'))
      })

      it('says nothing of a study’s copy no instance uses', async () => {
        const { library } = await reopen('pump:p1')
        library.addMath('pump.cellml:pump', mathOf('original'))
        const nodes = [{ data: { moduleRef: 'pump:p1' } }]
        await setUp({ library, nodes }).loadConfigData([realConfig], 'c.json', { namespace: '' })
        expect(library.availableModules.get('pump:p1:study')).toMatchObject({ isRebuilt: true })
        expect(notify.warning).not.toHaveBeenCalled()
      })

      it.each([
        ['another subtype', { module_subtype: 'v9' }],
        ['other math', { component_file: 'valve.cellml' }],
        ['no file', { component_file: undefined }],
      ])('says nothing for a config of %s', async (_, change) => {
        const library = await loadEdited({ hasConfig: false })
        notify.warning.mockClear()
        const nodes = [{ data: { moduleRef: 'pump:p1' } }]
        await setUp({ library, nodes }).loadConfigData([{ ...realConfig, ...change }], 'c.json', { namespace: 'other' })
        expect(notify.warning).not.toHaveBeenCalled()
      })
    })

    it('says nothing was loaded from a config file that isn’t a list', async () => {
      const library = await loadEdited({ hasConfig: false })
      expect(await setUp({ library }).loadConfigData({}, 'c.json', { namespace: 'other' })).toEqual({ ok: false, count: 0 })
      expect(notify.info).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Configurations Not Loaded' }))
    })

    it('stays rebuilt when a study’s own configs load', async () => {
      const library = await loadEdited({ hasConfig: false })
      library.addConfigFile('c.json', [realConfig], { namespace: 'study', replace: true, replaceRebuilt: false })
      expect(library.availableModules.get('pump:p1')).toMatchObject({ isRebuilt: true })
    })

    it('gives way to the module of a study opened later', async () => {
      const library = await loadEdited({ hasConfig: false })
      const study = { moduleRef: 'pump:p1:study', mathRef, ports: [], variables: [], defaultParameterisation: 'default' }
      library.addModule(study)
      const data = { name: 'p1', mathRef, moduleRef: 'pump:p1', variables: [], ports: [], handles: [] }
      const snapshot = { nodeData: [{ id: 'n2', type: 'instance', position: { x: 0, y: 0 }, data }], edges: [] }
      await setUp({ library }).loadFlowSnapshot('b.omex', snapshot, {}, { notify: false, studyNamespace: 'study' })
      expect(library.availableModules.get('pump:p1')).toMatchObject({ defaultParameterisation: 'default' })
      expect(library.availableModules.get('pump:p1')).not.toHaveProperty('isRebuilt')
    })

    /** Reopens an export of an instance on `moduleRef`, rebuilt before, whose study library holds the config written. */
    async function reopen(moduleRef, config = {}) {
      setActivePinia(createPinia())
      const library = useLibraryStore()
      library.addMath(mathRef, mathOf('original'))
      const entry = {
        module_type: 'pump',
        module_subtype: moduleRef.split(':')[1],
        module_format: 'cellml',
        component_file: 'pump.cellml',
        component_type: 'pump',
        variables_and_units: [['V', 'm', 'access', 'constant']],
      }
      library.addConfigFile('study.json', [{ ...entry, ...config }], { namespace: 'study' })
      const node = (id) => ({
        id,
        type: 'instance',
        position: { x: 0, y: 0 },
        data: { name: id, mathRef, moduleRef, variables: [], ports: [], handles: [] },
      })
      const snapshot = { nodeData: [node('p2'), node('p1')], edges: [], rebuiltModules: [moduleRef] }
      await setUp({ library }).loadFlowSnapshot('a.omex', snapshot, {}, { notify: false, studyNamespace: 'study' })
      return { library, entry }
    }

    it.each([
      ['pump:p1', null],
      ['pump:v2:study', 'pump:v2 in "study"'],
    ])('still marks %s as rebuilt after an export (warns: %s)', async (moduleRef, named) => {
      const { library, entry } = await reopen(moduleRef)
      expect(library.availableModules.get(moduleRef)).toMatchObject({ isRebuilt: true })
      if (named) {
        expect(notify.warning).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ title: 'Modules Rebuilt', message: expect.stringContaining(`1 module, rebuilt from the instances: ${named}.`) }),
        )
      } else expect(notify.warning).not.toHaveBeenCalled()
      const namespace = moduleRef.split(':')[2] ?? null
      library.addMath('pump.cellml:pump', mathOf('original'))
      expect(library.addConfigFile('c.json', [{ ...entry, licence: 'CC0-1.0' }], { namespace })).toBe(1)
      const module = library.availableModules.get(moduleRef)
      expect(module.configExtras).toMatchObject({ licence: 'CC0-1.0' })
      expect(module).not.toHaveProperty('isRebuilt')
    })

    it.each(['pump:p1', 'pump:v2:study'])('takes a config with a licence as %s’s real one', async (moduleRef) => {
      const { library } = await reopen(moduleRef, { licence: 'CC0-1.0' })
      expect(library.availableModules.get(moduleRef)).not.toHaveProperty('isRebuilt')
      expect(notify.warning).not.toHaveBeenCalled()
    })

    it('leaves out a module whose math is nowhere', async () => {
      const library = await loadEdited({ dataOverrides: { mathRef: 'lost.cellml:pump', mathHash: 'none' } })
      expect(library.availableModules.has('pump:p1')).toBe(false)
    })
  })

  it('refuses a flow snapshot with no nodes or edges', async () => {
    const { loadFlowSnapshot, diagram } = setUp()
    expect(await loadFlowSnapshot('a.json', { nodeData: [] })).toBeUndefined()
    expect(notify.error).toHaveBeenCalledOnce()
    expect(diagram.clearWorkspace).not.toHaveBeenCalled()
  })

  it('replaces the diagram with a flow snapshot in one step, named after its file', async () => {
    const { loadFlowSnapshot, diagram, historyStore, sessionMetadataStore, libraryStore } = setUp()
    const snapshot = {
      nodeData: [
        {
          id: 'n1',
          type: 'instance',
          position: { x: 1, y: 2 },
          data: { name: 'heart', mathRef: 'm', moduleRef: 'mod', variables: [variable('V')], ports: [], handles: [] },
        },
      ],
      edges: [{ id: 'e1' }],
    }
    const { nodeNameToIdMap } = await loadFlowSnapshot('model.json', snapshot, { heart: [{ name: 'V', value: '9' }] })
    expect(diagram.clearWorkspace).toHaveBeenCalledWith({ recordHistory: false })
    expect(historyStore.startBatch).toHaveBeenCalledOnce()
    expect(historyStore.endBatch).toHaveBeenCalledOnce()
    const [[added]] = diagram.addNodes.mock.calls
    expect(added[0].id).toBe('n1')
    expect(added[0].data.variables[0].value).toBe('9')
    expect(diagram.addEdges).toHaveBeenCalledWith([{ id: 'e1' }])
    expect(sessionMetadataStore.setLastSaveName).toHaveBeenCalledWith('model')
    expect(nodeNameToIdMap.get('heart')).toBe('n1')
    expect(libraryStore.addMath).not.toHaveBeenCalled()
    expect(notify.success).toHaveBeenCalledOnce()
  })

  it('loads a flow snapshot without saying so when asked to be quiet, as an OMEX import does', async () => {
    const { loadFlowSnapshot, diagram } = setUp()
    const snapshot = {
      nodeData: [
        {
          id: 'n1',
          type: 'instance',
          position: { x: 0, y: 0 },
          data: { name: 'heart', mathRef: 'm', variables: [], ports: [], handles: [] },
        },
      ],
      edges: [],
    }
    await loadFlowSnapshot('model.json', snapshot, {}, { notify: false })
    expect(diagram.addNodes).toHaveBeenCalledOnce()
    expect(notify.success).not.toHaveBeenCalled()
  })

  it('loads a flow snapshot as the workspace drew it: its nodes whole, their sidecars, pieces and theme', async () => {
    setActivePinia(createPinia())
    const { loadFlowSnapshot, diagram, libraryStore } = setUp()
    const data = {
      name: 'pump',
      mathRef: 'pump.cellml:pump',
      variables: [],
      ports: [],
      handles: [],
      domainType: 'transport',
      annotationOverlay: { heldConstant: true },
      bioView: { facet: 'basolateral', order: 2 },
    }
    const snapshot = {
      nodeData: [{ id: 'n1', type: 'instance', position: { x: 0, y: 0 }, style: { width: '320px', height: '150px' }, data }],
      edges: [],
      annotations: { 'pump.cellml:pump': '@prefix x: <x#> .' },
      bioPieces: { pieces: [{ id: 'box', kind: 'compartment', label: 'Box' }] },
      nodeTheme: { id: 'shared-theme' },
    }
    await loadFlowSnapshot('model.json', snapshot, {}, { notify: false })

    const [[[added]]] = diagram.addNodes.mock.calls
    expect(added.data).toMatchObject({ domainType: 'transport', annotationOverlay: { heldConstant: true }, bioView: data.bioView })
    expect(added.style).toEqual({ width: '320px', height: '150px' })
    expect(libraryStore.setModuleAnnotations).toHaveBeenCalledWith('pump.cellml:pump', '@prefix x: <x#> .')
    expect(useBioPiecesStore().pieces.map((piece) => piece.id)).toEqual(['box'])
    expect(useNodeThemeStore().activeThemeId).toBe('shared-theme')
  })
})
