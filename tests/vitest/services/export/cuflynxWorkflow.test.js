import { describe, expect, it } from 'vitest'

import { findCellmlTarget, findModuleArrayWorkflow, findWorkflow, workflowFiles } from '../../../../src/services/export/cuflynxWorkflow.js'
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

/** A CellML 2.0 module of one component whose variable `v` has the units given. */
const mathOf = (name, units) => `<model name="${name}"><component name="${name}"><variable name="v" units="${units}"/></component></model>`
const KIR_MATH = mathOf('kir', 'pL')
const KATP_MATH = mathOf('katp', 'pL')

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
    ['kir_modules.cellml', KIR_MATH],
    ['model_modules.cellml', KATP_MATH],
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

describe('findCellmlTarget', () => {
  const withTarget = (target) => [extra('target_cuflynx_study.json', MANIFEST), extra('workflow/calibration_workflow.json', { target })]

  it("finds the workflow's copy of a plain CellML model, and the values it runs with", () => {
    const location = 'workflow/inputs/_target/flat.cellml'
    expect(findCellmlTarget(withTarget({ cellml_model_path: 'inputs/_target/flat.cellml' }))).toEqual({ location, parameters: null })
    expect(findCellmlTarget(withTarget({ cellml_model_path: 'inputs/_target/flat.cellml', parameters: 'p.json' }))).toEqual({ location, parameters: 'p.json' })
  })

  it('takes an empty parameters path as none', () => {
    expect(findCellmlTarget(withTarget({ cellml_model_path: 'flat.cellml', parameters: '' })).parameters).toBeNull()
  })

  it('takes a target that also names a module array as a plain model, as import does', () => {
    const extras = withTarget({ cellml_model_path: 'flat.cellml', module_array: 'cell_module_array.json' })
    expect(findCellmlTarget(extras).location).toBe('workflow/flat.cellml')
    expect(findModuleArrayWorkflow(extras)).toBeNull()
  })

  it('finds none for another target, or without a workflow', () => {
    expect(findCellmlTarget(studyExtras())).toBeNull()
    expect(findCellmlTarget([])).toBeNull()
  })
})

describe('workflowFiles', () => {
  it('writes the target from the model as it is now', () => {
    const files = byLocation(workflowFiles(studyExtras(), caExport()))
    expect(files.get('workflow/inputs/_target/cell_module_array.json').text).toBe(moduleArrayJson(caExport().instance_array))
    expect(files.get('workflow/inputs/_target/cell_parameters.json').text).toBe('{"schema_version": 1}')
  })

  it.each(['cell_module_array.json', 'cell_module_array.csv', 'cell_vessel_array.json', 'cell.json', 'cell'])(
    "writes the parameters to CA's default file for %s when the target names none",
    (array) => {
      const extras = studyExtras().map((file) =>
        file.location === 'workflow/calibration_workflow.json' ? extra(file.location, { ...WORKFLOW, target: { module_array: `inputs/_target/${array}` } }) : file
      )
      expect(byLocation(workflowFiles(extras, caExport())).get('workflow/inputs/_target/cell_parameters.json').text).toBe('{"schema_version": 1}')
    }
  )

  it('rewrites a version the library has where it is, keeping the fields the export does not write', () => {
    const files = byLocation(workflowFiles(studyExtras(), caExport()))
    expect(JSON.parse(files.get(KIR_CONFIG).text)).toEqual([
      { ...kirEntry, general_ports: [{ port_type: 'v' }], component_file: 'i_K1_v01_modules.cellml' },
    ])
    expect(files.get(`${KIR_FOLDER}i_K1_v01_modules.cellml`).text).toBe(KIR_MATH)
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
    expect(files.get(`${folder}Katp_SS_Katp_modules.cellml`).text).toBe(KATP_MATH)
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
    const UNITS = `${KIR_FOLDER}i_K1_v01_units.cellml`
    const exported = () => {
      const exportOf = caExport()
      exportOf.cellmlFiles.set('kir_modules.cellml', mathOf('kir', 'pL_per_s'))
      exportOf.cellmlFiles.set('workflow_units.cellml', `<model name="units">${PL}${PICO_PER_S}</model>`)
      return exportOf
    }
    const written = (earlier) => {
      const extras = [...studyExtras(), extra(UNITS, `<model name="units">${earlier}</model>`)]
      return byLocation(workflowFiles(extras, exported())).get(UNITS)?.text
    }

    it('leaves a file that defines each unit its module uses as the same unit', () => {
      expect(written(`${PL}<units name="pL_per_s"><unit units="pL"/><unit units="second" exponent="-1"/></units>`)).toBeUndefined()
    })

    it("writes the export's definition of a name that is another unit, or refers to units it doesn't define", () => {
      const other = '<units name="other"><unit units="second"/></units>'
      expect(written(`${other}<units name="pL_per_s"><unit units="nL"/><unit units="second" exponent="-1"/></units>`)).toBe(
        `<model name="units">${other}${PICO_PER_S}</model>\n`
      )
      expect(written('<units name="pL_per_s"><unit units="litre" prefix="nano"/><unit units="second" exponent="-1"/></units>')).toBe(
        `<model name="units">${PICO_PER_S}</model>\n`
      )
    })

    it('adds the units its module uses that it lacks, leaving the rest', () => {
      const earlier = '\n  <units name="other">\n    <unit units="second"/>\n  </units>\n'
      expect(written(earlier)).toBe(`<model name="units">${earlier}  ${PICO_PER_S}\n</model>\n`)
    })
  })

  it('writes into a units file only the units its module uses, and those they are defined in terms of', () => {
    const exportOf = caExport()
    const units = '<units name="pL"><unit units="litre" prefix="pico"/></units><units name="mM"><unit units="mole" prefix="milli"/></units>'
    exportOf.cellmlFiles.set('workflow_units.cellml', `<model name="units">${units}</model>`)
    const files = byLocation(workflowFiles(studyExtras(), exportOf))
    expect(files.get('workflow/modules/Katp_SS/versions/Katp/Katp_SS_Katp_units.cellml').text).toBe(
      '<model name="units"><units name="pL"><unit units="litre" prefix="pico"/></units></model>'
    )
  })

  describe('files only the way they are written would change', () => {
    const KIR_11 = `<?xml version='1.0'?>
<model xmlns="http://www.cellml.org/cellml/1.1#" xmlns:cellml="http://www.cellml.org/cellml/1.1#" name="kir">
    <component name="kir">
        <variable name="v" units="pL" public_interface="in" />
        <variable name="w" units="pL" public_interface="out" />
        <math xmlns="http://www.w3.org/1998/Math/MathML">
            <apply><eq/><ci>w</ci><apply><times/><cn cellml:units="dimensionless">2.0</cn><ci>v</ci></apply></apply>
        </math>
    </component>
</model>
`
    const KIR_20 = (factor) => `<?xml version="1.0" encoding="UTF-8"?>
<model xmlns="http://www.cellml.org/cellml/2.0#" xmlns:cellml="http://www.cellml.org/cellml/2.0#" name="modules">
  <component name="kir">
    <variable name="v" units="pL" interface="public" id="b1"/>
    <variable name="w" units="pL" interface="public"/>
    <math xmlns="http://www.w3.org/1998/Math/MathML"><apply><eq/><ci>w</ci><apply><times/><cn cellml:units="dimensionless">${factor}</cn><ci>v</ci></apply></apply></math>
  </component>
</model>
`
    const filesWith = (keptFiles, edit = () => {}) => {
      const exportOf = caExport()
      exportOf.cellmlFiles.set('kir_modules.cellml', KIR_20('2'))
      edit(exportOf)
      const extras = [...studyExtras().filter(({ location }) => !keptFiles.some(([at]) => at === location)), ...keptFiles.map(([at, text]) => extra(at, text))]
      return byLocation(workflowFiles(extras, exportOf))
    }
    const KIR_MODULE = `${KIR_FOLDER}i_K1_v01_modules.cellml`

    it('leaves a module whose math is the same, however it is written', () => {
      expect(filesWith([[KIR_MODULE, KIR_11]]).has(KIR_MODULE)).toBe(false)
    })

    it('writes a module whose math changed', () => {
      const files = filesWith([[KIR_MODULE, KIR_11]], (exportOf) => exportOf.cellmlFiles.set('kir_modules.cellml', KIR_20('3')))
      expect(files.get(KIR_MODULE).text).toBe(KIR_20('3'))
    })

    it('leaves a config whose entries are the same, and keeps its indent when they change', () => {
      const entry = { ...kirEntry, general_ports: [{ port_type: 'v' }] }
      const asWritten = `${JSON.stringify([entry], null, 4)}\n`
      expect(filesWith([[KIR_CONFIG, asWritten]]).has(KIR_CONFIG)).toBe(false)
      const changed = filesWith([[KIR_CONFIG, `${JSON.stringify([kirEntry], null, 4)}\n`]])
      expect(changed.get(KIR_CONFIG).text).toBe(asWritten)
    })

    describe('a parameter set', () => {
      const SET = `${KIR_FOLDER}parameterisations/default/default_parameters.json`
      const before =
        '{\n "schema_version": 1,\n "g": {"value": 2.0, "units": "pS", "data_reference": "paper", "origin": "inherited"},\n "h": {"value": 1, "units": "dim", "data_reference": "", "reason": "guess"}\n}\n'
      const exporting = (text) => (exportOf) => exportOf.versionSets.set('i_K1:v01', new Map([['default', text]]))

      it('is left when its values are the same, though the export drops its other fields', () => {
        const same = '{\n "schema_version": 1,\n "h": {"value": 1, "units": "dim", "data_reference": ""},\n "g": {"value": 2, "units": "pS", "data_reference": "paper"}\n}\n'
        expect(filesWith([[SET, before]], exporting(same)).has(SET)).toBe(false)
      })

      it('keeps the other fields of each value that is unchanged, and drops those of one that changed', () => {
        const changed = '{\n "schema_version": 1,\n "g": {"value": 2, "units": "pS", "data_reference": "paper"},\n "h": {"value": 5, "units": "dim", "data_reference": ""}\n}\n'
        expect(filesWith([[SET, before]], exporting(changed)).get(SET).text).toBe(
          '{\n "schema_version": 1,\n "g": {"value": 2, "units": "pS", "data_reference": "paper", "origin": "inherited"},\n "h": {"value": 5, "units": "dim", "data_reference": ""}\n}\n'
        )
      })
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
