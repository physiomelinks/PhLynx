import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import JSZip from 'jszip'

import {
  extractOmexArchive,
  importOmexFile,
  readComponentImports,
  readSedmlModelSources,
  registerArchiveUnits,
  validateCellmlEntries,
} from '../../../../src/services/import/omex.js'
import { classifyJsonEntry } from '../../../../src/services/import/omexClassifiers.js'
import { PHLYNX_PROJECT_VERSION } from '../../../../src/utils/constants.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

function resourcePath(relativePath) {
  return path.resolve(__dirname, '../../../resources', relativePath)
}

async function loadUploadStyleFile(relativePath, fileName, type = 'application/xml') {
  const fileBuffer = await readFile(resourcePath(relativePath))
  const arrayBuffer = fileBuffer.buffer.slice(fileBuffer.byteOffset, fileBuffer.byteOffset + fileBuffer.byteLength)
  return { isValid: true, payload: arrayBuffer }
}

async function loadArchive(relativePath) {
  const fileBuffer = await readFile(resourcePath(relativePath))
  const arrayBuffer = fileBuffer.buffer.slice(fileBuffer.byteOffset, fileBuffer.byteOffset + fileBuffer.byteLength)
  return JSZip.loadAsync(arrayBuffer)
}

describe('Import OMEX', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('rejects a file upload that is not an OMEX file', async () => {
    const uploadedFile = await loadUploadStyleFile('model.cellml', 'model.cellml', 'application/xml')

    expect(uploadedFile.payload).toBeInstanceOf(ArrayBuffer)

    const importPayload = new Map()
    importPayload.set('omex', new Map([[uploadedFile.name, uploadedFile]]))

    const payload = await extractOmexArchive(importPayload)

    await expect(importOmexFile(payload)).rejects.toThrow('Invalid OMEX file: is not a valid ZIP archive')
  })

  it('loads a valid OMEX upload successfully', async () => {
    const uploadedFile = await loadUploadStyleFile('3compartment.omex', '3compartment.omex', 'application/zip')

    expect(uploadedFile.payload).toBeInstanceOf(ArrayBuffer)

    const importPayload = new Map()
    importPayload.set('omex', new Map([['3compartment.omex', uploadedFile]]))

    const updateProgress = vi.fn()

    const payload = await extractOmexArchive(importPayload)
    await expect(importOmexFile(payload.omex, updateProgress)).resolves.toEqual({
      files: {
        cellml: '3compartment_flat.cellml',
        simulationJson: null,
        sedml: null,
        moduleConfigs: [],
        study: null,
        flowSnapshot: null,
      },
      otherCellmls: [],
      extras: [
        { location: '3compartment_obs_data.json', format: 'application/json' },
        { location: '3compartment_params_for_id.csv', format: 'text/csv' },
        { location: 'module_config.json', format: 'application/json' },
      ],
      annotations: { sidecars: [] },
      formats: {
        '3compartment_flat.cellml': 'http://identifiers.org/combine.specifications/cellml',
        '3compartment_obs_data.json': 'application/json',
        '3compartment_params_for_id.csv': 'text/csv',
        'module_config.json': 'application/json',
      },
      fileType: 'omex',
    })

    expect(updateProgress).toHaveBeenCalledWith('Importing OMEX file... (100/100)')
  })

  it('rejects multiple CellML files without exactly one master file', async () => {
    const zip = new JSZip()
    zip.file(
      'manifest.xml',
      `<?xml version="1.0" encoding="utf-8"?>
      <omexManifest xmlns="http://identifiers.org/combine.specifications/omex-manifest">
        <content location="./model_a.cellml" format="http://identifiers.org/combine.specifications/cellml"/>
        <content location="./model_b.cellml" format="http://identifiers.org/combine.specifications/cellml"/>
      </omexManifest>`
    )
    zip.file('model_a.cellml', '<model />')
    zip.file('model_b.cellml', '<model />')

    const payload = await zip.generateAsync({ type: 'arraybuffer' })
    const importPayload = new Map([['omex', new Map([['bad-master.omex', { isValid: true, payload }]])]])

    const archivePayload = await extractOmexArchive(importPayload)
    await expect(importOmexFile(archivePayload.omex)).rejects.toThrow(
      'multiple CellML files require exactly one master CellML file'
    )
  })
})

describe('CellML master selection', () => {
  const CELLML = 'http://identifiers.org/combine.specifications/cellml'
  const SEDML = 'http://identifiers.org/combine.specifications/sed-ml'

  /** An archive as PhLynx now exports it: only the SED-ML is master, and units files sit beside the model. */
  async function exportedArchive({ source = 'model.cellml', sedml = true } = {}) {
    const zip = new JSZip()
    zip.file(
      'manifest.xml',
      `<?xml version="1.0" encoding="utf-8"?>
      <omexManifest xmlns="http://identifiers.org/combine.specifications/omex-manifest">
        ${sedml ? `<content location="document.sedml" format="${SEDML}" master="true"/>` : ''}
        <content location="model.cellml" format="${CELLML}"/>
        <content location="units/units.cellml" format="${CELLML}"/>
        <content location="units/user_units.cellml" format="${CELLML}"/>
      </omexManifest>`
    )
    zip.file('document.sedml', `<sedML xmlns="http://sed-ml.org/sed-ml/level1/version4"><listOfModels><model id="model1" language="urn:sedml:language:cellml" source="${source}"/></listOfModels></sedML>`)
    zip.file('model.cellml', '<model />')
    zip.file('units/units.cellml', '<model />')
    zip.file('units/user_units.cellml', '<model />')
    return zip.generateAsync({ type: 'arraybuffer' })
  }

  it('takes the CellML the SED-ML uses when none is master, and returns the others', async () => {
    const result = await importOmexFile(await exportedArchive())
    expect(result.files.cellml).toBe('model.cellml')
    expect(result.otherCellmls).toEqual(['units/units.cellml', 'units/user_units.cellml'])
    expect(result.extras).toEqual([])
  })

  it('accepts a ./ source', async () => {
    expect((await importOmexFile(await exportedArchive({ source: './model.cellml' }))).files.cellml).toBe('model.cellml')
  })

  it('still rejects several CellML files with neither a master nor a SED-ML model', async () => {
    await expect(importOmexFile(await exportedArchive({ sedml: false }))).rejects.toThrow(
      'multiple CellML files require exactly one master CellML file'
    )
  })

  it('prefers the one master over the SED-ML', () => {
    const entries = [
      { location: 'a.cellml', isMaster: true },
      { location: 'b.cellml', isMaster: false },
    ]
    expect(validateCellmlEntries(entries, ['b.cellml'])).toBe('a.cellml')
  })

  it('resolves SED-ML sources against its folder', () => {
    const sedml = '<sedML><listOfModels><model source="model.cellml"/></listOfModels></sedML>'
    expect(readSedmlModelSources(sedml, 'sim/document.sedml')).toEqual(['sim/model.cellml', 'model.cellml'])
  })

  it('reads a SED-ML source in flattened/ as the modular main model', () => {
    const sedml = '<sedML><listOfModels><model source="flattened/model.cellml"/></listOfModels></sedML>'
    expect(readSedmlModelSources(sedml, 'document.sedml')).toEqual(['model.cellml'])
  })

  it('reads the files a model imports components from, not units', () => {
    const cellml = `<model xmlns="http://www.cellml.org/cellml/2.0#" xmlns:xlink="http://www.w3.org/1999/xlink" name="m">
      <import xlink:href="decay.cellml"><component name="d" component_ref="decay"/></import>
      <import xlink:href="units.cellml"><units name="u" units_ref="u"/></import>
    </model>`
    expect([...readComponentImports(cellml, 'model.cellml')]).toEqual(['decay.cellml'])
  })
})

describe('classifyJsonEntry', () => {
  const snapshot = (fields) => ({ id: 'phlynx-flow-snapshot', nodeData: [], edges: [], ...fields })

  it.each(['1.0.0', '1.1.0', '1.10.0', '2.0.0', '1', '1.0', '01.0.0', '1.0.0.5'])('accepts version %s', async (version) => {
    expect(classifyJsonEntry(snapshot({ version }))).toBe('flowSnapshot')
  })

  it.each([undefined, '', '0.9.0', 'legacy', '1.1.0-beta', '0.9.9.9', 'v1.0.0', '1.'])('rejects version %s', async (version) => {
    expect(classifyJsonEntry(snapshot({ version }))).toBe(null)
  })

  it('tells simulation JSON and a module config file, and nothing else', () => {
    const simulation = { input: [], parameters: [], output: { data: [], plots: [] } }
    const config = { entrance_ports: [], exit_ports: [], general_ports: [], module_subtype: '', module_type: '' }
    const moduleConfig = [{ ...config, module_format: 'cellml', component_file: 'a.cellml', component_type: 'a' }]
    expect(classifyJsonEntry(simulation)).toBe('simulationJson')
    expect(classifyJsonEntry(moduleConfig)).toBe('moduleConfig')
    expect(classifyJsonEntry({ ...simulation, output: null })).toBe(null)
    expect(classifyJsonEntry([config])).toBe(null)
    expect(classifyJsonEntry([])).toBe(null)
    expect(classifyJsonEntry([null])).toBe(null)
    expect(classifyJsonEntry('text')).toBe(null)
    expect(classifyJsonEntry(null)).toBe(null)
  })

  it('tells a CUFLynx study manifest by its study name and model', () => {
    expect(classifyJsonEntry({ study_name: 'demo', model: 'demo.cellml' })).toBe('study')
    expect(classifyJsonEntry({ study_name: 'demo' })).toBe(null)
    expect(classifyJsonEntry({ study_name: 'demo', model: 3 })).toBe(null)
  })

  it('recognises the snapshot in an archive exported at the current version', async () => {
    const zip = new JSZip()
    zip.file(
      'manifest.xml',
      `<?xml version="1.0" encoding="utf-8"?>
      <omexManifest xmlns="http://identifiers.org/combine.specifications/omex-manifest">
        <content location="./model.cellml" format="http://identifiers.org/combine.specifications/cellml" master="true"/>
        <content location="./phlynx_flow.json" format="application/json"/>
      </omexManifest>`
    )
    zip.file('model.cellml', '<model />')
    zip.file(
      'phlynx_flow.json',
      JSON.stringify({ id: 'phlynx-flow-snapshot', version: PHLYNX_PROJECT_VERSION, nodeData: [], edges: [] })
    )

    const payload = await zip.generateAsync({ type: 'arraybuffer' })
    const importPayload = new Map([['omex', new Map([['current.omex', { isValid: true, payload }]])]])

    const archivePayload = await extractOmexArchive(importPayload)
    const { files } = await importOmexFile(archivePayload.omex)
    expect(files.flowSnapshot).toBe('phlynx_flow.json')
  })
})

describe('registerArchiveUnits', () => {
  it('leaves out a units file whose name a CellML export could not write, saying why', async () => {
    const store = { addUnitsFile: vi.fn() }
    const archive = { file: () => ({ async: async () => '<model/>' }) }

    const { added, refused } = await registerArchiveUnits(archive, ['units/R&D.cellml'], store)

    expect(added).toEqual([])
    expect(refused).toEqual([
      `R&D.cellml can't be imported: CellML exports can't write a file name with &, < or ". Rename it and import it again.`,
    ])
    expect(store.addUnitsFile).not.toHaveBeenCalled()
  })
})

