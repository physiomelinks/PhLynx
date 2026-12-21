import { describe, expect, it } from 'vitest'

import { findWorkflow, workflowFiles } from '../../../../src/services/export/cuflynxWorkflow.js'
import { moduleArrayJson } from '../../../../src/services/export/ca.js'

const json = (value) => JSON.stringify(value)
const extra = (location, value) => ({ location, format: 'application/json', payload: typeof value === 'string' ? value : json(value) })

const MANIFEST = { schema: 1, study_name: 'target', model: 'target.cellml', workflow: 'workflow/calibration_workflow.json' }
const WORKFLOW = {
  module_library_dirs: ['modules'],
  target: { module_array: 'inputs/_target/cell_module_array.json', parameters: 'inputs/_target/cell_parameters.json' },
  steps: [],
}
const KIR_FOLDER = 'workflow/modules/cell/ion_channels/i_K1/versions/v01/'
const KIR_CONFIG = `${KIR_FOLDER}i_K1_v01_modules_config.json`
const kirEntry = { module_type: 'i_K1', module_subtype: 'v01', component_file: 'i_K1_v01_modules.cellml', licence: 'CC0-1.0', notes: 'kept', general_ports: [] }

/** An imported study: its manifest, workflow, and Kir's version in the library. */
const studyExtras = (manifest = MANIFEST) => [
  extra('target_cuflynx_study.json', manifest),
  extra('workflow/calibration_workflow.json', WORKFLOW),
  extra('workflow/inputs/_target/cell_module_array.json', '[]'),
  extra('workflow/inputs/_target/cell_parameters.json', '{}'),
  extra(KIR_CONFIG, [kirEntry]),
  extra(`${KIR_FOLDER}parameterisations/default/default_parameters.json`, '{}'),
]

/** The CA export of a model with that Kir, its math edited, and a new Katp. */
const caExport = () => ({
  fileName: 'workflow',
  module_config: [
    { module_type: 'i_K1', module_subtype: 'v01', component_file: 'kir_modules.cellml', general_ports: [{ port_type: 'v' }] },
    { module_type: 'Katp_SS', module_subtype: 'Katp', component_file: 'model_modules.cellml', default_parameterisation: 'katp' },
  ],
  instance_array: [{ name: 'Kir', module_type: 'i_K1', module_subtype: 'v01', inp_instances: [], out_instances: [] }],
  parametersText: '{"schema_version": 1}',
  versionSets: new Map([
    ['i_K1:v01', new Map([['default', '{"g": 2}']])],
    ['Katp_SS:Katp', new Map([['katp', '{"katp": 1}']])],
  ]),
  cellmlFiles: new Map([
    ['kir_modules.cellml', '<model name="kir"/>'],
    ['model_modules.cellml', '<model name="katp"/>'],
    ['workflow_units.cellml', '<model name="units"><units name="pL"><unit units="litre" prefix="pico"/></units></model>'],
  ]),
})

const byLocation = (files) => new Map(files.map((file) => [file.location, file]))

describe('findWorkflow', () => {
  it('finds the workflow the study manifest names', () => {
    expect(findWorkflow(studyExtras())).toMatchObject({ location: 'workflow/calibration_workflow.json', folder: 'workflow/' })
  })

  it('finds none without a manifest, or one that names no workflow', () => {
    expect(findWorkflow([])).toBeNull()
    expect(findWorkflow(studyExtras({ ...MANIFEST, workflow: undefined }))).toBeNull()
  })
})

describe('workflowFiles', () => {
  it('writes the target from the model as it is now', () => {
    const files = byLocation(workflowFiles(studyExtras(), caExport()))
    expect(files.get('workflow/inputs/_target/cell_module_array.json').text).toBe(moduleArrayJson(caExport().instance_array))
    expect(files.get('workflow/inputs/_target/cell_parameters.json').text).toBe('{"schema_version": 1}')
  })

  it('rewrites a version the library has where it is, keeping the fields the export does not write', () => {
    const files = byLocation(workflowFiles(studyExtras(), caExport()))
    expect(JSON.parse(files.get(KIR_CONFIG).text)).toEqual([
      { ...kirEntry, general_ports: [{ port_type: 'v' }], component_file: 'i_K1_v01_modules.cellml' },
    ])
    expect(files.get(`${KIR_FOLDER}i_K1_v01_modules.cellml`).text).toBe('<model name="kir"/>')
  })

  it("writes the sets a version's instances use into its parameterisations, over the ones it had", () => {
    const files = byLocation(workflowFiles(studyExtras(), caExport()))
    expect(files.get(`${KIR_FOLDER}parameterisations/default/default_parameters.json`).text).toBe('{"g": 2}')
  })

  it('adds a version the library lacks, with its parameterisation', () => {
    const files = byLocation(workflowFiles(studyExtras(), caExport()))
    const folder = 'workflow/modules/Katp_SS/versions/Katp/'
    expect(JSON.parse(files.get(`${folder}Katp_SS_Katp_modules_config.json`).text)).toEqual([
      { module_type: 'Katp_SS', module_subtype: 'Katp', component_file: 'Katp_SS_Katp_modules.cellml', default_parameterisation: 'katp' },
    ])
    expect(files.get(`${folder}Katp_SS_Katp_modules.cellml`).text).toBe('<model name="katp"/>')
    expect(files.get(`${folder}Katp_SS_Katp_units.cellml`).text).toBe(caExport().cellmlFiles.get('workflow_units.cellml'))
    expect(files.get(`${folder}parameterisations/katp/katp_parameters.json`).text).toBe('{"katp": 1}')
  })

  it('writes the units the library already defines as the library does, from a file it leaves', () => {
    const glc = 'workflow/modules/glc/glc_units.cellml'
    const extras = [...studyExtras(), extra(glc, '<model><units name="pL"><unit units="pico_litre"/></units></model>')]
    const files = byLocation(workflowFiles(extras, caExport()))
    expect(files.get('workflow/modules/Katp_SS/versions/Katp/Katp_SS_Katp_units.cellml').text).toBe(
      '<model name="units"><units name="pL"><unit units="pico_litre"/></units></model>'
    )
    expect(files.has(glc)).toBe(false)
  })

  describe("a rewritten units file's earlier definitions", () => {
    const PL = '<units name="pL"><unit units="litre" prefix="pico"/></units>'
    const PICO_PER_S = '<units name="pL_per_s"><unit units="litre" prefix="pico"/><unit units="second" exponent="-1"/></units>'
    const exported = () => {
      const exportOf = caExport()
      exportOf.cellmlFiles.set('workflow_units.cellml', `<model name="units">${PL}${PICO_PER_S}</model>`)
      return exportOf
    }
    const written = (earlier) => {
      const extras = [...studyExtras(), extra(`${KIR_FOLDER}i_K1_v01_units.cellml`, `<model name="units">${earlier}</model>`)]
      return byLocation(workflowFiles(extras, exported())).get(`${KIR_FOLDER}i_K1_v01_units.cellml`).text
    }

    it('keeps the spelling of a name that is the same unit', () => {
      const earlier = '<units name="pL_per_s"><unit units="pL"/><unit units="second" exponent="-1"/></units>'
      expect(written(earlier)).toBe(`<model name="units">${PL}${earlier}</model>`)
    })

    it("writes the export's definition of a name that is another unit, or refers to units it doesn't define", () => {
      expect(written('<units name="pL_per_s"><unit units="nL"/><unit units="second" exponent="-1"/></units>')).toBe(
        `<model name="units">${PL}${PICO_PER_S}</model>`
      )
      expect(written('<units name="pL_per_s"><unit units="litre" prefix="nano"/><unit units="second" exponent="-1"/></units>')).toBe(
        `<model name="units">${PL}${PICO_PER_S}</model>`
      )
    })
  })

  it('writes the target where the manifest’s system names it too, when the archive holds it', () => {
    const manifest = { ...MANIFEST, system: { module_array: 'sent_module_array.json', parameters: 'sent_parameters.json' } }
    const files = byLocation(workflowFiles([...studyExtras(manifest), extra('sent_parameters.json', '{}')], caExport()))
    expect(files.get('sent_parameters.json').text).toBe('{"schema_version": 1}')
    expect(files.has('sent_module_array.json')).toBe(false)
  })

  it('writes nothing without a workflow whose target is a module array', () => {
    expect(workflowFiles([], caExport())).toEqual([])
    const external = [extra('target_cuflynx_study.json', MANIFEST), extra('workflow/calibration_workflow.json', { target: { external_model_path: 'm.py' } })]
    expect(workflowFiles(external, caExport())).toEqual([])
  })
})
