/**
 * Reads and writes a CUFLynx/circulatory_autogen params_for_id file, the ranges its sensitivity and identification
 * use, as PhLynx's parameter scan selections (parameterSliders.js).
 *
 * PhLynx writes the JSON form libcuflynx 0.8 reads (`<prefix>_params_for_id.json`, physiome_schemas
 * params_for_id.schema.json): `{version: 1, params: [{targets: ["<vessel>/<variable>"], min, max, name_for_plotting}]}`,
 * a global constant as `global/<variable>` and a nested vessel `heart__lv` by its path `heart/lv`. It reads that form
 * and the older CSV (`vessel_name`, `param_name`, `param_type`, `min`, `max`, `name_for_plotting`).
 *
 * A JSON entry PhLynx has no slider for (a modifier, an unbounded parameter, several targets tied to one value) is
 * written back as it came, and a slider's entry keeps the imported entry's other keys (prior, comment, name).
 */
import Papa from 'papaparse'

import { createSliderDefinition } from './parameterSliders'
import { findGlobalConstantNode } from '../../utils/nodes'
import { variableRowOf } from '../../utils/variables'

export const PARAMS_FOR_ID_FORMAT = 'application/json'
export const PARAMS_FOR_ID_COLUMNS = ['vessel_name', 'param_name', 'param_type', 'min', 'max', 'name_for_plotting']
const GLOBAL_VESSEL_NAME = 'global'
const NESTED_VESSEL_SEPARATOR = '__'
const TRUE_STRINGS = new Set(['1', '1.0', 'true', 'y', 'yes'])

/**
 * Reads a file's contents as text.
 *
 * @param {ArrayBuffer|ArrayBufferView|string} payload
 * @returns {string}
 */
function readText(payload) {
  if (typeof payload === 'string') return payload
  return new TextDecoder().decode(payload)
}

const isJsonLocation = (location) => /\.json$/i.test(location ?? '')

/**
 * Whether an archive entry is the model's params_for_id file. A CUFLynx study's calibration steps keep their own,
 * for each step's model, under `workflow/`, so those don't match.
 *
 * @param {string} location
 * @returns {boolean}
 */
export const looksLikeParamsForIdLocation = (location) =>
  !location.startsWith('workflow/') && /params_for_id.*\.(csv|json)$/i.test(location.split('/').at(-1))

/**
 * Finds the params_for_id file among an archive's extra files, the JSON form first.
 *
 * @param {Array<{location: string, format: string, payload: *}>} extras
 * @returns {{index: number, entry: Object}|null}
 */
export function findParamsForIdExtra(extras) {
  const candidates = (extras ?? [])
    .map((entry, index) => ({ index, entry }))
    .filter(({ entry }) => looksLikeParamsForIdLocation(entry.location))
  return candidates.find(({ entry }) => isJsonLocation(entry.location)) ?? candidates[0] ?? null
}

/**
 * A parameter's name in a JSON params_for_id file.
 *
 * @param {string} vesselName - An instance name, or `global`.
 * @param {string} paramName
 * @returns {string}
 */
const toTarget = (vesselName, paramName) => `${vesselName.split(NESTED_VESSEL_SEPARATOR).join('/')}/${paramName}`

/**
 * Splits a JSON target into the instance name and variable it names.
 *
 * @param {string} target - e.g. `heart/lv/E_A`.
 * @returns {{vesselName: string, paramName: string}}
 */
function fromTarget(target) {
  const parts = String(target).split('/')
  return { vesselName: parts.slice(0, -1).join(NESTED_VESSEL_SEPARATOR), paramName: parts.at(-1) }
}

const isTrue = (value) => value === true || value === 1 || TRUE_STRINGS.has(String(value ?? '').trim().toLowerCase())
const asList = (value) => (value === undefined || value === null ? [] : [value].flat())

/**
 * A JSON entry with the file's defaults folded in: the entry's own keys win and prior_params merge per setting.
 *
 * @param {Object} entry
 * @param {Object} defaults
 * @returns {Object}
 */
function withDefaults(entry, defaults) {
  const resolved = { ...defaults, ...entry }
  if (defaults.prior_params || entry.prior_params) resolved.prior_params = { ...defaults.prior_params, ...entry.prior_params }
  return resolved
}

/**
 * Why PhLynx has no slider for a JSON entry, or null when it has one.
 *
 * @param {Object} entry - With defaults folded in.
 * @returns {string|null}
 */
function unslidableReason(entry) {
  if (entry.modifies !== undefined) return 'modifies parameters through a function'
  if (isTrue(entry.unbounded)) return 'is unbounded'
  const count = asList(entry.targets).length
  return count === 1 ? null : `sets ${count} parameters to one value`
}

/**
 * Reads a JSON params_for_id document's entries, defaults folded in.
 *
 * @param {string} text
 * @returns {Array<Object>}
 * @throws {Error} When the text isn't a params_for_id document.
 */
function readJsonEntries(text) {
  let document
  try {
    document = JSON.parse(text)
  } catch (error) {
    throw new Error(`Invalid params_for_id file: ${error.message}`)
  }
  if (!Array.isArray(document?.params)) throw new Error('Invalid params_for_id file: it has no "params" list.')
  const defaults = document.defaults ?? {}
  return document.params.map((entry) => withDefaults(entry, defaults))
}

/**
 * Parses a params_for_id file into rows, one per parameter PhLynx can give a slider, and the JSON entries it can't.
 *
 * @param {ArrayBuffer|ArrayBufferView|string} payload
 * @param {string} location - The file's name: `.json` is read as JSON, anything else as CSV.
 * @returns {{rows: Array<{vesselName: string, paramName: string, min: *, max: *, label: string}>, kept: Array<Object>, warnings: Array<string>}}
 *   `kept` holds the JSON entries exported as they came.
 * @throws {Error} When the file can't be read, or a CSV lacks a column.
 */
export function parseParamsForId(payload, location) {
  const text = readText(payload)
  if (isJsonLocation(location)) {
    const rows = []
    const kept = []
    const warnings = []
    for (const entry of readJsonEntries(text)) {
      const reason = unslidableReason(entry)
      if (reason) {
        kept.push(entry)
        const name = entry.name ?? asList(entry.targets ?? entry.modifies)[0]
        warnings.push(`${name}: ${reason}, so it has no slider here; it is exported as it came.`)
        continue
      }
      const target = asList(entry.targets)[0]
      rows.push({ ...fromTarget(target), min: entry.min, max: entry.max, label: entry.name_for_plotting ?? '' })
    }
    return { rows, kept, warnings }
  }

  // CA pads its CSV columns with whitespace.
  const { data, meta } = Papa.parse(text, {
    header: true,
    skipEmptyLines: true,
    transformHeader: (header) => header.trim(),
    transform: (value) => (typeof value === 'string' ? value.trim() : value),
  })
  const missing = PARAMS_FOR_ID_COLUMNS.filter((column) => !(meta.fields ?? []).includes(column))
  if (missing.length) throw new Error(`Invalid params_for_id file. Missing columns: ${missing.join(', ')}.`)
  const rows = data
    .filter((row) => row.vessel_name && row.param_name)
    .map((row) => ({ vesselName: row.vessel_name, paramName: row.param_name, min: row.min, max: row.max, label: row.name_for_plotting }))
  return { rows, kept: [], warnings: [] }
}

/**
 * Resolves params_for_id rows against the workspace's nodes, building a slider definition for each row that
 * names a slidable variable, and carrying over the file's range and display label.
 *
 * @param {Array<Object>} rows - From parseParamsForId.
 * @param {Array<Object>} nodes - Workspace nodes.
 * @param {Function} getGlobalConstant - libraryStore.getGlobalConstant.
 * @param {(nodeId: string, row: Object) => boolean} isSlidable - From slidableTest.
 * @returns {{selections: Array<Object>, warnings: Array<string>}}
 */
export function resolveParamsForIdRows(rows, nodes, getGlobalConstant, isSlidable) {
  const selections = []
  const warnings = []
  for (const row of rows) {
    const isGlobal = row.vesselName.toLowerCase() === GLOBAL_VESSEL_NAME
    const node = isGlobal
      ? findGlobalConstantNode(nodes ?? [], row.paramName)
      : (nodes ?? []).find((candidate) => candidate.data?.name === row.vesselName)
    const variable = variableRowOf(node, row.paramName)

    if (!node || !variable) {
      warnings.push(`${row.vesselName}/${row.paramName}: not found in this workspace.`)
      continue
    }
    if (!isSlidable(node.id, variable)) {
      // As circulatory_autogen refuses it: a connection sets the variable, or a boundary condition has no value.
      const why = variable.type === 'variable' ? 'its math computes it' : 'a connection sets it, or it has no value'
      warnings.push(`${row.vesselName}/${row.paramName}: ${why}, so it can't have a slider.`)
      continue
    }

    const definition = createSliderDefinition(node, variable, getGlobalConstant)
    const min = Number(row.min)
    const max = Number(row.max)
    selections.push({
      ...definition,
      min: Number.isFinite(min) ? min : definition.min,
      max: Number.isFinite(max) ? max : definition.max,
      label: row.label || null,
    })
  }
  return { selections, warnings }
}

/**
 * The JSON target a slider sets.
 *
 * @param {Object} selection - A parameterScanConfig selection.
 * @returns {string}
 */
const selectionTarget = (selection) =>
  toTarget(selection.type === 'global_constant' ? GLOBAL_VESSEL_NAME : selection.nodeName, selection.parameterName)

/**
 * Builds a JSON params_for_id document from parameter scan selections, the inverse of parseParamsForId and
 * resolveParamsForIdRows. A slider's entry starts from the imported entry for its parameter, so keys PhLynx doesn't
 * edit stay; the imported entries PhLynx has no slider for follow, and a slider for a parameter one of them sets or
 * modifies is left out.
 *
 * @param {Array<Object>} selections - parameterScanConfig.selections.
 * @param {Array<Object>} [importedEntries] - The imported JSON file's entries, defaults folded in.
 * @returns {{version: number, params: Array<Object>}}
 */
export function paramsForIdFromSelections(selections, importedEntries = []) {
  const kept = importedEntries.filter((entry) => unslidableReason(entry))
  const keptTargets = new Set(kept.flatMap((entry) => [...asList(entry.targets), ...asList(entry.modifies)]))
  const importedByTarget = new Map(
    importedEntries.filter((entry) => !unslidableReason(entry)).map((entry) => [asList(entry.targets)[0], entry])
  )

  const params = (selections ?? [])
    .map((selection) => ({ selection, target: selectionTarget(selection) }))
    .filter(({ target }) => !keptTargets.has(target))
    .map(({ selection, target }) => {
      // eslint-disable-next-line no-unused-vars
      const { name_for_plotting, ...imported } = importedByTarget.get(target) ?? {}
      const entry = { ...imported, targets: [target], min: selection.min, max: selection.max }
      if (selection.label) entry.name_for_plotting = selection.label
      return entry
    })
  return { version: 1, params: [...params, ...kept] }
}

/**
 * Names a new params_for_id file after the model, as CA does.
 *
 * @param {string} stem - The model's name, without an extension.
 * @returns {string}
 */
export const buildParamsForIdLocation = (stem) => (stem ? `${stem}_params_for_id.json` : 'params_for_id.json')

/**
 * An imported JSON file's entries, or none when it can't be read (its import has said so), so it never blocks an export.
 *
 * @param {{payload: *}} extra
 * @returns {Array<Object>}
 */
function importedEntriesOf(extra) {
  try {
    return readJsonEntries(readText(extra.payload))
  } catch {
    return []
  }
}

/**
 * Decides what an OMEX export's params_for_id file should hold: a JSON document from the current sliders, at an
 * existing extra's own filename if there is one (a CSV's with `.json` for `.csv`, leaving out the CSV it `replaces`),
 * or null to pass an untouched extra through verbatim (an unrelated file, or one from a workspace with no sliders).
 *
 * @param {Array<Object>} selections - parameterScanConfig.selections.
 * @param {Array<{location: string, format: string, payload: *}>} preservedExtras - The archive's other extra files.
 * @returns {{location: string, text: string, replaces: string|null}|null}
 */
export function resolveParamsForIdExport(selections, preservedExtras) {
  if (!selections?.length) return null
  const existing = findParamsForIdExtra(preservedExtras)?.entry
  const isJson = isJsonLocation(existing?.location)
  const location = existing ? existing.location.replace(/\.csv$/i, '.json') : buildParamsForIdLocation()
  return {
    location,
    text: `${JSON.stringify(paramsForIdFromSelections(selections, isJson ? importedEntriesOf(existing) : []), null, 2)}\n`,
    replaces: existing && !isJson ? existing.location : null,
  }
}
