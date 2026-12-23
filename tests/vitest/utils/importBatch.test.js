import { describe, expect, it, vi } from 'vitest'

const { hoistEncapsulatedComponents, processCellMLData } = vi.hoisted(() => ({
  hoistEncapsulatedComponents: vi.fn((cellml) => ({ cellml, hoisted: [], ignoredContainment: false })),
  processCellMLData: vi.fn(),
}))
vi.mock('../../../src/services/libcellml/libcellmlClient', () => import('../helpers/inlineLibcellmlClient.js'))
vi.mock('../../../src/utils/cellml', async (importActual) => ({ ...(await importActual()), hoistEncapsulatedComponents, processCellMLData }))

import { IMPORT_KEYS } from '../../../src/utils/constants.js'
import { getImportConfig } from '../../../src/utils/import.js'
import {
  buildBatchSummary,
  buildNotAddedWarning,
  parseForRole,
  planBatchEntries,
  providesMissingModule,
  requiredCellMLFilenames,
} from '../../../src/utils/importBatch.js'

const MODULES_CSV = 'name,module_type,module_subtype,inp_instances,out_instances\nheart,heart,simple,,\n'
const PARAMETERS_CSV = 'variable_name,units,value,data_reference\nk,second,1,ref\n'
const CONFIG = [
  {
    entrance_ports: [],
    exit_ports: [],
    general_ports: [],
    module_type: 'heart',
    module_subtype: 'simple',
    module_format: 'cellml',
    component_file: 'heart.cellml',
    component_type: 'heart_simple',
  },
]

const entry = (path, text = '') => ({ file: new File([text], path.split('/').pop()), path })
const fieldFor = (key) => getImportConfig(key).fields[0]
const csvCandidates = () => [fieldFor(IMPORT_KEYS.INSTANCE_ARRAY), fieldFor(IMPORT_KEYS.PARAMETER)]
const emptyStore = { availableModules: new Map(), availableMath: new Map() }

describe('planBatchEntries', () => {
  it('gives the same order whatever order the filesystem lists files in', () => {
    const files = ['folder/parameters.csv', 'folder/b.cellml', 'folder/modules.csv', 'folder/config.json']
    const forward = planBatchEntries(files.map((path) => entry(path)))
    const backward = planBatchEntries([...files].reverse().map((path) => entry(path)))

    const paths = (plan) => plan.ordered.map((e) => e.path)
    expect(paths(forward)).toEqual(paths(backward))
    expect(paths(forward)).toEqual(['folder/b.cellml', 'folder/config.json', 'folder/modules.csv', 'folder/parameters.csv'])
  })

  it('keeps the shallowest copy of a repeated file name and reports the rest', () => {
    const { ordered, duplicates } = planBatchEntries([entry('folder/old/modules.csv'), entry('folder/modules.csv')])

    expect(ordered.map((e) => e.path)).toEqual(['folder/modules.csv'])
    expect(duplicates).toEqual([{ name: 'folder/old/modules.csv', reason: 'same name as folder/modules.csv' }])
  })
})

describe('parseForRole', () => {
  it('reads an instance array CSV as the instance array even when parameters is preferred', async () => {
    const [instanceField, parameterField] = csvCandidates()
    const result = await parseForRole(entry('a.csv', MODULES_CSV).file, [parameterField, instanceField], emptyStore)

    expect(result.key).toBe(IMPORT_KEYS.INSTANCE_ARRAY)
    expect(result.data).toHaveLength(1)
  })

  it('reads a parameters file as parameters', async () => {
    const result = await parseForRole(entry('b.csv', PARAMETERS_CSV).file, csvCandidates(), emptyStore)

    expect(result.key).toBe(IMPORT_KEYS.PARAMETER)
  })

  it('names the missing columns of a partly matching format', async () => {
    const text = 'name,module_type,module_subtype,inp_instances\nheart,heart,simple,\n'
    const result = await parseForRole(entry('modules.csv', text).file, csvCandidates(), emptyStore)

    expect(result.skip).toBeUndefined()
    expect(result.error).toContain('Missing columns: out_instances')
  })

  it('reads a parameters JSON as parameters and a config JSON as a config, whichever is tried first', async () => {
    const roles = [IMPORT_KEYS.INSTANCE_ARRAY, IMPORT_KEYS.MODULE_CONFIG, IMPORT_KEYS.PARAMETER].map(fieldFor)
    const parameters = '{"schema_version": 1, "k": {"value": 1.0, "units": "second", "data_reference": "ref"}}'

    const asParameters = await parseForRole(entry('k_parameters.json', parameters).file, roles, emptyStore)
    expect(asParameters.key).toBe(IMPORT_KEYS.PARAMETER)
    expect(asParameters.data).toMatchObject({ kind: 'module', ref: 'k' })
    expect(asParameters.data.values.get('k').value).toBe('1.0')

    const reversed = [...roles].reverse()
    const asConfig = await parseForRole(entry('config.json', JSON.stringify(CONFIG)).file, reversed, emptyStore)
    expect(asConfig.key).toBe(IMPORT_KEYS.MODULE_CONFIG)
  })

  it('reads a module array JSON as the instance array, and a config JSON as a config, whichever is tried first', async () => {
    const roles = [IMPORT_KEYS.INSTANCE_ARRAY, IMPORT_KEYS.MODULE_CONFIG, IMPORT_KEYS.PARAMETER].map(fieldFor)
    const array = '[{"name": "heart", "module_type": "heart", "module_subtype": "simple", "inp_instances": [], "out_instances": []}]'

    for (const order of [roles, [...roles].reverse()]) {
      const asArray = await parseForRole(entry('heart_module_array.json', array).file, order, emptyStore)
      expect(asArray.key).toBe(IMPORT_KEYS.INSTANCE_ARRAY)
      expect(asArray.data).toEqual([{ name: 'heart', module_type: 'heart', module_subtype: 'simple', inp_instances: '', out_instances: '' }])
      const asConfig = await parseForRole(entry('config.json', JSON.stringify(CONFIG)).file, order, emptyStore)
      expect(asConfig.key).toBe(IMPORT_KEYS.MODULE_CONFIG)
    }
  })

  it('keeps a <variable>_<instance> CSV\'s rows', async () => {
    const result = await parseForRole(entry('b.csv', PARAMETERS_CSV).file, csvCandidates(), emptyStore)

    expect(result.data).toMatchObject({ kind: 'model', rows: [{ variable_name: 'k', value: '1' }] })
  })

  it('skips a file that shares nothing with any format', async () => {
    const result = await parseForRole(entry('results.csv', 'time,pressure\n0,1\n').file, csvCandidates(), emptyStore)

    expect(result).toEqual({ error: 'not a recognised import file', skip: true })
  })

  it('explains malformed JSON', async () => {
    const result = await parseForRole(entry('config.json', '[{').file, [fieldFor(IMPORT_KEYS.MODULE_CONFIG)])

    expect(result.error).toMatch(/^not valid JSON/)
  })

  it('reads a module configuration', async () => {
    const result = await parseForRole(entry('config.json', JSON.stringify(CONFIG)).file, [
      fieldFor(IMPORT_KEYS.MODULE_CONFIG),
    ])

    expect(result.key).toBe(IMPORT_KEYS.MODULE_CONFIG)
    expect(result.data).toEqual(CONFIG)
  })

  it('rejects CellML that the processor cannot read, giving its reason', async () => {
    const cellmlField = {
      key: IMPORT_KEYS.CELLML_FILE,
      accept: '.cellml, .xml',
      parser: async () => '<model/>',
      processUpload: 'cellml',
    }
    processCellMLData.mockReturnValue({ type: 'parser', issues: [{ description: 'Bad units.' }] })
    const result = await parseForRole(entry('heart.cellml').file, [cellmlField])

    expect(result.error).toBe('Invalid CellML: Bad units.')
  })

  it('reads CellML with its encapsulated components hoisted, keeping the file as given', async () => {
    const cellmlField = {
      key: IMPORT_KEYS.CELLML_FILE,
      accept: '.cellml, .xml',
      parser: async () => '<model/>',
      processUpload: 'cellml',
    }
    hoistEncapsulatedComponents.mockReturnValueOnce({ cellml: '<hoisted/>', hoisted: ['child'], ignoredContainment: false })
    processCellMLData.mockReturnValue({ type: 'success', components: [{ name: 'child' }] })
    const result = await parseForRole(entry('heart.cellml').file, [cellmlField])

    expect(processCellMLData).toHaveBeenCalledWith('<hoisted/>')
    expect(result).toMatchObject({ key: IMPORT_KEYS.CELLML_FILE, data: '<model/>', components: [{ name: 'child' }] })
  })

  it('returns the units a CellML file defines, for the dialog to register', async () => {
    const cellmlField = { key: IMPORT_KEYS.CELLML_FILE, accept: '.cellml', parser: async () => '<model/>', processUpload: 'cellml' }
    const units = { count: 1, model: '<model><units name="u"/></model>' }
    processCellMLData.mockReturnValue({ type: 'success', components: [{ name: 'm' }], units })
    const result = await parseForRole(entry('m.cellml').file, [cellmlField])

    expect(result.units).toEqual(units)
  })

  it('drops imported units it cannot find in the batch and reports them', async () => {
    const withImport =
      '<model xmlns="http://www.cellml.org/cellml/2.0#" xmlns:xlink="http://www.w3.org/1999/xlink" name="NCX">' +
      '<import xlink:href="../units/units.cellml"><units name="fA" units_ref="fA"/></import>' +
      '<component name="NCX"/></model>'
    const cellmlField = {
      key: IMPORT_KEYS.CELLML_FILE,
      accept: '.cellml, .xml',
      parser: async () => withImport,
      processUpload: 'cellml',
    }
    processCellMLData.mockReturnValue({ type: 'success', components: [{ name: 'NCX' }] })
    const result = await parseForRole(entry('repo/math/NCX.cellml').file, [cellmlField], null, { path: 'repo/math/NCX.cellml' })

    expect(result.data).not.toContain('<import')
    expect(result.data).toContain('<component name="NCX"')
    expect(result.importIssues).toEqual(['units fA from ../units/units.cellml: file not found'])
  })

  it('rejects configs that cannot be normalised', async () => {
    const broken = JSON.stringify([{ ...CONFIG[0], variables_and_units: null }])
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = await parseForRole(entry('config.json', broken).file, [
      { ...fieldFor(IMPORT_KEYS.MODULE_CONFIG), processUpload: 'config' },
    ])

    expect(result.key).toBeUndefined()
    expect(result.error).toBeTruthy()
  })

  it("refuses a config whose multi_port CA refuses, with CA's message", async () => {
    const port = { port_type: 'vessel_port', variables: ['q', 'p'], multi_port: ['multiply'] }
    const result = await parseForRole(entry('config.json', JSON.stringify([{ ...CONFIG[0], general_ports: [port] }])).file, [
      { ...fieldFor(IMPORT_KEYS.MODULE_CONFIG), processUpload: 'config' },
    ])

    expect(result.key).toBeUndefined()
    expect(result.error).toContain(
      'module config entry (heart, simple): port "vessel_port" has a list-form multi_port ["multiply"] of length 1, but 2 variables ["q","p"]. The list must have one entry per port variable.'
    )
  })

  it('skips files that no candidate accepts', async () => {
    const result = await parseForRole(entry('archive.omex').file, csvCandidates())

    expect(result).toEqual({ error: 'not a supported file type here', skip: true })
  })
})

describe('readiness helpers', () => {
  const status = {
    resourcesAreLoaded: false,
    missingResources: { modules: new Set(['heart:simple']), math: new Set(['heart.cellml:heart_simple']) },
  }

  it('lists required CellML file names', () => {
    expect([...requiredCellMLFilenames(status)]).toEqual(['heart.cellml'])
  })

  it('detects configs that supply a missing module', () => {
    expect(providesMissingModule(CONFIG, status)).toBe(true)
    expect(providesMissingModule([{ ...CONFIG[0], module_subtype: 'other' }], status)).toBe(false)
  })
})

describe('buildBatchSummary', () => {
  const base = {
    placed: [{ name: 'modules.csv', key: IMPORT_KEYS.INSTANCE_ARRAY }],
    failed: [],
    skipped: [],
    isInstanceArrayImport: true,
    hasInstanceArray: true,
    readiness: { resourcesAreLoaded: true, missingResources: { modules: new Set(), math: new Set() } },
  }

  it('reports success when everything is ready', () => {
    const summary = buildBatchSummary(base)

    expect(summary).toMatchObject({ type: 'success', title: 'Ready to Import', duration: 3000 })
  })

  it('warns about imports that could not be resolved, per file', () => {
    const summary = buildBatchSummary({
      ...base,
      importIssues: [{ name: 'NCX.cellml', issues: ['units fA from ../units/u.cellml: file not found'] }],
    })

    expect(summary).toMatchObject({ type: 'warning', title: 'Some Imports Not Resolved' })
    expect(summary.message).toContain('Unresolved in NCX.cellml: units fA from ../units/u.cellml: file not found')
  })

  it('lists what is still missing', () => {
    const summary = buildBatchSummary({
      ...base,
      readiness: {
        resourcesAreLoaded: false,
        missingResources: { modules: new Set(['heart:simple']), math: new Set() },
      },
    })

    expect(summary.type).toBe('warning')
    expect(summary.message).toContain('Missing configurations for: heart:simple')
  })

  it('never claims readiness without an instance array', () => {
    const summary = buildBatchSummary({ ...base, hasInstanceArray: false, readiness: null })

    expect(summary.title).toBe('Instance Array Needed')
    expect(summary.message).not.toContain('Ready')
  })

  it('groups reasons, caps lists and escapes names', () => {
    const skipped = Array.from({ length: 7 }, (_, i) => ({ name: `<b>${i}</b>.omex`, reason: 'unsupported' }))
    const summary = buildBatchSummary({ ...base, skipped, failed: [{ name: 'x.json', reason: 'not valid JSON' }] })

    expect(summary.type).toBe('warning')
    expect(summary.message).toContain('Not added: x.json — not valid JSON')
    expect(summary.message).toContain('…and 2 more — unsupported')
    expect(summary.message).toContain('&lt;b&gt;0&lt;/b&gt;.omex')
  })

  it('reports an error when nothing was added', () => {
    const summary = buildBatchSummary({ ...base, placed: [], skipped: [{ name: 'a.omex', reason: 'unsupported' }] })

    expect(summary).toMatchObject({ type: 'error', title: 'Nothing Added', duration: 6000 })
  })

  it('includes files added from the connected folder', () => {
    const summary = buildBatchSummary({ ...base, autoFill: { count: 2, folderName: 'models' } })

    expect(summary.message).toContain('Added 1 file and 2 files from connected folder "models".')
  })
})

describe('buildNotAddedWarning', () => {
  it('names every file the dialog could not add, with why, or nothing', () => {
    expect(buildNotAddedWarning(new Map())).toBeNull()
    const warning = buildNotAddedWarning(
      new Map([
        ['a.ttl', 'No single annotated component'],
        ['b.ttl', 'No single annotated component'],
        ['c.ttl', 'Invalid Turtle: x'],
      ])
    )
    // Built as HTML with its names escaped, so notify must not escape it again.
    expect(warning).toMatchObject({ type: 'warning', title: 'Files Not Imported', html: true })
    expect(warning.message).toContain('a.ttl')
    expect(warning.message).toContain('b.ttl')
    expect(warning.message).toContain('c.ttl — Invalid Turtle: x')
  })
})
