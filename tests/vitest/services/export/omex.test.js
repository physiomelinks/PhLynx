import JSZip from 'jszip'
import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

import { buildOpenCorUrl, OPENCOR_URL_LIMIT } from '../../../../src/services/compress.js'
import { generateOmexArchive } from '../../../../src/services/export/omex.js'
import { buildSimulationJson, SIM_STEPS } from '../../../../src/services/export/simulation.js'
import { rehydrateSimulationConfig } from '../../../../src/services/import/simulation.js'
import { importOmexFile } from '../../../../src/services/import/omex.js'

const omexStore = vi.hoisted(() => ({ preservedExtras: [] }))
vi.mock('../../../../src/stores/omexStore.js', () => ({
  useOmexStore: () => omexStore,
}))

async function readArchive(blob) {
  return JSZip.loadAsync(await blob.arrayBuffer())
}

beforeEach(() => {
  setActivePinia(createPinia())
  omexStore.preservedExtras = []
})

describe('generateOmexArchive', () => {
  it('rehydrates simulation.json back into the plot and parameter scan config shapes', () => {
    const groups = [{ id: 'plot-1', name: 'Plot 1' }]
    const plotConfig = {
      selections: [
        {
          groupId: 'plot-1::Vm',
          key: 'dndnode_0::Vm',
          nodeId: 'dndnode_0',
          nodeName: 'membrane',
          variableName: 'Vm',
          units: 'mV',
          type: 'variable',
          plot: 'line',
          groupId: 'plot-1',
        },
      ],
    }
    const parameterScanConfig = {
      selections: [
        {
          key: 'dndnode_1::gNa',
          nodeId: 'dndnode_1',
          nodeName: 'membrane',
          parameterName: 'gNa',
          units: 'nS',
          type: 'parameter',
          min: 0.1,
          default: 1,
          max: 10,
        },
      ],
    }

    const simulationJson = buildSimulationJson(plotConfig, parameterScanConfig, {
      voi: { name: 'time', componentName: 'environment', units: 'seconds' },
      mappedParameters: { 'membrane/gNa': { name: 'gNa', componentName: 'parameters' } },
    })

    const rehydrated = rehydrateSimulationConfig(simulationJson, {
      groups,
      nodeNameToIdMap: new Map([['membrane', 'dndnode_0']]),
    })

    expect(rehydrated.plotConfig.selections).toEqual([
      {
        key: 'dndnode_0::Vm',
        nodeId: 'dndnode_0',
        nodeName: 'membrane',
        variableName: 'Vm',
        units: '',
        // type: 'variable',
        plot: true,
        groupId: 'plot-1',
      },
    ])
    expect(rehydrated.parameterScanConfig.selections).toEqual([
      {
        key: 'dndnode_0::gNa',
        nodeId: 'dndnode_0',
        nodeName: 'membrane',
        parameterName: 'gNa',
        units: '',
        type: 'parameter',
        selected: true,
        min: 0.1,
        default: 1,
        max: 10,
        step: (10 - 0.1) / SIM_STEPS,
      },
    ])
  })

  describe('the SED-ML simulation', () => {
    const MATHML = 'xmlns="http://www.w3.org/1998/Math/MathML"'
    const model = (math) => `<model xmlns="http://www.cellml.org/cellml/2.0#" name="m"><component name="c"><math ${MATHML}>${math}</math></component></model>`
    const ODE = model('<apply><eq/><apply><diff/><bvar><ci>t</ci></bvar><ci>x</ci></apply><cn>1</cn></apply>')
    const ALGEBRAIC = model('<apply><eq/><ci>y</ci><cn>1</cn></apply>')
    const settings = { startingPoint: 0, endingPoint: 1, initialPoint: 0, pointInterval: 0.1 }
    const sedmlOf = async (cellml, voi) => {
      const archive = await readArchive(
        await generateOmexArchive({ blob: new Blob([cellml]) }, '{}', { simulationSettings: settings }, { extractedData: { voi, mappedParameters: {} }, cellmlFileName: 'model.cellml' })
      )
      return archive.file('document.sedml').async('string')
    }

    it('is a steady state for a model without ODEs', async () => {
      const sedml = await sedmlOf(ALGEBRAIC, null)
      expect(sedml).toContain('<steadyState id="simulation1"/>')
      expect(sedml).not.toContain('uniformTimeCourse')
    })

    it('stays a time course for a model with ODEs, even when the caller doesn’t know its VOI', async () => {
      expect(await sedmlOf(ODE, null)).toContain('<uniformTimeCourse id="simulation1"')
    })
  })

  it('uses the imported CellML filename when one is supplied in addInfo', async () => {
    const cellmlSource = `<?xml version="1.0" encoding="UTF-8"?>
<model xmlns="http://www.cellml.org/cellml/2.0#" name="imported_model">
  <component name="main" />
</model>`

    const archiveBlob = await generateOmexArchive(
      {
        finalName: 'imported-model.cellml',
        blob: new Blob([cellmlSource], { type: 'application/xml' }),
      },
      JSON.stringify({}),
      {
        simulationSettings: {
          startingPoint: 10,
          endingPoint: 20,
          initialPoint: 5,
          timeStep: 1,
          pointInterval: 1,
          solver: 'CVODE',
          relativeTolerance: 1e-7,
          maxSteps: 500,
        },
      },
      {
        extractedData: {
          voi: { name: 'time', componentName: 'environment', units: 'seconds' },
        },
        cellmlFileName: 'imported-model.cellml',
      }
    )

    const archive = await readArchive(archiveBlob)
    const manifestXml = await archive.file('manifest.xml').async('string')

    expect(archive.files['imported-model.cellml']).toBeDefined()
    expect(manifestXml).toContain(
      '<content location="imported-model.cellml" format="http://identifiers.org/combine.specifications/cellml"/>'
    )

    const modelCellml = await archive.file('imported-model.cellml').async('string')
    expect(modelCellml).toBe(cellmlSource)

    const sedmlDocument = await archive.file('document.sedml').async('string')
    expect(sedmlDocument).toContain(
      '<model id="model1" language="urn:sedml:language:cellml.2_0" source="imported-model.cellml"/>'
    )
  })

  it('builds a Web OpenCOR OMEX archive with the expected core files and contents', async () => {
    const cellmlSource = `<?xml version="1.0" encoding="UTF-8"?>
<model xmlns="http://www.cellml.org/cellml/2.0#" name="test_model">
  <component name="main" />
</model>`

    const archiveBlob = await generateOmexArchive(
      {
        blob: new Blob([cellmlSource], { type: 'application/xml' }),
      },
      JSON.stringify({}),
      {
        simulationSettings: {
          startingPoint: 10,
          endingPoint: 20,
          initialPoint: 5,
          timeStep: 1,
          pointInterval: 1,
          solver: 'CVODE',
          relativeTolerance: 1e-7,
          maxSteps: 500,
        },
        plotConfig: {
          groups: [{ id: 'plot-1', name: 'Plot 1' }],
          selections: [
            {
              key: 'node-1::Vm',
              nodeId: 'node-1',
              nodeName: 'membrane',
              variableName: 'Vm',
              groupId: 'plot-1',
            },
          ],
        },
        parameterScanConfig: {
          selections: [
            {
              key: 'node-1::gNa',
              nodeId: 'node-1',
              nodeName: 'membrane',
              parameterName: 'gNa',
              type: 'constant',
              min: 0.1,
              default: 1,
              max: 10,
            },
          ],
        },
      },
      {
        extractedData: {
          voi: { name: 'time', componentName: 'environment', units: 'seconds' },
          mappedParameters: { 'membrane/gNa': { name: 'gNa', componentName: 'parameters' } },
        },
        cellmlFileName: 'test-model.cellml',
      }
    )

    expect(archiveBlob).toBeInstanceOf(Blob)

    const archive = await readArchive(archiveBlob)
    const entryNames = Object.keys(archive.files).sort()

    expect(entryNames).toEqual([
      'changes.json',
      'document.sedml',
      'flow-snapshot.json',
      'manifest.xml',
      'params_for_id.json',
      'simulation.json',
      'test-model.cellml',
      'test-model_cuflynx_study.json',
    ])

    const manifestXml = await archive.file('manifest.xml').async('string')
    expect(manifestXml).toContain('<omexManifest')
    expect(manifestXml).toContain('<content location="." format="http://identifiers.org/combine.specifications/omex"/>')
    expect(manifestXml).toContain(
      '<content location="document.sedml" format="http://identifiers.org/combine.specifications/sed-ml" master="true"/>'
    )
    expect(manifestXml).toContain(
      '<content location="test-model.cellml" format="http://identifiers.org/combine.specifications/cellml"/>'
    )
    expect(manifestXml).toContain(
      '<content location="simulation.json" format="http://purl.org/NET/mediatypes/application/json"/>'
    )

    const modelCellml = await archive.file('test-model.cellml').async('string')
    expect(modelCellml).toBe(cellmlSource)

    const flowSnapshot = await archive.file('flow-snapshot.json').async('string')
    expect(flowSnapshot).toBe('{}')

    const sedmlDocument = await archive.file('document.sedml').async('string')
    expect(sedmlDocument).toContain('<sedML xmlns="http://sed-ml.org/sed-ml/level1/version4" level="1" version="4">')
    expect(sedmlDocument).toContain(
      '<model id="model1" language="urn:sedml:language:cellml.2_0" source="test-model.cellml"/>'
    )
    expect(sedmlDocument).toContain('<task id="task1" modelReference="model1" simulationReference="simulation1"/>')
    expect(sedmlDocument).toContain(
      '<uniformTimeCourse id="simulation1" initialTime="5" outputStartTime="10" outputEndTime="20" numberOfSteps="10">'
    )

    const simulationJson = await archive.file('simulation.json').async('string')
    const simulationData = JSON.parse(simulationJson)
    expect(simulationData).toHaveProperty('input')
    expect(simulationData).toHaveProperty('output')
    expect(simulationData).toHaveProperty('parameters')

    expect(simulationData.input).toEqual([
      {
        id: 'id__membrane__gNa',
        name: 'gNa',
        defaultValue: 1,
        minimumValue: 0.1,
        maximumValue: 10,
        stepValue: 9.9 / SIM_STEPS,
      },
    ])

    expect(simulationData.output.data).toEqual([
      {
        id: 'data__membrane__vm',
        name: 'membrane/Vm',
      },
      {
        id: 'voi__environment__time',
        name: 'environment/time',
      },
    ])

    expect(simulationData.output.plots).toEqual([
      {
        additionalTraces: [],
        name: 'membrane/Vm',
        xAxisTitle: '',
        xValue: 'voi__environment__time',
        yAxisTitle: '',
        yValue: 'data__membrane__vm',
      },
    ])

    expect(simulationData.parameters).toEqual([
      {
        value: 'id__membrane__gNa',
        name: 'parameters/gNa',
      },
    ])

    const paramsForId = JSON.parse(await archive.file('params_for_id.json').async('string'))
    expect(paramsForId).toEqual({ version: 1, params: [{ targets: ['membrane/gNa'], min: 0.1, max: 10 }] })
    expect(manifestXml).toContain('<content location="params_for_id.json" format="application/json"/>')
  })

  describe('the study manifest', () => {
    const STUDY_FORMAT = 'application/x.vnd.cuflynx-study+json'
    const SETTINGS = { initialPoint: 0, startingPoint: 0, endingPoint: 5, pointInterval: 0.01, solver: 'CVODE', timeStep: 0.001, relativeTolerance: 1e-6, absoluteTolerance: 1e-8, maxSteps: 900 }
    const bytes = (text) => new TextEncoder().encode(text).buffer
    const SNAPSHOT = JSON.stringify({ id: 'phlynx-flow-snapshot', version: '1.0.0', nodeData: [], edges: [] })
    const exportArchive = async () =>
      readArchive(
        await generateOmexArchive({ blob: new Blob(['<model/>']) }, SNAPSHOT, { simulationSettings: SETTINGS }, { cellmlFileName: 'heart.cellml', extractedData: { voi: null, mappedParameters: {} } })
      )

    it("is written beside the model, declared as libcuflynx's study manifest, naming the model and the solver settings", async () => {
      const archive = await exportArchive()
      expect(await archive.file('manifest.xml').async('string')).toContain(`<content location="heart_cuflynx_study.json" format="${STUDY_FORMAT}"/>`)
      expect(JSON.parse(await archive.file('heart_cuflynx_study.json').async('string'))).toEqual({
        schema: 1,
        study_name: 'heart',
        model: 'heart.cellml',
        solver_info: { solver: 'CVODE_libopencor', MaximumStep: 0.001, MaximumNumberOfSteps: 900, rtol: 1e-6, atol: 1e-8, dt: 0.01 },
        pre_time: 0,
        sim_time: 5,
      })
    })

    it('names the params_for_id kept from the imported archive', async () => {
      omexStore.preservedExtras = [{ location: 'heart_params_for_id.csv', format: 'text/csv', payload: bytes('vessel_name,param_name\n') }]
      const archive = await exportArchive()
      expect(JSON.parse(await archive.file('heart_cuflynx_study.json').async('string')).params_for_id).toBe('heart_params_for_id.csv')
    })

    it("replaces an imported study's manifest, once, with one naming the exported model and keeping the rest", async () => {
      const study = { schema: 1, study_name: 'lv', model: 'generated/lv.cellml', obs_data: 'obs_data.json', solver_info: { solver: 'CVODE_myokit', dt: 0.001 } }
      omexStore.preservedExtras = [
        { location: 'lv_cuflynx_study.json', format: STUDY_FORMAT, payload: bytes(JSON.stringify(study)) },
        { location: 'obs_data.json', format: 'application/json', payload: bytes('{"data_items": []}') },
      ]
      const archive = await exportArchive()
      expect(archive.file(/_cuflynx_study\.json$/).map((file) => file.name)).toEqual(['lv_cuflynx_study.json'])
      expect((await archive.file('manifest.xml').async('string')).match(/lv_cuflynx_study\.json/g)).toHaveLength(1)
      expect(JSON.parse(await archive.file('lv_cuflynx_study.json').async('string'))).toEqual({ ...study, model: 'heart.cellml' })
      expect(archive.file('obs_data.json')).not.toBeNull()
    })

    it('opens again in PhLynx at the exported model, its study recognised', async () => {
      const archive = await exportArchive()
      const result = await importOmexFile(await archive.generateAsync({ type: 'arraybuffer' }))
      expect(result.files.cellml).toBe('heart.cellml')
      expect(result.files.study).toBe('heart_cuflynx_study.json')
      expect(result.files.flowSnapshot).toBe('flow-snapshot.json')
    })
  })

  describe('units files', () => {
    const CELLML = 'http://identifiers.org/combine.specifications/cellml'
    const units = (name) => `<model xmlns="http://www.cellml.org/cellml/2.0#" name="${name}"/>`
    const archiveWith = async (unitsFiles) =>
      readArchive(
        await generateOmexArchive({ blob: new Blob(['<model/>']) }, '{}', {}, { cellmlFileName: 'model.cellml', unitsFiles, extractedData: { voi: null, mappedParameters: {} } })
      )

    it('writes each library units file under units/, as non-master CellML', async () => {
      const archive = await archiveWith([
        { componentFile: 'units.cellml', model: units('built_in') },
        { componentFile: 'generated_units.cellml', model: units('generated') },
      ])
      const manifestXml = await archive.file('manifest.xml').async('string')

      expect(await archive.file('units/units.cellml').async('string')).toBe(units('built_in'))
      expect(await archive.file('units/generated_units.cellml').async('string')).toBe(units('generated'))
      expect(manifestXml).toContain(`<content location="units/units.cellml" format="${CELLML}"/>`)
      expect(manifestXml).toContain(`<content location="units/generated_units.cellml" format="${CELLML}"/>`)
      expect(manifestXml.match(/master="true"/g)).toHaveLength(1)
    })

    it('replaces an imported params_for_id CSV with the JSON libcuflynx 0.8 reads', async () => {
      omexStore.preservedExtras = [{ location: 'model_params_for_id.csv', format: 'text/csv', payload: 'stale' }]
      const selections = [{ nodeName: 'membrane', parameterName: 'gNa', type: 'constant', min: 0.1, max: 10, label: 'g_{Na}' }]
      const archive = await readArchive(
        await generateOmexArchive({ blob: new Blob(['<model/>']) }, '{}', { parameterScanConfig: { selections } }, { cellmlFileName: 'model.cellml', extractedData: {} })
      )
      const manifestXml = await archive.file('manifest.xml').async('string')

      expect(archive.file('model_params_for_id.csv')).toBeNull()
      expect(manifestXml).not.toContain('model_params_for_id.csv')
      expect(manifestXml).toContain('<content location="model_params_for_id.json" format="application/json"/>')
      expect(JSON.parse(await archive.file('model_params_for_id.json').async('string')).params).toEqual([
        { targets: ['membrane/gNa'], min: 0.1, max: 10, name_for_plotting: 'g_{Na}' },
      ])
    })

    it('writes a units file once, over a preserved extra at its location', async () => {
      omexStore.preservedExtras = [{ location: 'units/units.cellml', format: CELLML, payload: units('stale') }]
      const archive = await archiveWith([{ componentFile: 'units.cellml', model: units('current') }])
      const manifestXml = await archive.file('manifest.xml').async('string')

      expect(await archive.file('units/units.cellml').async('string')).toBe(units('current'))
      expect(manifestXml.match(/units\/units\.cellml/g)).toHaveLength(1)
    })
  })

  it('writes extra files over the kept ones at their locations, and beside them', async () => {
    omexStore.preservedExtras = [
      { location: 'workflow/inputs/array.json', format: 'application/json', payload: 'stale' },
      { location: 'workflow/notes.md', format: 'text/markdown', payload: 'kept' },
    ]
    const extraFiles = [
      { location: 'workflow/inputs/array.json', format: 'application/json', text: 'current' },
      { location: 'workflow/modules/a/a_modules.cellml', format: 'application/cellml', text: '<model/>' },
    ]
    const archive = await readArchive(
      await generateOmexArchive({ blob: new Blob(['<model/>']) }, '{}', {}, { cellmlFileName: 'model.cellml', extractedData: {}, extraFiles })
    )
    const manifestXml = await archive.file('manifest.xml').async('string')

    expect(await archive.file('workflow/inputs/array.json').async('string')).toBe('current')
    expect(await archive.file('workflow/modules/a/a_modules.cellml').async('string')).toBe('<model/>')
    expect(await archive.file('workflow/notes.md').async('string')).toBe('kept')
    expect(manifestXml.match(/workflow\/inputs\/array\.json/g)).toHaveLength(1)
    expect(manifestXml).toContain(`<content location="workflow/modules/a/a_modules.cellml" format="application/cellml"/>`)
  })
})

describe('sending to Web OpenCOR', () => {
  it('deflates the archive, so its link stays short', async () => {
    const cellml = `<model xmlns="http://www.cellml.org/cellml/2.0#" name="big">${'<component name="c" />'.repeat(5000)}</model>`
    const blob = await generateOmexArchive({ blob: new Blob([cellml]) }, JSON.stringify({}), {}, { cellmlFileName: 'model.cellml', extractedData: {} })

    const zip = await readArchive(blob)
    expect(zip.file('model.cellml')._data.compression.magic).toBe('\x08\x00')
    expect(blob.size).toBeLessThan(cellml.length / 10)
  })

  it('builds the Web OpenCOR link, or none when it is longer than every browser opens', () => {
    expect(buildOpenCorUrl('data:application/zip;base64,UEsF')).toBe('https://opencor.ws/app/?opencor://openFile/#data:application/zip;base64,UEsF')
    expect(buildOpenCorUrl(`data:application/zip;base64,${'A'.repeat(OPENCOR_URL_LIMIT)}`)).toBeNull()
  })
})
