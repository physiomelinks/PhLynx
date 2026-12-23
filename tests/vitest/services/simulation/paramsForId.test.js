import { describe, expect, it } from 'vitest'

import {
  buildParamsForIdLocation,
  findParamsForIdExtra,
  looksLikeParamsForIdLocation,
  paramsForIdFromSelections,
  parseParamsForId,
  resolveParamsForIdExport,
  resolveParamsForIdRows,
} from '../../../../src/services/simulation/paramsForId.js'
import { slidableTest } from '../../../../src/services/simulation/parameterSliders.js'

// A real CUFLynx params_for_id.csv, whitespace-padded as CA writes it.
const EXAMPLE_CSV = `vessel_name,                  param_name,       param_type,  min,        max,     name_for_plotting
global,                        q_lv_init,        const,       200e-6,     1500e-6,  q_{sbv}
aortic_root,                   C,                const,       1e-9,       5e-8,     C_{ao}
global,                        E_lv_A,           const,       1e8,        5e8,      E_{lvA}
global,                        E_lv_B,           const,       1e6,        5e7,      E_{lvB}
`

// The JSON form libcuflynx 0.8 reads, with defaults and entries PhLynx has no slider for.
const EXAMPLE_JSON = JSON.stringify({
  version: 1,
  defaults: { prior: 'normal', prior_params: { prior_std: 1 } },
  params: [
    { targets: ['aortic_root/C'], min: 1e-9, max: 5e-8, name_for_plotting: 'C_{ao}', comment: 'from Smith', prior_params: { prior_mean: 2e-8 } },
    { targets: 'global/q_lv_init', min: 200e-6, max: 1500e-6 },
    { targets: ['heart/lv/E_A'], min: 1, max: 5 },
    { name: 'tied', targets: ['global/E_lv_A', 'global/E_lv_B'], min: 1e6, max: 5e8 },
    { name: 'stiffness', modifies: ['aortic_root/R'], min: 0.5, max: 2 },
  ],
})

const getGlobalConstant = () => undefined
const nodes = [
  {
    id: 'n1',
    data: {
      name: 'aortic_root',
      variables: [
        { name: 'C', type: 'constant', value: '2e-8', units: 'F' },
        { name: 'P_out', type: 'boundary_condition', value: '5', units: 'Pa' },
        { name: 'q_in', type: 'constant', value: '1', units: 'm3_per_s' },
      ],
    },
  },
  {
    id: 'n2',
    data: {
      name: 'heart',
      variables: [
        { name: 'q_lv_init', type: 'global_constant', value: '800e-6' },
        { name: 'E_lv_A', type: 'global_constant', value: '2e8' },
        { name: 'E_lv_B', type: 'global_constant', value: '2e7' },
        { name: 'v', type: 'variable' },
      ],
    },
  },
  {
    id: 'n3',
    data: { name: 'heart__lv', variables: [{ name: 'E_A', type: 'constant', value: '3' }] },
  },
]
// The heart computes aortic_root's q_in, so its value is ignored.
const port = (variables) => ({ label: 'p', variables })
const edges = [{ source: 'n2', target: 'n1', data: { couplings: [{ sourcePort: port(['v']), targetPort: port(['q_in']) }] } }]
const isSlidable = slidableTest(nodes, edges)

describe('params_for_id', () => {
  it('recognises a params_for_id file, CSV or JSON, but not a study step’s own', () => {
    expect(looksLikeParamsForIdLocation('3compartment_params_for_id.csv')).toBe(true)
    expect(looksLikeParamsForIdLocation('3compartment_params_for_id.json')).toBe(true)
    expect(looksLikeParamsForIdLocation('3compartment_obs_data.json')).toBe(false)
    expect(looksLikeParamsForIdLocation('workflow/inputs/kir/krapivinsky1998_params_for_id.json')).toBe(false)
  })

  it('finds the params_for_id extra among an archive’s extras, the JSON form first', () => {
    const extras = [{ location: 'model_obs_data.json' }, { location: 'model_params_for_id.csv' }]
    expect(findParamsForIdExtra(extras)).toEqual({ index: 1, entry: extras[1] })
    const both = [...extras, { location: 'model_params_for_id.json' }]
    expect(findParamsForIdExtra(both)).toEqual({ index: 2, entry: both[2] })
    expect(findParamsForIdExtra([])).toBeNull()
  })

  it('parses a whitespace-padded CA CSV into trimmed rows', () => {
    const { rows, kept, warnings } = parseParamsForId(EXAMPLE_CSV, 'model_params_for_id.csv')
    expect(rows).toHaveLength(4)
    expect(rows[1]).toEqual({ vesselName: 'aortic_root', paramName: 'C', min: '1e-9', max: '5e-8', label: 'C_{ao}' })
    expect(kept).toEqual([])
    expect(warnings).toEqual([])
  })

  it('refuses a CSV missing a column', () => {
    expect(() => parseParamsForId('vessel_name,param_name,param_type,min,max\nglobal,x,const,0,1', 'p.csv')).toThrow(/name_for_plotting/)
  })

  it('parses the JSON form: targets as paths, defaults applied, unslidable entries kept with a warning', () => {
    const { rows, kept, warnings } = parseParamsForId(new TextEncoder().encode(EXAMPLE_JSON), 'model_params_for_id.json')
    expect(rows).toEqual([
      { vesselName: 'aortic_root', paramName: 'C', min: 1e-9, max: 5e-8, label: 'C_{ao}' },
      { vesselName: 'global', paramName: 'q_lv_init', min: 200e-6, max: 1500e-6, label: '' },
      { vesselName: 'heart__lv', paramName: 'E_A', min: 1, max: 5, label: '' },
    ])
    expect(kept.map((entry) => entry.name)).toEqual(['tied', 'stiffness'])
    expect(kept[1]).toMatchObject({ prior: 'normal', prior_params: { prior_std: 1 } })
    expect(warnings).toEqual([
      'tied: sets 2 parameters to one value, so it has no slider here; it is exported as it came.',
      'stiffness: modifies parameters through a function, so it has no slider here; it is exported as it came.',
    ])
  })

  it('keeps an unbounded entry rather than giving it a slider', () => {
    const json = JSON.stringify({ params: [{ targets: ['aortic_root/C'], unbounded: 'yes', prior: 'normal' }] })
    const { rows, kept } = parseParamsForId(json, 'p.json')
    expect(rows).toEqual([])
    expect(kept).toHaveLength(1)
  })

  it('refuses JSON that is not a params_for_id document', () => {
    expect(() => parseParamsForId('{', 'p.json')).toThrow(/Invalid params_for_id file/)
    expect(() => parseParamsForId('{"version": 1}', 'p.json')).toThrow(/no "params" list/)
  })

  it('resolves rows against the workspace, as sliders with the file’s range and label', () => {
    const { rows } = parseParamsForId(EXAMPLE_CSV, 'p.csv')
    const { selections, warnings } = resolveParamsForIdRows(rows, nodes, getGlobalConstant, isSlidable)
    expect(warnings).toEqual([])
    expect(selections).toHaveLength(4)
    expect(selections.find((s) => s.parameterName === 'C')).toMatchObject({
      nodeId: 'n1',
      nodeName: 'aortic_root',
      type: 'constant',
      min: 1e-9,
      max: 5e-8,
      label: 'C_{ao}',
    })
    expect(selections.find((s) => s.parameterName === 'q_lv_init')).toMatchObject({
      nodeId: 'n2',
      type: 'global_constant',
      min: 200e-6,
      max: 1500e-6,
      label: 'q_{sbv}',
    })
  })

  it('resolves a JSON nested-vessel target to its instance', () => {
    const { rows } = parseParamsForId(EXAMPLE_JSON, 'p.json')
    const { selections, warnings } = resolveParamsForIdRows(rows, nodes, getGlobalConstant, isSlidable)
    expect(warnings).toEqual([])
    expect(selections.find((s) => s.parameterName === 'E_A')).toMatchObject({ nodeId: 'n3', nodeName: 'heart__lv', min: 1, max: 5 })
  })

  it('warns about and skips a row that names no variable in the workspace', () => {
    const { rows } = parseParamsForId('vessel_name,param_name,param_type,min,max,name_for_plotting\nghost_vessel,x,const,0,1,\n', 'p.csv')
    const { selections, warnings } = resolveParamsForIdRows(rows, nodes, getGlobalConstant, isSlidable)
    expect(selections).toEqual([])
    expect(warnings).toEqual(['ghost_vessel/x: not found in this workspace.'])
  })

  it('warns about and skips a row naming a variable the math or a connection sets, as CA refuses it', () => {
    const csv = 'vessel_name,param_name,param_type,min,max,name_for_plotting\nheart,v,const,0,1,\naortic_root,q_in,const,0,1,\n'
    const { rows } = parseParamsForId(csv, 'p.csv')
    const { selections, warnings } = resolveParamsForIdRows(rows, nodes, getGlobalConstant, isSlidable)
    expect(selections).toEqual([])
    expect(warnings).toEqual([
      "heart/v: its math computes it, so it can't have a slider.",
      "aortic_root/q_in: a connection sets it, or it has no value, so it can't have a slider.",
    ])
  })

  it('slides a boundary condition nothing is connected to, as CA identifies it', () => {
    const csv = 'vessel_name,param_name,param_type,min,max,name_for_plotting\naortic_root,P_out,const,1,10,P_{out}\n'
    const { rows } = parseParamsForId(csv, 'p.csv')
    const { selections, warnings } = resolveParamsForIdRows(rows, nodes, getGlobalConstant, isSlidable)
    expect(warnings).toEqual([])
    expect(selections).toEqual([
      expect.objectContaining({ key: 'n1::P_out', type: 'boundary_condition', min: 1, max: 10, default: 5, label: 'P_{out}' }),
    ])
    expect(paramsForIdFromSelections(selections).params).toEqual([
      { targets: ['aortic_root/P_out'], min: 1, max: 10, name_for_plotting: 'P_{out}' },
    ])
  })

  it('writes sliders as JSON entries: instance/variable, global/variable, a nested vessel by its path', () => {
    const { rows } = parseParamsForId(EXAMPLE_CSV, 'p.csv')
    const { selections } = resolveParamsForIdRows([...rows, { vesselName: 'heart__lv', paramName: 'E_A', min: 1, max: 5 }], nodes, getGlobalConstant, isSlidable)
    const document = paramsForIdFromSelections(selections)
    expect(document.version).toBe(1)
    expect(document.params).toEqual([
      { targets: ['global/q_lv_init'], min: 200e-6, max: 1500e-6, name_for_plotting: 'q_{sbv}' },
      { targets: ['aortic_root/C'], min: 1e-9, max: 5e-8, name_for_plotting: 'C_{ao}' },
      { targets: ['global/E_lv_A'], min: 1e8, max: 5e8, name_for_plotting: 'E_{lvA}' },
      { targets: ['global/E_lv_B'], min: 1e6, max: 5e7, name_for_plotting: 'E_{lvB}' },
      { targets: ['heart/lv/E_A'], min: 1, max: 5 },
    ])
  })

  it('round-trips an imported JSON file: other keys and unslidable entries kept, edited ranges and labels written', () => {
    const parsed = parseParamsForId(EXAMPLE_JSON, 'p.json')
    const { selections } = resolveParamsForIdRows(parsed.rows, nodes, getGlobalConstant, isSlidable)
    const c = selections.find((s) => s.parameterName === 'C')
    c.max = 9e-8
    c.label = null
    // A slider added for a parameter a kept entry sets is left out: CA refuses a parameter set twice.
    const tied = { nodeName: 'heart', parameterName: 'E_lv_A', type: 'global_constant', min: 0, max: 1, label: null }
    const imported = JSON.parse(EXAMPLE_JSON)
    const entries = imported.params.map((entry) => ({
      ...imported.defaults,
      ...entry,
      prior_params: { ...imported.defaults.prior_params, ...entry.prior_params },
    }))

    const { params } = paramsForIdFromSelections([...selections, tied], entries)
    expect(params.map((entry) => entry.name ?? entry.targets[0])).toEqual(['aortic_root/C', 'global/q_lv_init', 'heart/lv/E_A', 'tied', 'stiffness'])
    expect(params[0]).toEqual({
      targets: ['aortic_root/C'],
      min: 1e-9,
      max: 9e-8,
      comment: 'from Smith',
      prior: 'normal',
      prior_params: { prior_std: 1, prior_mean: 2e-8 },
    })
  })

  it('names a new file after the model, as CA does, falling back to a flat name', () => {
    expect(buildParamsForIdLocation('3compartment')).toBe('3compartment_params_for_id.json')
    expect(buildParamsForIdLocation()).toBe('params_for_id.json')
  })

  describe('resolveParamsForIdExport', () => {
    const selections = [{ nodeName: 'cell', parameterName: 'k', type: 'constant', min: 1, max: 2, label: null }]
    const written = (result) => JSON.parse(result.text)

    it('is null when there are no sliders, so an untouched extra passes through verbatim', () => {
      expect(resolveParamsForIdExport([], [{ location: 'model_params_for_id.csv' }])).toBeNull()
      expect(resolveParamsForIdExport(null, [])).toBeNull()
    })

    it('names a fresh JSON file when the archive has no params_for_id extra yet', () => {
      const result = resolveParamsForIdExport(selections, [])
      expect(result.location).toBe('params_for_id.json')
      expect(result.replaces).toBeNull()
      expect(written(result)).toEqual({ version: 1, params: [{ targets: ['cell/k'], min: 1, max: 2 }] })
    })

    it('writes JSON beside an imported CSV’s name, replacing it', () => {
      const preservedExtras = [{ location: 'model_params_for_id.csv', format: 'text/csv', payload: 'stale' }]
      const result = resolveParamsForIdExport(selections, preservedExtras)
      expect(result.location).toBe('model_params_for_id.json')
      expect(result.replaces).toBe('model_params_for_id.csv')
      expect(written(result).params).toEqual([{ targets: ['cell/k'], min: 1, max: 2 }])
    })

    it('rewrites an imported JSON file in place, keeping the entries PhLynx has no slider for', () => {
      const payload = JSON.stringify({ params: [{ targets: ['cell/k'], min: 0, max: 9, prior: 'normal' }, { modifies: 'cell/j', min: 0.5, max: 2 }] })
      const result = resolveParamsForIdExport(selections, [{ location: 'model_params_for_id.json', format: 'application/json', payload }])
      expect(result.location).toBe('model_params_for_id.json')
      expect(result.replaces).toBeNull()
      expect(written(result).params).toEqual([
        { targets: ['cell/k'], min: 1, max: 2, prior: 'normal' },
        { modifies: 'cell/j', min: 0.5, max: 2 },
      ])
    })

    it('writes the sliders alone over an imported JSON file it can’t read', () => {
      const result = resolveParamsForIdExport(selections, [{ location: 'model_params_for_id.json', payload: '{' }])
      expect(written(result).params).toEqual([{ targets: ['cell/k'], min: 1, max: 2 }])
    })
  })
})
