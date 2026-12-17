import { describe, expect, it } from 'vitest'

import { moduleArrayJson } from '../../../src/services/export/ca.js'
import { IMPORT_KEYS } from '../../../src/utils/constants.js'
import { getImportConfig, parseInstanceArrayFile } from '../../../src/utils/import.js'

const jsonFile = (value, name = 'heart_module_array.json') =>
  new File([typeof value === 'string' ? value : JSON.stringify(value)], name)
const record = (name, extra = {}) => ({ name, module_type: 'arterial_simple', module_subtype: 'vp', ...extra })
const parseRows = async (value) => (await parseInstanceArrayFile(jsonFile(value))).data
const hierarchical = (found, name) =>
  `PhLynx doesn't currently support hierarchical model structures (found ${found} on instance '${name}').`

describe('parseInstanceArrayFile, for a JSON file', () => {
  it('joins array, string and null instance lists as the CSV parser gives them', async () => {
    const rows = await parseRows([
      record('a', { inp_instances: ['b', ' c '], out_instances: 'd  e' }),
      record('b', { inp_instances: null }),
    ])
    expect(rows).toEqual([
      { ...record('a'), inp_instances: 'b c', out_instances: 'd e' },
      { ...record('b'), inp_instances: '', out_instances: '' },
    ])
  })

  it("keeps the keys PhLynx doesn't use as they were, in recordExtras", async () => {
    const extras = { description: ' The root ', phlynx_position: [1, 2], licence: null, creator: { name: 'A' }, order: 2 }
    const [a, b] = await parseRows([record(' a ', { ...extras, parameterisation: 'vp_fast' }), record('b')])
    expect(a).toMatchObject({ ...record('a'), parameterisation: 'vp_fast', inp_instances: '', out_instances: '' })
    expect(a.recordExtras).toEqual(extras)
    expect(b).toEqual({ ...record('b'), inp_instances: '', out_instances: '' })
  })

  it('returns readiness when given a library store', async () => {
    const store = { availableModules: new Map(), availableMath: new Map() }
    const { completionStatus } = await parseInstanceArrayFile(jsonFile([record('a')]), store)
    expect(completionStatus.missingResources.modules.has('arterial_simple:vp')).toBe(true)
  })

  it.each([
    ['older vessel-array keys', [{ name: 'a', vessel_type: 'arterial', BC_type: 'vp' }], /older vessel-array keys \(found vessel_type on instance 'a'\)/],
    ['per_submodule_* keys', [record('a', { per_submodule_inputs: {} })], hierarchical('per_submodule_inputs', 'a')],
    ['path instance names', [record('a', { out_instances: ['sub/b'] })], hierarchical('sub/b', 'a')],
    ['zero rows', [], 'Instance array file has no rows.'],
    ['missing keys', [{ name: 'a', module_type: 'x' }], 'Invalid instance array file format. Missing keys: module_subtype.'],
    [
      'records physiome_schemas refuses',
      [record('a'), record('b_', { parameterisation: 'x/y' })],
      `This module array doesn't follow physiome_schemas v0.2.0, which circulatory_autogen reads: record 2 (b_) name is "b_", not an instance name`,
    ],
  ])('refuses %s', async (_, value, message) => {
    const error = await parseInstanceArrayFile(jsonFile(value)).catch((e) => e)
    expect(error.message).toMatch(message)
    expect(error.unrelated).toBeFalsy()
  })

  it.each([
    ['an object', { schema_version: 1 }],
    ['a config', [{ name: 'x', component_file: 'a.cellml', module_type: 'x', module_subtype: 'y' }]],
    ['records without names', [{ module_type: 'x' }]],
  ])('marks %s unrelated', async (_, value) => {
    await expect(parseInstanceArrayFile(jsonFile(value))).rejects.toMatchObject({ unrelated: true })
  })

  it('reads the export as the CSV parser reads the equivalent CSV', async () => {
    const exported = [
      { ...record('a'), inp_instances: [], out_instances: ['b', 'c'] },
      { ...record('b'), inp_instances: ['a'], out_instances: [], parameterisation: 'vp_fast' },
      { ...record('c'), inp_instances: ['a'], out_instances: [], parameterisation: 'vp_fast' },
    ]
    const csv = [
      'name,module_type,module_subtype,inp_instances,out_instances,parameterisation',
      ...exported.map((r) => [r.name, r.module_type, r.module_subtype, r.inp_instances.join(' '), r.out_instances.join(' '), r.parameterisation].join(',')),
    ].join('\n')
    const field = getImportConfig(IMPORT_KEYS.INSTANCE_ARRAY).fields[0]
    expect(field.accept).toBe('.csv, .json')

    const fromJson = await field.parser(jsonFile(moduleArrayJson(exported)))
    const fromCsv = await field.parser(new File([csv], 'heart_module_array.csv'))
    // The CSV fills a blank column where JSON leaves the key out.
    expect(fromJson.data).toEqual(fromCsv.data.map(({ parameterisation, ...row }) => (parameterisation ? { ...row, parameterisation } : row)))
  })
})

describe('parseConfigJson', () => {
  const parser = getImportConfig(IMPORT_KEYS.MODULE_CONFIG).fields[0].parser
  const entry = (subtype, extra = {}) => ({
    module_type: 'vp',
    module_subtype: subtype,
    component_file: 'vp.cellml',
    component_type: 'vp_type',
    variables_and_units: [['C', 'm3_per_J', 'access', 'constant']],
    ...extra,
  })

  it('marks a module array unrelated', async () => {
    await expect(parser(jsonFile([record('a', { inp_instances: [] })]))).rejects.toMatchObject({ unrelated: true })
  })

  it('reads the component entries of a config physiome_schemas accepts', async () => {
    const supermodule = { module_type: 'heart', module_subtype: 'supermodule', module_format: 'supermodule', submodule_versions: [{ module_type: 'vp', module_subtype: 'a' }] }
    expect(await parser(jsonFile([entry('a'), supermodule], 'vp_modules_config.json'))).toEqual([entry('a')])
  })

  it('checks every entry against physiome_schemas, not only the first', async () => {
    const entries = [entry('a'), entry('b', { exit_ports: [{ port_type: 'vessel_port' }] })]
    await expect(parser(jsonFile(entries, 'vp_modules_config.json'))).rejects.toThrow(
      `This module config doesn't follow physiome_schemas v0.2.0, which circulatory_autogen reads: entry 2 (vp b) exit_ports[0] has no "variables".`
    )
  })
})
