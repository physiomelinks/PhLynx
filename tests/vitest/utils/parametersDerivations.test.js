import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

import { createMapSource } from '../../../src/services/import/cellmlImports.js'
import { IMPORT_KEYS } from '../../../src/utils/constants.js'
import { getImportConfig, parseParameters } from '../../../src/utils/import.js'
import { parseForRole } from '../../../src/utils/importBatch.js'
import { applyInstancesToNodes } from '../../../src/utils/parameters/apply.js'
import { derivationsFiles, parseDerivationsJson } from '../../../src/utils/parameters/derivations.js'
import { parseParametersJson } from '../../../src/utils/parameters/parse.js'

// circulatory_autogen's toy study (tests/test_inputs/derivations): one CellML derivation, one Python.
const read = (path) => readFileSync(`tests/vitest/fixtures/derivations/${path}`, 'utf8')
const CELLML_PATH = 'study/derivations/systemic_resistance.cellml'
const study = () => createMapSource([[CELLML_PATH, read('derivations/systemic_resistance.cellml')]])

describe('parseDerivationsJson', () => {
  it('takes the CellML derivations with their CellML, and warns that a Python one is not taken', async () => {
    const file = await parseDerivationsJson(read('toy_derivations.json'), 'study/toy_derivations.json', study())

    expect(file.kind).toBe('derivations')
    expect(file.ref).toBe('toy')
    expect(file.derivations.map(({ name }) => name)).toEqual(['R_T0'])
    expect(file.derivations[0].entry.outputs).toEqual({ R: 'Systemic_T/R_T0' })
    expect(file.derivations[0].cellml).toContain('<component name="derivation">')
    expect(file.warnings).toEqual(['derivation Q_T0 is not CellML, which PhLynx does not run: its outputs import as plain values'])
  })

  it('warns of a CellML file not imported with it, and takes that derivation as no derivation', async () => {
    const file = await parseDerivationsJson(read('toy_derivations.json'), 'toy_derivations.json', null)

    expect(file.derivations).toEqual([])
    expect(file.warnings[0]).toBe('derivation R_T0: derivations/systemic_resistance.cellml not found, so its outputs import as plain values')
  })

  it('refuses JSON that is not a derivations file', async () => {
    await expect(parseDerivationsJson('{"schema_version": 1}', 'x_derivations.json', null)).rejects.toThrow('not a derivations file')
    await expect(parseDerivationsJson('{"derivations": [{"name": "a"}]}', 'x_derivations.json', null)).rejects.toThrow('`outputs`')
  })

  it('writes the file and its CellML back at paths relative to where it goes', async () => {
    const { derivations } = await parseDerivationsJson(read('toy_derivations.json'), 'study/toy_derivations.json', study())
    const { text, files } = derivationsFiles(derivations, 'model_derivations.json')

    expect(JSON.parse(text)).toEqual({ derivations: [JSON.parse(read('toy_derivations.json')).derivations[0]] })
    expect([...files.keys()]).toEqual(['derivations/systemic_resistance.cellml'])
  })
})

describe('importing a derivations file', () => {
  it('reads it as a parameters file, with the CellML imported beside it', async () => {
    const file = await parseParameters(read('toy_derivations.json'), 'toy_derivations.json', {
      path: 'study/toy_derivations.json',
      source: study(),
    })
    expect(file.derivations.map(({ name }) => name)).toEqual(['R_T0'])
  })

  it("sorts it to an instance array import's parameter files, given the batch", async () => {
    const candidates = getImportConfig(IMPORT_KEYS.INSTANCE_ARRAY).fields
    const json = new File([read('toy_derivations.json')], 'toy_derivations.json')
    const result = await parseForRole(json, candidates, null, { path: 'study/toy_derivations.json', source: study() })

    expect(result.key).toBe(IMPORT_KEYS.PARAMETER)
    expect(result.data.derivations.map(({ name }) => name)).toEqual(['R_T0'])
  })
})

describe("a study's parameters file", () => {
  it('names on each derived row the derivation that set it', async () => {
    const file = await parseParametersJson(read('toy_parameters.json'), 'toy_parameters.json')
    const row = (name) => ({ name, type: 'constant', units: '', value: '' })
    const node = { id: 'n', data: { name: 'Systemic_T', variables: ['frac', 'Q_T0', 'R_T0'].map(row) } }

    const rows = applyInstancesToNodes([node], file.instances).variablesById.get('n')
    expect(rows.map(({ name, derivation }) => [name, derivation])).toEqual([
      ['frac', undefined],
      ['Q_T0', 'Q_T0'],
      ['R_T0', 'R_T0'],
    ])
  })
})
