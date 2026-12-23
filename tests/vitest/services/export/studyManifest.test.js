import { describe, expect, it } from 'vitest'

import { buildStudyManifest, findStudyManifest, relativeTo, solverSettingsOf } from '../../../../src/services/export/studyManifest.js'

const SETTINGS = {
  initialPoint: 0,
  startingPoint: 2,
  endingPoint: 12,
  pointInterval: 0.01,
  solver: 'CVODE',
  timeStep: 0,
  relativeTolerance: 1e-6,
  absoluteTolerance: 1e-8,
  maxSteps: 800,
}
const encode = (value) => new TextEncoder().encode(JSON.stringify(value)).buffer

describe('relativeTo', () => {
  it('gives a location from a folder, climbing out of it where it must', () => {
    expect(relativeTo('', 'model.cellml')).toBe('model.cellml')
    expect(relativeTo('', 'a/model.cellml')).toBe('a/model.cellml')
    expect(relativeTo('a/', 'a/b/model.cellml')).toBe('b/model.cellml')
    expect(relativeTo('a/b/', 'model.cellml')).toBe('../../model.cellml')
    expect(relativeTo('a/b/', 'a/c/model.cellml')).toBe('../c/model.cellml')
  })
})

describe('solverSettingsOf', () => {
  it("gives PhLynx's CVODE as circulatory_autogen's libOpenCOR CVODE, with the output step, pre_time and sim_time", () => {
    expect(solverSettingsOf(SETTINGS)).toEqual({
      solver_info: { solver: 'CVODE_libopencor', MaximumStep: 0, MaximumNumberOfSteps: 800, rtol: 1e-6, atol: 1e-8, dt: 0.01 },
      pre_time: 2,
      sim_time: 10,
    })
  })

  it('gives a fixed-step solver, which circulatory_autogen has no CellML solver for, as its output step only', () => {
    expect(solverSettingsOf({ ...SETTINGS, solver: 'RungeKutta4', timeStep: 1e-4 }).solver_info).toEqual({ dt: 0.01 })
  })

  it("uses PhLynx's defaults for settings it isn't given", () => {
    expect(solverSettingsOf(undefined)).toEqual({
      solver_info: { solver: 'CVODE_libopencor', MaximumStep: 0, MaximumNumberOfSteps: 500, rtol: 1e-7, atol: 1e-7, dt: 0.001 },
      pre_time: 0,
      sim_time: 10,
    })
  })
})

describe('findStudyManifest', () => {
  it('finds the kept file that names a study and its model, read from bytes or text', () => {
    const study = { schema: 1, study_name: 'heart', model: 'heart.cellml' }
    const extras = [
      { location: 'obs_data.json', payload: encode({ data_items: [] }) },
      { location: 'notes.txt', payload: 'study_name' },
      { location: 'heart_cuflynx_study.json', payload: encode(study) },
    ]
    const text = JSON.stringify(study)
    expect(findStudyManifest(extras)).toEqual({ location: 'heart_cuflynx_study.json', study, text })
    expect(findStudyManifest([{ location: 'x.json', payload: text }])).toEqual({ location: 'x.json', study, text })
    expect(findStudyManifest([{ location: 'bad.json', payload: '{' }])).toBeNull()
  })
})

describe('buildStudyManifest', () => {
  it("writes a new manifest beside the model, named for it, with the params_for_id and PhLynx's solver settings", () => {
    const { location, text } = buildStudyManifest({
      existing: null,
      model: 'my model.cellml',
      paramsForId: 'params_for_id.csv',
      simulationSettings: SETTINGS,
    })
    expect(location).toBe('my_model_cuflynx_study.json')
    expect(JSON.parse(text)).toEqual({
      schema: 1,
      study_name: 'my_model',
      model: 'my model.cellml',
      solver_info: { solver: 'CVODE_libopencor', MaximumStep: 0, MaximumNumberOfSteps: 800, rtol: 1e-6, atol: 1e-8, dt: 0.01 },
      pre_time: 2,
      sim_time: 10,
      params_for_id: 'params_for_id.csv',
    })
  })

  it("keeps an imported study's manifest where it was, pointing its model and params_for_id at the exported files", () => {
    const study = {
      schema: 1,
      study_name: 'heart',
      model: 'generated/heart.cellml',
      params_for_id: 'heart_params_for_id.json',
      obs_data: 'obs_data.json',
      user_funcs: { operation: 'user_funcs/operation_funcs_user.py' },
      solver_info: { solver: 'CVODE_myokit', MaximumStep: 1e-4, dt: 0.001 },
      system: { module_array: 'workflow/module_array.json', parameters: 'workflow/parameters.json' },
      workflow: 'workflow/calibration_workflow.json',
    }
    const { location, text } = buildStudyManifest({
      existing: { location: 'study/heart_cuflynx_study.json', study },
      model: 'heart.cellml',
      paramsForId: 'params_for_id.csv',
      simulationSettings: SETTINGS,
    })
    expect(location).toBe('study/heart_cuflynx_study.json')
    expect(JSON.parse(text)).toEqual({ ...study, model: '../heart.cellml', params_for_id: '../params_for_id.csv' })
  })

  it("writes an imported study's manifest back as it came when it already names the exported files", () => {
    const text = '{"schema":1,"study_name":"heart","model":"heart.cellml","params_for_id":"params_for_id.csv"}'
    const existing = { location: 'heart_cuflynx_study.json', study: JSON.parse(text), text }
    expect(buildStudyManifest({ existing, model: 'heart.cellml', paramsForId: 'params_for_id.csv', simulationSettings: SETTINGS })).toEqual({
      location: 'heart_cuflynx_study.json',
      text,
    })
  })

  it("keeps an imported study's params_for_id when the export writes none", () => {
    const study = { schema: 1, study_name: 'heart', model: 'old.cellml', params_for_id: 'heart_params_for_id.json' }
    const { text } = buildStudyManifest({
      existing: { location: 'heart_cuflynx_study.json', study },
      model: 'heart.cellml',
      paramsForId: null,
      simulationSettings: SETTINGS,
    })
    expect(JSON.parse(text)).toEqual({ ...study, model: 'heart.cellml' })
  })
})
