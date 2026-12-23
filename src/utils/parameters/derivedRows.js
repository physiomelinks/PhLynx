/**
 * Computes the rows a study's CellML derivations set, as libcuflynx evaluates them (`evaluate_derivations`), so the
 * workspace's simulation and exports use the values their inputs give. A derivation's inputs are:
 *
 * - `parameter` `inst/name`: the row `name` of the instance `inst` (`name` or `global/name` is a global constant), or
 *   the value an earlier derivation computed for it;
 * - `data_item` / `input_item`: the derivation's own parameter of that symbol (`derivation_<name>/<symbol>` in a
 *   parameters file), else the obs_data item of that name, a constant;
 * - a fixed constant: its own parameter, else the CellML initial value.
 *
 * Only rows that keep the derivation's name (`row.derivation`) are written: a calibrated or hand-set value has none.
 */
import { globalParameterName } from './applyValues'
import { evaluateCellml, fixedConstantValues } from './evaluateDerivation'

/**
 * @typedef {Object} DerivationSources
 * @property {Map<string, import('./derivations').Derivation>} derivations - The study's CellML derivations by name.
 * @property {Map<string, Map<string, import('./parse').Param>>} ownParameters - Their own parameters by name.
 * @property {(name: string) => ({value: *, units: string}|undefined)} globalConstant
 * @property {Object|Array|null} [obsDocument] - The study's obs_data.
 * @property {Map<string, Array<Object>>} libraryUnits - The library's units definitions.
 */

/** A parameter reference's instance and row name; the instance is '' for a global. */
function splitPath(ref) {
  const parts = globalParameterName(String(ref)).split('/')
  return { instance: parts.slice(0, -1).join('/'), name: parts.at(-1) }
}

/** A number from a stored value, or an error naming where it came from. */
function toNumber(value, what) {
  const number = Number(String(value ?? '').trim())
  if (String(value ?? '').trim() === '' || !Number.isFinite(number)) throw new Error(`${what} is '${value ?? ''}', not a number`)
  return number
}

/** The obs_data items of a kind (`data_item` or `input_item`) by name. */
function obsItems(document, kind) {
  const items = new Map()
  for (const doc of Array.isArray(document) ? document : document ? [document] : []) {
    for (const item of doc?.[`${kind}s`] ?? []) items.set(String(item.data_item_name), item)
  }
  return items
}

/** A derivation's fixed constants' names; the file gives each as a name or `{name, ...}`. */
const fixedConstantNames = (entry) =>
  (entry.fixed_constants ?? []).map((constant) => (typeof constant === 'string' ? constant : constant.name))

/** An input's kind (`parameter`, `data_item` or `input_item`) and reference. */
const sourceOf = (source) => Object.entries(source ?? {})[0] ?? []

/**
 * The derivations' own parameters as rows to edit: each data or input item and fixed constant, with the value it
 * takes, its own parameter's, else the obs_data item's, else the CellML initial value.
 *
 * @param {Map<string, import('./derivations').Derivation>} derivations
 * @param {Map<string, Map<string, import('./parse').Param>>} ownParameters
 * @param {Object|Array|null} [obsDocument]
 * @returns {Array<{derivation: string, symbol: string, source: string, value: string, units: string, isOwn: boolean}>}
 */
export function derivationInputRows(derivations, ownParameters, obsDocument) {
  const items = { data_item: obsItems(obsDocument, 'data_item'), input_item: obsItems(obsDocument, 'input_item') }
  const rows = []
  for (const { name, entry, cellml } of derivations.values()) {
    const own = ownParameters.get(name) ?? new Map()
    const fixed = fixedConstantNames(entry)
    let initial = new Map()
    try {
      initial = fixedConstantValues(cellml, fixed)
    } catch {
      // The evaluation reports it.
    }
    const symbols = [
      ...Object.entries(entry.inputs ?? {}).flatMap(([symbol, source]) => {
        const [kind, ref] = sourceOf(source)
        const item = items[kind]?.get(ref)
        return kind in items ? [{ symbol, source: `${kind} ${ref}`, fallback: item && { value: item.value, units: item.unit } }] : []
      }),
      ...fixed.map((symbol) => ({ symbol, source: 'fixed constant', fallback: initial.get(symbol) })),
    ]
    for (const { symbol, source, fallback } of symbols) {
      const param = own.get(symbol)
      rows.push({
        derivation: name,
        symbol,
        source,
        value: String(param?.value ?? fallback?.value ?? ''),
        units: param?.units || String(fallback?.units ?? ''),
        isOwn: param?.value !== null && param?.value !== undefined,
      })
    }
  }
  return rows
}

/**
 * Orders derivations so each comes after those whose outputs it reads as parameter inputs.
 *
 * @param {import('./derivations').Derivation[]} derivations
 * @returns {import('./derivations').Derivation[]}
 */
export function orderDerivations(derivations) {
  const setter = new Map()
  for (const derivation of derivations) {
    for (const ref of Object.values(derivation.entry.outputs)) {
      if (setter.has(ref)) {
        throw new Error(`parameter '${ref}' is set by derivations '${setter.get(ref).name}' and '${derivation.name}'`)
      }
      setter.set(ref, derivation)
    }
  }
  const ordered = []
  const state = new Map()
  const visit = (derivation, chain) => {
    if (state.get(derivation.name) === 'done') return
    if (state.get(derivation.name) === 'visiting') {
      const loop = [...chain.slice(chain.indexOf(derivation.name)), derivation.name]
      throw new Error(`derivations loop: ${loop.join(' -> ')} (each reads a parameter the next sets)`)
    }
    state.set(derivation.name, 'visiting')
    for (const source of Object.values(derivation.entry.inputs ?? {})) {
      if (source?.parameter !== undefined && setter.has(source.parameter)) {
        visit(setter.get(source.parameter), [...chain, derivation.name])
      }
    }
    state.set(derivation.name, 'done')
    ordered.push(derivation)
  }
  for (const derivation of derivations) visit(derivation, [])
  return ordered
}

/**
 * The rows the derivations set, for the nodes whose rows change.
 *
 * @param {Array} nodes - Workspace nodes; an instance is the node whose `data.name` it names.
 * @param {DerivationSources} sources
 * @returns {{variablesById: Map<string, Array>, warnings: string[]}} The new rows of each node a value changed in,
 *   and why any derivation kept its stored values.
 */
export function derivedRowUpdates(nodes, { derivations, ownParameters, globalConstant, obsDocument, libraryUnits }) {
  const variablesById = new Map()
  const warnings = []
  const nodeByName = new Map(nodes.map((node) => [node.data.name, node]))
  const rowsOf = (node) => variablesById.get(node.id) ?? node.data.variables
  const findRow = (ref) => {
    const { instance, name } = splitPath(ref)
    if (!instance) return null
    const node = nodeByName.get(instance)
    const index = node ? rowsOf(node).findIndex((row) => row.name.trim() === name) : -1
    return index < 0 ? null : { node, index, row: rowsOf(node)[index] }
  }
  const parameterValue = (ref, what) => {
    const { instance, name } = splitPath(ref)
    const found = instance ? findRow(ref) : null
    const leaf = instance ? found?.row : globalConstant(name)
    if (!leaf) throw new Error(`${what}: the workspace has no parameter '${ref}'`)
    if (!leaf.units?.trim()) throw new Error(`${what} has no units`)
    return { value: toNumber(leaf.value, what), units: leaf.units.trim() }
  }
  const dataItems = obsItems(obsDocument, 'data_item')
  const inputItems = obsItems(obsDocument, 'input_item')

  let ordered
  try {
    ordered = orderDerivations([...derivations.values()])
  } catch (error) {
    return { variablesById, warnings: [error.message] }
  }

  for (const derivation of ordered) {
    const { entry, cellml, name } = derivation
    const own = ownParameters.get(name) ?? new Map()
    const ownValue = (symbol, what) => {
      const param = own.get(symbol)
      if (param?.value === null || param?.value === undefined) return null
      if (!param.units) throw new Error(`${what} has no units`)
      return { value: toNumber(param.value, what), units: param.units }
    }
    try {
      const inputs = new Map()
      for (const [symbol, source] of Object.entries(entry.inputs ?? {})) {
        const [kind, ref] = sourceOf(source)
        const what = `input '${symbol}' (${kind} '${ref}')`
        if (kind === 'parameter') {
          inputs.set(symbol, parameterValue(ref, what))
          continue
        }
        const item = kind === 'data_item' ? dataItems.get(ref) : kind === 'input_item' ? inputItems.get(ref) : undefined
        let quantity = ownValue(symbol, what)
        if (!quantity && !item) throw new Error(`${what}: no obs_data has it, nor the derivation's own parameters`)
        if (!quantity) {
          if (kind === 'data_item' && ![undefined, null, 'constant'].includes(item.data_type)) {
            throw new Error(`${what}: a ${item.data_type} data_item is not one number`)
          }
          if (!String(item.unit ?? '').trim()) throw new Error(`${what} has no units`)
          quantity = { value: toNumber(item.value, what), units: String(item.unit).trim() }
        }
        inputs.set(symbol, quantity)
      }
      const fixed = fixedConstantNames(entry)
      for (const symbol of fixed) {
        const quantity = ownValue(symbol, `fixed constant '${symbol}'`)
        if (quantity) inputs.set(symbol, quantity)
      }

      const outputs = Object.entries(entry.outputs).map(([symbol, ref]) => ({ symbol, ref, found: findRow(ref) }))
      const missing = outputs.find(({ found }) => !found)
      if (missing) throw new Error(`output '${missing.symbol}': the workspace has no parameter '${missing.ref}'`)
      const units = new Map(outputs.map(({ symbol, found }) => [symbol, found.row.units?.trim() || null]))
      const values = evaluateCellml(cellml, inputs, units, fixed, libraryUnits)

      for (const { symbol, found } of outputs) {
        const { node, index, row } = found
        if (row.derivation !== name) continue
        const value = values.get(symbol)
        if (Number(row.value) === value) continue
        const rows = [...rowsOf(node)]
        rows[index] = { ...row, value: String(value) }
        variablesById.set(node.id, rows)
      }
    } catch (error) {
      warnings.push(`Derivation ${name}: ${error.message}; its parameters keep their stored values.`)
    }
  }
  return { variablesById, warnings }
}
