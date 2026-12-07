/**
 * libcuflynx's study manifest (`<study>_cuflynx_study.json`, schema 1), which tells CUFLynx and circulatory_autogen
 * which archive files are the study's model, params_for_id, obs_data and funcs, and how to solve it. Its paths are
 * relative to its own folder.
 */
import { folderOf } from '../import/omexStudy'
import { BASELINE_SIMULATION_SETTINGS } from '../../utils/constants'

export const STUDY_MANIFEST_FORMAT = 'application/x.vnd.cuflynx-study+json'
export const STUDY_MANIFEST_SUFFIX = '_cuflynx_study.json'
const STUDY_MANIFEST_SCHEMA = 1

/** circulatory_autogen's name for the solver PhLynx runs: libOpenCOR's CVODE. */
const CA_CVODE = 'CVODE_libopencor'

/** The path from a folder ('' or ending in '/') to an archive location. */
export function relativeTo(folder, location) {
  const from = folder.split('/').filter(Boolean)
  const to = location.split('/')
  let shared = 0
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared++
  return [...from.slice(shared).map(() => '..'), ...to.slice(shared)].join('/')
}

const textOf = (payload) => (typeof payload === 'string' ? payload : new TextDecoder().decode(payload))

/**
 * The study manifest among an imported archive's kept files, parsed, as the import recognises one: an object naming
 * the study and its model.
 *
 * @param {Array<{location: string, payload: ArrayBuffer|string}>} extras
 * @returns {{location: string, study: Object, text: string}|null}
 */
export function findStudyManifest(extras) {
  for (const { location, payload } of extras ?? []) {
    if (!location.endsWith('.json')) continue
    try {
      const text = textOf(payload)
      const study = JSON.parse(text)
      if (study && typeof study.study_name === 'string' && typeof study.model === 'string') return { location, study, text }
    } catch {
      // Not JSON: not a manifest.
    }
  }
  return null
}

/**
 * The manifest's solver settings, from PhLynx's: libOpenCOR's CVODE with its maximum step (0, no limit, as in
 * PhLynx), steps and tolerances, and `dt` the output step; `pre_time` is the time run before output starts and
 * `sim_time` the time output. A fixed-step solver, which circulatory_autogen doesn't run CellML with, gives `dt` only.
 *
 * @param {Object} [simulationSettings] - The simulation settings (simulationSettingsStore); PhLynx's defaults if none.
 * @returns {{solver_info: Object, pre_time: number, sim_time: number}}
 */
export function solverSettingsOf(simulationSettings) {
  const settings = { ...BASELINE_SIMULATION_SETTINGS, ...simulationSettings }
  const solverInfo =
    settings.solver === 'CVODE'
      ? {
          solver: CA_CVODE,
          MaximumStep: settings.timeStep,
          MaximumNumberOfSteps: settings.maxSteps,
          rtol: settings.relativeTolerance,
          atol: settings.absoluteTolerance ?? settings.relativeTolerance,
        }
      : {}
  return {
    solver_info: { ...solverInfo, dt: settings.pointInterval },
    pre_time: settings.startingPoint - settings.initialPoint,
    sim_time: settings.endingPoint - settings.startingPoint,
  }
}

/**
 * The study manifest an export writes. An imported study's manifest stays where it was, its model and params_for_id
 * naming the archive's; its solver settings, funcs, obs_data, system and workflow stay the study's, and when it already
 * names them it is written back as it came. Otherwise a new one beside the model names the model, the params_for_id
 * and PhLynx's solver settings.
 *
 * @param {Object} options
 * @param {{location: string, study: Object, text: string}|null} options.existing - From findStudyManifest.
 * @param {string} options.model - The model's archive location.
 * @param {string|null} options.paramsForId - The archive's params_for_id, if it has one.
 * @param {Object} options.simulationSettings
 * @returns {{location: string, text: string}}
 */
export function buildStudyManifest({ existing, model, paramsForId, simulationSettings }) {
  const studyName = existing?.study.study_name ?? (model.split('/').pop().replace(/\.cellml$/i, '').replace(/[^\w-]+/g, '_') || 'study')
  const location = existing?.location ?? `${folderOf(model)}${studyName}${STUDY_MANIFEST_SUFFIX}`
  const folder = folderOf(location)
  const study = existing
    ? { ...existing.study }
    : { schema: STUDY_MANIFEST_SCHEMA, study_name: studyName, model: null, ...solverSettingsOf(simulationSettings) }
  study.model = relativeTo(folder, model)
  if (paramsForId) study.params_for_id = relativeTo(folder, paramsForId)
  const unchanged = existing && study.model === existing.study.model && study.params_for_id === existing.study.params_for_id
  return { location, text: unchanged ? existing.text : `${JSON.stringify(study, null, 2)}\n` }
}
