import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'

import { importOmexFile, readPreservedEntries } from '../../../../src/services/import/omex.js'
import { generateOmexArchive } from '../../../../src/services/export/omex.js'
import { useOmexStore } from '../../../../src/stores/omexStore.js'
import { readArchiveStudy, registerStudyLibrary } from '../../../../src/services/import/omexStudy.js'
import { useDefaultParametersStore } from '../../../../src/stores/defaultParametersStore.js'
import { useLibraryStore } from '../../../../src/stores/libraryStore.js'

const CELLML = 'http://identifiers.org/combine.specifications/cellml'
const MODEL = '<?xml version="1.0"?><model xmlns="http://www.cellml.org/cellml/1.1#" name="target"/>'

function config(type, subtype) {
  return [
    {
      module_type: type,
      module_subtype: subtype,
      module_format: 'cellml',
      component_file: `${type}_${subtype}_modules.cellml`,
      component_type: type,
      default_parameterisation: 'default',
      entrance_ports: [],
      exit_ports: [],
      general_ports: [],
      variables_and_units: [['k', 'per_s', 'access', 'constant']],
    },
  ]
}

/**
 * A CUFLynx study archive, as CUFLynx exports it: two modules in the module library layout, no SED-ML, no master.
 * `system` is the manifest's system block; `extra` adds files, by location, as [format, content].
 */
async function studyArchive({ system, extra = {} } = {}) {
  const zip = new JSZip()
  const files = {
    'target.cellml': [CELLML, MODEL],
    'target_cuflynx_study.json': [
      'application/json',
      { schema: 1, study_name: 'target', model: 'target.cellml', workflow: 'workflow/calibration_workflow.json', ...(system && { system }) },
    ],
    'workflow/calibration_workflow.json': [
      'application/json',
      { schema_version: 1, target: { module_array: 'inputs/_target/cell_module_array.json', parameters: 'inputs/_target/uncalibrated_parameters.json' } },
    ],
    'workflow/inputs/_target/cell_module_array.json': [
      'application/json',
      [
        { name: 'a', module_type: 'pump', module_subtype: 'v01', parameterisation: 'default', inp_instances: [], out_instances: ['b'] },
        { name: 'b', module_type: 'store', module_subtype: 'v01', parameterisation: 'default', inp_instances: ['a'], out_instances: [] },
      ],
    ],
    'workflow/inputs/_target/uncalibrated_parameters.json': [
      'application/json',
      { schema_version: 1, global: { F: { value: 96485, units: 'C_per_mol' } }, a: { k: { value: 3, units: 'per_s' } } },
    ],
  }
  for (const [type, folder] of [['pump', 'workflow/modules/cell/pump/versions/v01/'], ['store', 'workflow/modules/cell/store/versions/v01/']]) {
    files[`${folder}${type}_v01_modules_config.json`] = ['application/json', config(type, 'v01')]
    files[`${folder}${type}_v01_modules.cellml`] = [CELLML, MODEL]
    files[`${folder}${type}_v01_units.cellml`] = [CELLML, MODEL]
    files[`${folder}parameterisations/default/default_parameters.json`] = [
      'application/json',
      { schema_version: 1, k: { value: type === 'pump' ? 1 : 2, units: 'per_s' } },
    ]
  }
  Object.assign(files, extra)
  const entries = Object.entries(files)
    .map(([location, [format]]) => `<content location="./${location}" format="${format}"/>`)
    .join('')
  zip.file('manifest.xml', `<?xml version="1.0"?><omexManifest xmlns="http://identifiers.org/combine.specifications/omex-manifest">${entries}</omexManifest>`)
  for (const [location, [, content]] of Object.entries(files)) {
    zip.file(location, typeof content === 'string' ? content : JSON.stringify(content))
  }
  return zip
}

describe('CUFLynx study archives', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('finds every module config, the study and its model', async () => {
    const zip = await studyArchive()
    const result = await importOmexFile(await zip.generateAsync({ type: 'arraybuffer' }))

    expect(result.files.cellml).toBe('target.cellml')
    expect(result.files.study).toBe('target_cuflynx_study.json')
    expect(result.files.moduleConfigs).toEqual([
      'workflow/modules/cell/pump/versions/v01/pump_v01_modules_config.json',
      'workflow/modules/cell/store/versions/v01/store_v01_modules_config.json',
    ])
    // The module library's CellML goes to the library with its configs, not as loose units.
    expect(result.otherCellmls).toEqual([])
  })

  it('reads the module array, the parameters and each module folder', async () => {
    const zip = await studyArchive()
    const result = await importOmexFile(await zip.generateAsync({ type: 'arraybuffer' }))
    const study = await readArchiveStudy(zip, result.files.study, result.files.moduleConfigs)

    expect(study.namespace).toBe('target')
    expect(study.instances.map((row) => [row.name, row.out_instances])).toEqual([['a', 'b'], ['b', '']])
    expect(study.parameters.instances.get('a').get('k').value).toBe('3')
    expect(study.parameters.globals.get('F').value).toBe('96485')
    expect(study.modules[0].configKey).toBe('target/pump_v01_modules_config.json')
    expect(study.modules[0].cellmls.map((file) => file.key)).toEqual(['target/pump_v01_modules.cellml', 'target/pump_v01_units.cellml'])
    expect(study.modules[1].parameterSets[0].file.values.get('k').value).toBe('2')
    expect(study.warnings).toEqual([])
  })

  it('keeps a parameter set physiome_schemas refuses, warning of it by file', async () => {
    const location = 'workflow/modules/cell/pump/versions/v01/parameterisations/default/default_parameters.json'
    const zip = await studyArchive({
      extra: { [location]: ['application/json', { schema_version: 1, k: { value: 1, units: 'per_s', origin: 'set_by_hand' } }] },
    })
    const result = await importOmexFile(await zip.generateAsync({ type: 'arraybuffer' }))
    const study = await readArchiveStudy(zip, result.files.study, result.files.moduleConfigs)

    expect(study.modules[0].parameterSets[0].file.values.get('k').value).toBe('1')
    expect(study.warnings).toEqual([
      `${location}: doesn't follow physiome_schemas v0.1.0, so the CA export is refused until it does: k has no "reason"`,
    ])
  })

  it("refuses a module config or module array physiome_schemas refuses, naming the file and the problem", async () => {
    const configZip = await studyArchive()
    const location = 'workflow/modules/cell/store/versions/v01/store_v01_modules_config.json'
    configZip.file(location, JSON.stringify([{ ...config('store', 'v01')[0], default_instance: 'default' }]))
    const configResult = await importOmexFile(await configZip.generateAsync({ type: 'arraybuffer' }))
    await expect(readArchiveStudy(configZip, configResult.files.study, configResult.files.moduleConfigs)).rejects.toThrow(
      `${location} doesn't follow physiome_schemas v0.1.0, which circulatory_autogen reads: entry 1 (store v01) uses "default_instance" (now "default_parameterisation").`
    )

    const arrayZip = await studyArchive()
    arrayZip.file('workflow/inputs/_target/cell_module_array.json', JSON.stringify([{ name: 'a__b', module_type: 'pump', module_subtype: 'v01' }]))
    const arrayResult = await importOmexFile(await arrayZip.generateAsync({ type: 'arraybuffer' }))
    await expect(readArchiveStudy(arrayZip, arrayResult.files.study, arrayResult.files.moduleConfigs)).rejects.toThrow(
      'This module array doesn\'t follow physiome_schemas v0.1.0, which circulatory_autogen reads: record 1 (a__b) name is "a__b", not an instance name'
    )
  })

  it("takes the parameters the manifest's system block names over the workflow's", async () => {
    const zip = await studyArchive({
      system: { parameters: 'target_parameters.json' },
      extra: { 'target_parameters.json': ['application/json', { schema_version: 1, a: { k: { value: 7, units: 'per_s' } } }] },
    })
    const result = await importOmexFile(await zip.generateAsync({ type: 'arraybuffer' }))
    const study = await readArchiveStudy(zip, result.files.study, result.files.moduleConfigs)

    expect(study.parametersName).toBe('target_parameters.json')
    expect(study.parameters.instances.get('a').get('k').value).toBe('7')
    expect(study.warnings).toEqual([])
  })

  it("keeps the workflow's parameters, with a warning, when the archive lacks the file the manifest names", async () => {
    const zip = await studyArchive({ system: { parameters: 'target_parameters.json' } })
    const result = await importOmexFile(await zip.generateAsync({ type: 'arraybuffer' }))
    const study = await readArchiveStudy(zip, result.files.study, result.files.moduleConfigs)

    expect(study.parametersName).toBe('workflow/inputs/_target/uncalibrated_parameters.json')
    expect(study.parameters.instances.get('a').get('k').value).toBe('3')
    expect(study.warnings).toEqual([
      "The study names target_parameters.json for its parameters, which the archive doesn't hold: using the workflow's.",
    ])
  })

  it('adds the modules in the study namespace, each with its own parameterisation', async () => {
    const zip = await studyArchive()
    const result = await importOmexFile(await zip.generateAsync({ type: 'arraybuffer' }))
    const study = await readArchiveStudy(zip, result.files.study, result.files.moduleConfigs)
    const libraryStore = useLibraryStore()
    const defaultParameters = useDefaultParametersStore()
    const loadCellml = vi.fn()

    await registerStudyLibrary(study, { loadCellml, libraryStore, defaultParameters })

    expect(loadCellml).toHaveBeenCalledTimes(4)
    const pump = libraryStore.availableModules.get('pump:v01:target')
    const store = libraryStore.availableModules.get('store:v01:target')
    expect(pump.mathRef).toBe('target/pump_v01_modules.cellml:pump')
    expect(defaultParameters.getSet(pump.mathRef, 'default').values.get('k').value).toBe('1')
    expect(defaultParameters.getSet(store.mathRef, 'default').values.get('k').value).toBe('2')
  })

  it('writes the workflow folder back unchanged on export, also after a saved workspace reloads', async () => {
    const zip = await studyArchive()
    const result = await importOmexFile(await zip.generateAsync({ type: 'arraybuffer' }))
    const omexStore = useOmexStore()
    omexStore.setArchive({ cellmlFileName: result.files.cellml, extras: await readPreservedEntries(zip, result) })
    // As a saved workspace stores and reloads it.
    omexStore.loadState(JSON.parse(JSON.stringify(omexStore.getState())))

    const blob = await generateOmexArchive({ blob: new Blob([MODEL]) }, '{}', {}, { cellmlFileName: 'target.cellml', extractedData: {} })
    const exported = await JSZip.loadAsync(await blob.arrayBuffer())
    const manifest = await exported.file('manifest.xml').async('string')

    const kept = zip.file(/.*/).map((file) => file.name).filter((location) => location.endsWith('.json') || location.startsWith('workflow/'))
    expect(kept).toContain('workflow/calibration_workflow.json')
    expect(kept).toContain('workflow/modules/cell/pump/versions/v01/pump_v01_modules.cellml')
    for (const location of kept) {
      expect(await exported.file(location)?.async('string'), location).toBe(await zip.file(location).async('string'))
      expect(manifest, location).toMatch(new RegExp(`location="(\\./)?${location.replace(/[.]/g, '\\.')}"`))
    }
  })
})
