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
      variables_and_units: [['k', 'per_s', 'constant', 'constant']],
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

  it('reads the CellML derivations of the derivations file beside the parameters, warning of the rest', async () => {
    const folder = 'workflow/inputs/_target'
    const derivations = [
      { name: 'k_b', inputs: { k: { parameter: 'a/k' } }, outputs: { k: 'b/k' }, cellml: 'derivations/double.cellml' },
      { name: 'k_c', inputs: {}, outputs: { k: 'b/k' }, cellml: 'derivations/missing.cellml' },
    ]
    const zip = await studyArchive({
      extra: {
        [`${folder}/uncalibrated_derivations.json`]: ['application/json', { derivations }],
        [`${folder}/derivations/double.cellml`]: [CELLML, MODEL],
      },
    })
    const result = await importOmexFile(await zip.generateAsync({ type: 'arraybuffer' }))
    const study = await readArchiveStudy(zip, result.files.study, result.files.moduleConfigs)

    expect(study.derivations).toEqual([{ name: 'k_b', entry: derivations[0], cellml: MODEL }])
    expect(study.warnings).toEqual([
      `${folder}/uncalibrated_derivations.json: derivation k_c: derivations/missing.cellml not found, so its outputs import as plain values.`,
    ])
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

  it("keeps the derivations' CellML beside each copy of the study's files, not registering it as units", async () => {
    const extra = {}
    for (const folder of ['', 'workflow/inputs/_target/']) {
      const derivations = [{ name: 'k_b', inputs: {}, outputs: { k: 'b/k' }, cellml: 'derivations/double.cellml' }]
      extra[`${folder}cell_derivations.json`] = ['application/json', { derivations }]
      extra[`${folder}derivations/double.cellml`] = [CELLML, MODEL]
    }
    const zip = await studyArchive({ extra })
    const result = await importOmexFile(await zip.generateAsync({ type: 'arraybuffer' }))

    const kept = (await readPreservedEntries(zip, result)).map(({ location }) => location)
    expect(kept).toEqual(expect.arrayContaining(['derivations/double.cellml', 'workflow/inputs/_target/derivations/double.cellml']))
    expect(result.otherCellmls).toEqual([])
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

  it("takes the parameters CA's default file holds when the target names none", async () => {
    const zip = await studyArchive({
      extra: {
        'workflow/calibration_workflow.json': ['application/json', { target: { module_array: 'inputs/_target/cell_module_array.json' } }],
        'workflow/inputs/_target/cell_parameters.json': ['application/json', { schema_version: 1, a: { k: { value: 5, units: 'per_s' } } }],
      },
    })
    const study = await readArchiveStudy(zip, 'target_cuflynx_study.json', [])
    expect(study.parametersName).toBe('workflow/inputs/_target/cell_parameters.json')

    zip.remove('workflow/inputs/_target/cell_parameters.json')
    expect((await readArchiveStudy(zip, 'target_cuflynx_study.json', [])).parameters).toBeNull()
  })

  it.each([
    ['a plain CellML model', { cellml_model_path: 'inputs/_target/flat.cellml' }],
    ['a Python model', { external_model_path: 'model.py' }],
  ])('has no module array when the workflow targets %s', async (_, target) => {
    const zip = await studyArchive({ extra: { 'workflow/calibration_workflow.json': ['application/json', { target }] } })
    expect(await readArchiveStudy(zip, 'target_cuflynx_study.json', [])).toBeNull()
  })

  it.each([[{ cellml_model: 'flat.cellml' }], [undefined]])('refuses a workflow whose target is %j', async (target) => {
    const zip = await studyArchive({ extra: { 'workflow/calibration_workflow.json': ['application/json', { target }] } })
    await expect(readArchiveStudy(zip, 'target_cuflynx_study.json', [])).rejects.toThrow(
      'workflow/calibration_workflow.json names no target module array.'
    )
  })

  it('says which workflow the archive lacks', async () => {
    const zip = await studyArchive({ extra: { 'target_cuflynx_study.json': ['application/json', { study_name: 'target', model: 'target.cellml', workflow: 'gone.json' }] } })
    const result = await importOmexFile(await zip.generateAsync({ type: 'arraybuffer' }))
    await expect(readArchiveStudy(zip, result.files.study, [])).rejects.toThrow("The study names gone.json, which the archive doesn't hold.")
  })

  it.each([
    ["the default library's root", undefined, 'workflow/modules/units.cellml'],
    ['a library folder without a module config', ['modules', './more/1/'], 'workflow/more/1/pump/pump_units.cellml'],
    ['a library outside the workflow folder', '../library', 'library/units.cellml'],
  ])('registers, and also keeps, a units file in %s', async (_, module_library_dirs, location) => {
    const target = { module_array: 'inputs/_target/cell_module_array.json' }
    const zip = await studyArchive({
      extra: {
        'workflow/calibration_workflow.json': ['application/json', { module_library_dirs, target }],
        [location]: [CELLML, MODEL],
        'units/units.cellml': [CELLML, MODEL],
      },
    })
    const { otherCellmls, extras } = await importOmexFile(await zip.generateAsync({ type: 'arraybuffer' }))
    expect(otherCellmls.sort()).toEqual([location, 'units/units.cellml'].sort())
    const kept = extras.map((extra) => extra.location)
    expect(kept).toContain(location)
    expect(kept).not.toContain('units/units.cellml')
  })

  describe('whose workflow targets a plain CellML model', () => {
    const importing = (...imports) =>
      `<model xmlns="http://www.cellml.org/cellml/2.0#" xmlns:xlink="http://www.w3.org/1999/xlink" name="m">${imports
        .map(([href, kind]) => `<import xlink:href="${href}"><${kind} name="x" ${kind}_ref="x"/></import>`)
        .join('')}</model>`

    /** What importOmexFile makes of a study's CellML files: its model, its units files and those it keeps as extras. */
    async function importStudyCellmls({ model = 'flat.cellml', workflow, target, cellmls }) {
      const zip = new JSZip()
      const files = {
        'flat_cuflynx_study.json': ['application/json', JSON.stringify({ study_name: 'flat', model, workflow })],
        [workflow]: ['application/json', JSON.stringify({ target: { cellml_model_path: target } })],
        ...Object.fromEntries(Object.entries(cellmls).map(([location, text]) => [location, [CELLML, text]])),
      }
      for (const [location, [, text]] of Object.entries(files)) zip.file(location, text)
      const entries = Object.entries(files).map(([location, [format]]) => `<content location="./${location}" format="${format}"/>`)
      zip.file('manifest.xml', `<omexManifest xmlns="http://identifiers.org/combine.specifications/omex-manifest">${entries.join('')}</omexManifest>`)
      const { files: found, otherCellmls, extras } = await importOmexFile(await zip.generateAsync({ type: 'arraybuffer' }))
      return {
        model: found.cellml,
        units: otherCellmls.sort(),
        kept: extras.filter(({ format }) => format === CELLML).map(({ location }) => location).sort(),
      }
    }

    it.each([['at the top level', ''], ['in a folder', 'workflow/'], ['in a nested folder', 'a/b/']])(
      "keeps the workflow's copy of the model, the workflow %s",
      async (_, folder) => {
        const target = `${folder}inputs/_target/flat.cellml`
        expect(
          await importStudyCellmls({ workflow: `${folder}w.json`, target: 'inputs/_target/flat.cellml', cellmls: { 'flat.cellml': MODEL, [target]: MODEL, 'units/units.cellml': MODEL } })
        ).toEqual({ model: 'flat.cellml', units: ['units/units.cellml'], kept: [target] })
      }
    )

    it("keeps the files the workflow's copy imports, also through others", async () => {
      const at = 'workflow/inputs/_target/'
      expect(
        await importStudyCellmls({
          workflow: 'workflow/w.json',
          target: 'inputs/_target/flat.cellml',
          cellmls: {
            'flat.cellml': MODEL,
            [`${at}flat.cellml`]: importing(['modules/pump.cellml', 'component'], ['gone.cellml', 'component']),
            [`${at}modules/pump.cellml`]: importing(['../units.cellml', 'units'], ['../flat.cellml', 'units']),
            [`${at}units.cellml`]: MODEL,
          },
        })
      ).toEqual({ model: 'flat.cellml', units: [], kept: [`${at}flat.cellml`, `${at}modules/pump.cellml`, `${at}units.cellml`] })
    })

    it("registers a CellML file in the workflow's folder that its copy doesn't import", async () => {
      expect(
        await importStudyCellmls({
          workflow: 'workflow/w.json',
          target: 'flat.cellml',
          cellmls: { 'flat.cellml': MODEL, 'workflow/flat.cellml': MODEL, 'workflow/units.cellml': MODEL },
        })
      ).toEqual({ model: 'flat.cellml', units: ['workflow/units.cellml'], kept: ['workflow/flat.cellml'] })
    })

    it("keeps a file the workflow's copy imports from outside the workflow's folder", async () => {
      expect(
        await importStudyCellmls({
          workflow: 'workflow/w.json',
          target: 'flat.cellml',
          cellmls: { 'flat.cellml': MODEL, 'workflow/flat.cellml': importing(['../shared/units.cellml', 'units']), 'shared/units.cellml': MODEL },
        })
      ).toEqual({ model: 'flat.cellml', units: [], kept: ['shared/units.cellml', 'workflow/flat.cellml'] })
    })

    it("registers, and also keeps, a units file that both the model and the workflow's copy import", async () => {
      expect(
        await importStudyCellmls({
          workflow: 'workflow/w.json',
          target: 'inputs/flat.cellml',
          cellmls: {
            'flat.cellml': importing(['shared/units.cellml', 'units']),
            'workflow/inputs/flat.cellml': importing(['../../shared/units.cellml', 'units']),
            'shared/units.cellml': MODEL,
          },
        })
      ).toEqual({ model: 'flat.cellml', units: ['shared/units.cellml'], kept: ['shared/units.cellml', 'workflow/inputs/flat.cellml'] })
    })

    it("keeps neither the study's model nor its imports when the workflow's copy imports it", async () => {
      expect(
        await importStudyCellmls({
          workflow: 'workflow/w.json',
          target: 'flat.cellml',
          cellmls: {
            'flat.cellml': importing(['units.cellml', 'units']),
            'units.cellml': MODEL,
            'workflow/flat.cellml': importing(['../flat.cellml', 'component']),
          },
        })
      ).toEqual({ model: 'flat.cellml', units: ['units.cellml'], kept: ['workflow/flat.cellml'] })
    })

    it("registers the units, and keeps no module, of a model inside the workflow's folder that is itself the target", async () => {
      expect(
        await importStudyCellmls({
          model: 'workflow/flat.cellml',
          workflow: 'workflow/w.json',
          target: 'flat.cellml',
          cellmls: {
            'workflow/flat.cellml': importing(['pump.cellml', 'component'], ['units.cellml', 'units']),
            'workflow/pump.cellml': MODEL,
            'workflow/units.cellml': MODEL,
          },
        })
      ).toEqual({ model: 'workflow/flat.cellml', units: ['workflow/units.cellml'], kept: [] })
    })
  })
})
