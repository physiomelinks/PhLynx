import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

import { assertSchema, PHYSIOME_SCHEMAS, schemaProblems } from '../../../src/utils/schemas'
import { SCHEMA_DIR, VALIDATORS_FILE, validatorsSource } from '../../../scripts/build-schema-validators.mjs'

const component = (extra = {}) => ({
  module_type: 'vp',
  module_subtype: 'simple',
  component_file: 'vp.cellml',
  component_type: 'vp_type',
  entrance_ports: [{ port_type: 'vessel_port', variables: ['u', 'v'] }],
  variables_and_units: [['C', 'm3_per_J', 'access', 'constant']],
  ...extra,
})
const supermodule = (extra = {}) => ({
  module_type: 'heart',
  module_subtype: 'supermodule',
  module_format: 'supermodule',
  submodule_versions: [{ module_type: 'vp', module_subtype: 'simple' }],
  ...extra,
})
const record = (extra = {}) => ({ name: 'aorta', module_type: 'vp', module_subtype: 'simple', inp_instances: ['heart'], ...extra })

const repoRoot = path.resolve(__dirname, '../../..')
function* jsonFiles(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) yield* jsonFiles(full)
    else if (entry.name.endsWith('.json')) yield full
  }
}

describe('vendored physiome_schemas', () => {
  it('has validators compiled from the schema files beside them (run `yarn build:schemas` when this fails)', () => {
    expect(fs.readFileSync(VALIDATORS_FILE, 'utf8')).toBe(validatorsSource())
  })

  it('names the pinned version in the schemas it vendors', () => {
    expect(PHYSIOME_SCHEMAS.tag).toMatch(/^v\d+\.\d+\.\d+$/)
    for (const name of ['module_config', 'module_array', 'parameters']) {
      const schema = JSON.parse(fs.readFileSync(path.join(SCHEMA_DIR, `${name}.schema.json`), 'utf8'))
      expect(schema.$id).toBe(`https://github.com/physiomelinks/physiome_schemas/schemas/${name}.schema.json`)
    }
  })

  it("passes every module config, module array and parameters file PhLynx ships or writes in its tests' snapshots", () => {
    const dirs = ['src/assets/module_configs', 'tests/resources', 'tests/vitest/fixtures'].map((dir) => path.join(repoRoot, dir))
    const checked = []
    for (const file of dirs.flatMap((dir) => [...jsonFiles(dir)])) {
      const kind = /modules?_config\.json$/.test(file)
        ? 'config'
        : /module_array\.json$/.test(file)
          ? 'array'
          : /_parameters\.json$/.test(file)
            ? 'parameters'
            : null
      if (!kind) continue
      checked.push(path.relative(repoRoot, file))
      expect({ file, problems: schemaProblems(kind, JSON.parse(fs.readFileSync(file, 'utf8'))) }).toEqual({ file, problems: [] })
    }
    expect(checked).toContain('tests/vitest/fixtures/ca_export/small_module_config.json')
    expect(checked).toContain('tests/vitest/fixtures/ca_export/small_module_array.json')
    expect(checked).toContain('tests/vitest/fixtures/ca_export/small_parameters.json')
  })
})

describe('schemaProblems', () => {
  it('passes component and supermodule entries, and records with lists, strings or null instance lists', () => {
    expect(schemaProblems('config', [component(), supermodule(), component({ licence: 'CC-BY-4.0', phlynx_layout: {} })])).toEqual([])
    expect(schemaProblems('array', [record(), record({ name: 'b', inp_instances: 'a c', out_instances: null })])).toEqual([])
  })

  it('checks every config entry, naming each one by its type and subtype', () => {
    const entries = [component(), component({ module_subtype: 'other', variables_and_units: [['C', 'm3', null, 'constant']] })]
    expect(schemaProblems('config', entries)).toEqual(['entry 2 (vp other) variables_and_units[0][2] is null, not one of "access", "no_access"'])
  })

  it('names the key that replaced an older one', () => {
    expect(schemaProblems('config', [component({ default_instance: 'base' })])).toEqual([
      'entry 1 (vp simple) uses "default_instance" (now "default_parameterisation")',
    ])
    expect(schemaProblems('array', [record({ instance: 'base' })])).toEqual(['record 1 (aorta) uses "instance" (now "parameterisation")'])
  })

  it('gives a value none of the alternatives take as one problem', () => {
    const port = { port_type: 'vessel_port', variables: ['u'], multi_port: 'maybe' }
    expect(schemaProblems('config', [component({ exit_ports: [port] })])).toEqual([
      `entry 1 (vp simple) exit_ports[0].multi_port is "maybe", which circulatory_autogen doesn't read`,
    ])
    expect(schemaProblems('array', [record({ out_instances: 3 })])).toEqual([`record 1 (aorta) out_instances is 3, which circulatory_autogen doesn't read`])
  })

  it("reports a supermodule entry's problems as a supermodule's, and a component's as a component's", () => {
    expect(schemaProblems('config', [supermodule({ submodule_versions: [] })])).toEqual([
      'entry 1 (heart supermodule) submodule_versions has 0 items, not at least 1',
    ])
    const { component_type, ...noType } = component()
    expect(component_type).toBeDefined()
    expect(schemaProblems('config', [noType])).toEqual(['entry 1 (vp simple) has no "component_type"'])
  })

  it('says what a name must look like', () => {
    expect(schemaProblems('array', [record({ name: '_aorta' })])).toEqual([
      'record 1 (_aorta) name is "_aorta", not an instance name: no spaces, no "/", no "__", and no "_" at either end',
    ])
    expect(schemaProblems('config', [component({ default_parameterisation: 'a/b' })])).toEqual([
      'entry 1 (vp simple) default_parameterisation is "a/b", not a folder name, with no "/" or "\\"',
    ])
  })

  it('passes a connection that names the port types it couples, and refuses an empty list of them', () => {
    const linked = (port_types) => [record({ out_instances: [{ name: 'c', port_types }] })]
    expect(schemaProblems('array', linked(['vessel_port']))).toEqual([])
    expect(schemaProblems('array', linked([]))).toEqual([expect.stringContaining('record 1 (aorta) out_instances')])
  })

  it('refuses a file that is not a list', () => {
    expect(schemaProblems('config', { module_type: 'vp' })).toEqual(['is not a list'])
  })
})

describe('assertSchema', () => {
  it('passes a valid file', () => {
    expect(() => assertSchema('array', [record()], 'This module array')).not.toThrow()
  })

  it('names the pinned version and the first five problems', () => {
    const records = Array.from({ length: 7 }, (_, i) => record({ name: `a${i}`, module_type: 'v p' }))
    expect(() => assertSchema('array', records, 'This module array')).toThrow(
      new RegExp(`^This module array doesn't follow physiome_schemas ${PHYSIOME_SCHEMAS.tag}, which circulatory_autogen reads: record 1 \\(a0\\) module_type is "v p", .*record 5 \\(a4\\).*; and 2 more\\.$`)
    )
  })
})
