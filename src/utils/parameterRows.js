/** Pure helpers for parameter-table rows, shared by the parameter table, the instance editor and the sidebar. */
import { PARAMETER_TYPE_OPTIONS, VALUE_REQUIRED_TYPES } from './constants'
import { cleanName } from './identifiers'
import { resolveUnits, sameDimensions } from './units'
import { isEmpty } from './variables'

export function isValueMissing(row) {
  return !row.textInit && VALUE_REQUIRED_TYPES.has(row.type) && isEmpty(row.value)
}

/**
 * Checks whether a row is a blank boundary condition nothing is connected to.
 *
 * @param {Object} row
 * @param {Map<string, {state: string}>} connectionStatus - By variable name.
 * @returns {boolean}
 */
export function isUnconnected(row, connectionStatus) {
  return connectionStatus.get(row.name)?.state === 'missing'
}

/**
 * The parameter table's and instance editor's wording for how a variable is connected. The fallback for an
 * empty source list differs by place: "a connection" in sentences, "Set by a connection" as a whole title.
 *
 * @param {{state: string, from: string[]}|undefined} status - The variable's connection status, if it has one.
 * @returns {{
 *   option: string|null,
 *   placeholder: string|null,
 *   title: string|undefined,
 *   icon: {icon: string, title: string}|null,
 *   ignored: string,
 * }} A picker option's suffix, the value field's placeholder and tooltip, the flag beside the name, and why the
 *   value is ignored; null or undefined where the place has nothing to say.
 */
export function describeConnection(status) {
  const state = status?.state
  const list = status?.from?.join(', ') ?? ''
  const setBy = list || 'a connection'
  return {
    option: state === 'connected' ? `(from ${list})` : state === 'missing' ? '(not connected)' : null,
    placeholder:
      state === 'connected' && list ? `from ${list}` : state === 'missing' ? 'Not connected: value required' : null,
    title: CONNECTION_TITLES[state]?.(setBy),
    icon: CONNECTION_ICONS[state]?.(list) ?? null,
    ignored:
      state === 'drivenInitial'
        ? `Its store is set by ${setBy}, so this initial value is ignored`
        : `Set by ${setBy}: this value is ignored on export`,
  }
}

const CONNECTION_TITLES = {
  connected: (setBy) => `Set by ${setBy}`,
  own: () => 'Not connected: this value is used',
  missing: () => 'Not connected: enter a value, or connect a module that supplies it',
}

const CONNECTION_ICONS = {
  unset: () => ({
    icon: 'pi-exclamation-triangle',
    title: 'Nothing sets it: connect a module that computes or supplies it, or make it a boundary condition',
  }),
  shares: (list) => ({ icon: 'pi-link', title: `Shared with ${list}` }),
  connected: (list) => ({ icon: 'pi-link', title: list ? `From ${list}` : 'Set by a connection' }),
  bcOnly: (list) => ({
    icon: 'pi-exclamation-triangle',
    title: `Coupled only to other boundary conditions (${list}): connect a module that supplies it`,
  }),
  conflict: (list) => ({ icon: 'pi-exclamation-triangle', title: `Given a different value by ${list}` }),
  overdetermined: (list) => ({
    icon: 'pi-exclamation-triangle',
    title: `${list ? `Also set by ${list}` : 'Set more than once'}: only one module can set a connected variable`,
  }),
}

/**
 * A saved variable row as the parameter tables show it: its own fields, with the shared value for a global
 * constant.
 *
 * @param {Object} row - A node's saved variable row.
 * @param {(name: string) => {value: *}|undefined} getGlobalConstant - As libraryStore.getGlobalConstant.
 * @returns {{name: string, value: *, units: string, type: string, access: *, data_reference: *}}
 */
export function savedRowShown(row, getGlobalConstant) {
  return {
    name: row.name,
    value: row.type === 'global_constant' ? getGlobalConstant(row.name)?.value : row.value,
    units: row.units,
    type: row.type,
    access: row.access,
    data_reference: row.data_reference,
    ...(row.derivation && { derivation: row.derivation }),
  }
}

export function isUnitKnown(row, unitNames) {
  const cleaned = cleanName(row.units)
  return !!cleaned && unitNames.has(cleaned)
}

export function getUnknownUnitsNotice(row, unitNames) {
  const cleaned = cleanName(row.units)
  if (!cleaned || unitNames.has(cleaned)) return ''
  return `"${cleaned}" isn't defined in the units library`
}

/**
 * The rows whose units have other dimensions than their variable's in the math, which the export can't connect.
 * A scale-only difference (mm and metre) is fine, as libCellML converts it; units that can't be resolved are
 * skipped, as getUnknownUnitsNotice covers them.
 *
 * @param {Array<{ name: string, units: string }>} rows - Each with the units the export gives its value.
 * @param {Array<{ name: string, units: string }>} declared - The math's variables, as its analysis declares them.
 * @param {Map<string, Array<Object>>} unitDefinitions - The library's, as libraryStore.unitDefinitions.
 * @returns {string[]} A message for each.
 */
export function rowUnitConflicts(rows, declared, unitDefinitions) {
  const mathUnits = new Map((declared ?? []).map((variable) => [variable.name, cleanName(variable.units)]))
  const cache = new Map()
  const conflicts = []
  for (const row of rows) {
    const units = cleanName(row.units)
    const expected = mathUnits.get(row.name)
    if (!units || !expected || units === expected) continue
    const a = resolveUnits(units, unitDefinitions, cache)
    const b = resolveUnits(expected, unitDefinitions, cache)
    if (a && b && !sameDimensions(a, b)) {
      conflicts.push(`"${row.name}" is in ${units}, but its math uses ${expected}`)
    }
  }
  return conflicts
}

/** Kinds of variable the math itself computes, whose type is always `variable`. */
const COMPUTED_KINDS = new Set(['voi', 'state', 'computed_constant', 'algebraic'])

/** Types for a row the math doesn't compute: `variable` means computed, so it isn't one of them. */
const PARAMETER_ONLY_TYPE_OPTIONS = PARAMETER_TYPE_OPTIONS.filter((option) => option.value !== 'variable')

/**
 * Checks whether a row's type can't be changed: the math computes it or the text initialises it. A `variable` row
 * the math doesn't compute is `variable` only because a module config says so, and can be changed. Without an
 * analysis, every `variable` row is taken to be computed.
 *
 * @param {Object} row
 * @param {Map<string, string>|null} [variableKinds] - Each variable's kind, when the math has been analysed.
 * @returns {boolean}
 */
export function isTypeFixed(row, variableKinds = null) {
  return (
    row.stateRole === 'state' ||
    !!row.textInit ||
    (row.type === 'variable' && !variableKinds) ||
    COMPUTED_KINDS.has(variableKinds?.get(row.name))
  )
}

/**
 * Lists the types a row can take. A `variable` row that can be changed keeps `variable` among them, so its type shows.
 *
 * @param {Object} row
 * @param {Map<string, string>|null} [variableKinds]
 * @returns {Array} Options from PARAMETER_TYPE_OPTIONS.
 */
export function typeOptionsFor(row, variableKinds = null) {
  return isTypeFixed(row, variableKinds) || row.type === 'variable' ? PARAMETER_TYPE_OPTIONS : PARAMETER_ONLY_TYPE_OPTIONS
}
