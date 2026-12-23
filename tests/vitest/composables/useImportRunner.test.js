import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

const mocks = vi.hoisted(() => ({
  planNamespaceImport: vi.fn(),
  configNamespace: vi.fn(),
  extractOmexArchive: vi.fn(),
  importOmexFile: vi.fn(),
}))
vi.mock('../../../src/services/import/namespaceImport', () => ({
  planNamespaceImport: mocks.planNamespaceImport,
  configNamespace: mocks.configNamespace,
}))
vi.mock('../../../src/services/import/omex', () => ({
  extractOmexArchive: mocks.extractOmexArchive,
  importOmexFile: mocks.importOmexFile,
}))
vi.mock('../../../src/utils/notify', () => ({
  notify: { success: vi.fn(), info: vi.fn(), warning: vi.fn(), error: vi.fn() },
}))

import { useImportRunner } from '../../../src/composables/useImportRunner.js'
import { IMPORT_KEYS } from '../../../src/utils/constants'
import { notify } from '../../../src/utils/notify'

function setUp({ mode, libraryReady = Promise.resolve() } = {}) {
  const calls = []
  const loaders = {
    loadParametersData: vi.fn(async (payload, fileName, options) => {
      calls.push(['parameters', fileName, options])
      return { fileName, ok: true, count: 1 }
    }),
    loadParameterRows: vi.fn(async () => ({ ok: true, count: 2 })),
    loadConfigData: vi.fn(async () => ({ ok: true, count: 1 })),
    notifyParametersReport: vi.fn(),
    processImportedOmexArchive: vi.fn(async () => '1 connection now uses annotation ports.'),
  }
  const files = {
    loadFromInstanceArray: vi.fn(async () => calls.push(['instances'])),
    loadCellMLFiles: vi.fn(),
    loadCelldlFiles: vi.fn(),
    importSidecars: vi.fn(),
  }
  const parameters = {
    retryCsvAsModule: vi.fn((content) => content),
    importParameterFiles: vi.fn(async (sets) => sets.map(({ fileName }) => ({ fileName, ok: true, count: 3 }))),
    holdLinkReports: vi.fn((run) => run()),
  }
  const namespaces = { libraryStore: {}, prompt: vi.fn(), choose: vi.fn() }
  const rebuildNodeEdgeIndex = vi.fn(() => calls.push(['index']))
  const { onImportConfirm } = useImportRunner({
    importMode: ref({ key: mode }),
    libraryReady,
    loaders,
    files,
    parameters,
    namespaces,
    rebuildNodeEdgeIndex,
  })
  /** Runs an import of some files by field, as the dialog confirms one. */
  const run = async (payload) => {
    const done = vi.fn()
    await onImportConfirm(payload, vi.fn(), done)
    return done
  }
  return { run, calls, loaders, files, parameters, rebuildNodeEdgeIndex }
}

const payloadOf = (key, entries) => new Map([[key, new Map(entries)]])

beforeEach(() => {
  vi.clearAllMocks()
})

describe('useImportRunner', () => {
  it('imports once the library is ready, holding the link reports, and then unlocks the dialog', async () => {
    let ready
    const libraryReady = new Promise((resolve) => (ready = resolve))
    const { run, files, parameters } = setUp({ mode: IMPORT_KEYS.CELLML_FILE, libraryReady })
    const running = run(payloadOf(IMPORT_KEYS.CELLML_FILE, [['a.cellml', { path: 'x/a.cellml', payload: '<m/>' }]]))
    await Promise.resolve()
    expect(files.loadCellMLFiles).not.toHaveBeenCalled()
    ready()
    const done = await running
    expect(parameters.holdLinkReports).toHaveBeenCalledOnce()
    expect(files.loadCellMLFiles).toHaveBeenCalledWith([{ name: 'a.cellml', path: 'x/a.cellml', content: '<m/>' }])
    expect(done).toHaveBeenCalledOnce()
  })

  it('reports an import that fails and still unlocks the dialog', async () => {
    const { run, files } = setUp({ mode: IMPORT_KEYS.CELLDL_FILE })
    files.loadCelldlFiles.mockRejectedValue(new Error('bad file'))
    const done = await run(payloadOf(IMPORT_KEYS.CELLDL_FILE, [['a.celldl', { payload: '<svg/>' }]]))
    expect(notify.error).toHaveBeenCalledWith({ title: 'Import Failed', message: 'bad file' })
    expect(done).toHaveBeenCalledOnce()
  })

  it('hands annotation files to the sidecar import', async () => {
    const { run, files } = setUp({ mode: IMPORT_KEYS.TURTLE })
    await run(payloadOf(IMPORT_KEYS.TURTLE, [['a.ttl', { payload: { text: 'x' } }]]))
    expect(files.importSidecars).toHaveBeenCalledWith([{ name: 'a.ttl', text: 'x' }])
  })

  it('builds an instance array between its parameterisations and its values by instance', async () => {
    const { run, calls, loaders } = setUp({ mode: IMPORT_KEYS.INSTANCE_ARRAY })
    const payload = new Map([
      [IMPORT_KEYS.INSTANCE_ARRAY, new Map([['lib/model.json', { payload: [{ name: 'heart' }] }]])],
      [
        IMPORT_KEYS.PARAMETER,
        new Map([
          ['values.csv', { payload: { rows: [] } }],
          ['set.json', { payload: { kind: 'module' } }],
        ]),
      ],
    ])
    await run(payload)
    expect(calls).toEqual([
      ['parameters', 'set.json', { notify: false, record: false, namespace: 'lib' }],
      ['instances'],
      ['parameters', 'values.csv', { notify: false, record: false }],
      ['index'],
    ])
    expect(loaders.notifyParametersReport).toHaveBeenCalledWith([
      { fileName: 'set.json', ok: true, count: 1 },
      { fileName: 'values.csv', ok: true, count: 1 },
    ])
    expect(notify.success).toHaveBeenCalledWith({ title: 'Import Complete', message: 'Workflow built successfully!' })
  })

  it('builds no instance array without instances', async () => {
    const { run, files } = setUp({ mode: IMPORT_KEYS.INSTANCE_ARRAY })
    await run(payloadOf(IMPORT_KEYS.INSTANCE_ARRAY, [['model.json', { payload: [] }]]))
    expect(files.loadFromInstanceArray).not.toHaveBeenCalled()
    expect(notify.warning).toHaveBeenCalledWith({ title: 'Import Aborted', message: 'No instance data provided' })
  })

  it('loads module configs into their namespaces, skipping what the plan skips, with one report for several', async () => {
    const plan = {
      isSkipped: (key) => key === 'skip.json',
      isReplaced: (key) => key === 'b.json',
      mapKey: (key) => key,
    }
    mocks.planNamespaceImport.mockResolvedValue(plan)
    mocks.configNamespace.mockImplementation(async (key) => (key === 'none.json' ? null : 'ns'))
    const { run, loaders } = setUp({ mode: IMPORT_KEYS.MODULE_CONFIG })
    const payload = new Map([
      [
        IMPORT_KEYS.MODULE_CONFIG,
        new Map([
          ['a.json', { payload: [1] }],
          ['b.json', { payload: [2] }],
          ['skip.json', { payload: [3] }],
          ['none.json', { payload: [4] }],
        ]),
      ],
      [IMPORT_KEYS.PARAMETER, new Map()],
    ])
    await run(payload)
    expect(loaders.loadConfigData.mock.calls).toEqual([
      [[1], 'a.json', { notify: false, replace: false, namespace: 'ns' }],
      [[2], 'b.json', { notify: false, replace: true, namespace: 'ns' }],
    ])
    expect(notify.success).toHaveBeenCalledWith({ title: 'Configurations Loaded', message: 'Loaded from 2 files.' })
  })

  it('loads parameter rows one file at a time and parameterisations together, reporting them once', async () => {
    const { run, loaders, parameters } = setUp({ mode: IMPORT_KEYS.PARAMETER })
    await run(
      payloadOf(IMPORT_KEYS.PARAMETER, [
        ['values.csv', { payload: { rows: ['r'] } }],
        ['set.json', { payload: { kind: 'module' } }],
      ]),
    )
    expect(loaders.loadParameterRows).toHaveBeenCalledWith(['r'], 'values.csv', { notify: false })
    expect(parameters.importParameterFiles).toHaveBeenCalledWith([{ file: { kind: 'module' }, fileName: 'set.json' }])
    expect(loaders.notifyParametersReport).toHaveBeenCalledWith([
      { fileName: 'values.csv', ok: true, count: 2 },
      { fileName: 'set.json', ok: true, count: 3 },
    ])
  })

  it('builds the workspace from an OMEX archive, saying which connections now use annotation ports', async () => {
    mocks.extractOmexArchive.mockResolvedValue({ omex: 'bytes', name: 'a.omex' })
    mocks.importOmexFile.mockResolvedValue({ files: {} })
    const { run, loaders } = setUp({ mode: IMPORT_KEYS.OMEX })
    await run(payloadOf(IMPORT_KEYS.OMEX, [['a.omex', {}]]))
    expect(loaders.processImportedOmexArchive).toHaveBeenCalledWith('bytes', { files: {} }, 'a.omex')
    expect(notify.success).toHaveBeenCalledWith({
      title: 'OMEX Import Complete',
      message: 'Workflow built successfully! 1 connection now uses annotation ports.',
    })
  })
})
