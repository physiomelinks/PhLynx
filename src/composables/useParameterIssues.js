/**
 * The instance editor's issues with its parameter rows: where each row's value comes from as the instance is connected
 * on the canvas, and the issue chips over the Parameters tab (or the CellDL tab's, for a diagram's module).
 */

import { computed } from 'vue'

import { isInitialisable } from '../services/math/variableKinds'
import { resolveBoundaryValuesOrNull, storeOptions } from '../services/export/boundaryValues'
import { describeConnection, getUnknownUnitsNotice, isUnconnected, isValueMissing } from '../utils/parameterRows'
import { previewCouplings } from '../utils/edges'
import { plural } from '../utils/text'

/**
 * The parameter rows' issues and connection status.
 *
 * @param {Object} options
 * @param {Object} options.store - The library store.
 * @param {Object} options.instance - The instance as edited: `id`, `mathRef` and `analysis` (refs; `analysis` is the
 *   math as edited, from useMathSession), `rows` and `ports` (refs of the parameter rows and editable ports), `variableKinds` (ref) and `isMissingUnits` (from useMathSession).
 * @param {Object} options.canvas - The workspace's `nodes` and `edges` (refs).
 * @param {Object} options.celldl - `isModule` (ref: whether the Parameters tab shows a diagram's elements) and `table`
 *   (ref of the CellDL element table, from buildElementTable).
 * @param {Object} options.portChecks - `isBlankPort` and `isIncompletePort`, so only complete ports are previewed.
 * @returns {{getUnitsNotice: Function, connectionStatus: import('vue').ComputedRef<Map>,
 *   connectionSuppliedNames: import('vue').ComputedRef<Set<string>>, ignoredNotices: import('vue').ComputedRef<Map>,
 *   issueMatchers: Object<string, Function>, issueChips: import('vue').ComputedRef<Array>}} The matchers, one per
 *   issue chip's key, are what the "Show only" filter (useIssueFilter) matches rows with.
 */
export function useParameterIssues({ store, instance, canvas, celldl, portChecks }) {
  const {
    id,
    mathRef: instanceMathRef,
    analysis: instanceAnalysis,
    rows: parameterRows,
    ports: editablePorts,
    variableKinds,
    isMissingUnits,
  } = instance
  const { nodes, edges } = canvas
  const { isModule: isCelldlModule, table: celldlTable } = celldl
  const { isBlankPort, isIncompletePort } = portChecks

  // ── Issues ───────────────────────────────────────────────────────────────────
  const getUnitsNotice = (row) => getUnknownUnitsNotice(row, store.availableUnitNames)

  /**
   * Checks whether a state's initial value is a variable that changes over time.
   *
   * @param {Object} row
   * @returns {boolean}
   */
  function hasTimeVaryingInitialiser(row) {
    if (row.stateRole !== 'state' || !row.initialiser) return false
    const initialiserRow = parameterRows.value.find((candidate) => candidate.name === row.initialiser)
    return !!initialiserRow && !isInitialisable(initialiserRow, variableKinds.value)
  }

  /**
   * Where this instance's rows get their values, from resolveBoundaryValues, using the rows and complete ports as
   * edited here against the rest of the canvas. Couplings are previewed as save would recompute them.
   */
  const connection = computed(() => {
    const rows = parameterRows.value
    const ports = editablePorts.value.filter((port) => !isBlankPort(port) && !isIncompletePort(port))
    const canvasNodes = (nodes.value ?? []).map((node) =>
      node.id === id.value ? { ...node, data: { ...node.data, variables: rows, ports } } : node,
    )
    const couplings = previewCouplings(id.value, ports, canvasNodes, edges.value ?? [])
    const canvasEdges = (edges.value ?? []).map((edge) =>
      couplings.has(edge.id) ? { ...edge, data: { ...edge.data, couplings: couplings.get(edge.id) } } : edge,
    )
    // This instance's math as edited, which its rows follow; the store's analysis of the saved math for the rest.
    const mathAnalysis = (mathRef) =>
      mathRef === instanceMathRef.value ? (instanceAnalysis?.value ?? null) : (store.getMathAnalysis?.(mathRef) ?? null)
    const resolved = resolveBoundaryValuesOrNull(canvasNodes, canvasEdges, mathAnalysis, storeOptions(store))
    if (!resolved) return { status: new Map(), ignored: new Set(), emptySums: new Set() }
    return {
      status: resolved.status.get(id.value) ?? new Map(),
      ignored: resolved.ignored.get(id.value) ?? new Set(),
      emptySums: resolved.emptySums.get(id.value) ?? new Set(),
    }
  })

  /** Each row name to where its value comes from (see resolveBoundaryValues' `status`). */
  const connectionStatus = computed(() => connection.value.status)

  /**
   * The rows a connection supplies, the initial values of stores it drives, or Sums nothing is connected to (so 0), which
   * need no value of their own.
   */
  const connectionSuppliedNames = computed(() => {
    const { status, emptySums } = connection.value
    const supplied = [...status].filter(([, { state }]) => state === 'connected' || state === 'drivenInitial')
    return new Set([...supplied.map(([name]) => name), ...emptySums])
  })

  /** Each row whose value export ignores, as something else supplies its variable, with why. */
  const ignoredNotices = computed(() => {
    const { ignored, emptySums, status } = connection.value
    // A driven store's initial value is unused, blank or not.
    const drivenInitials = [...status].filter(([, { state }]) => state === 'drivenInitial').map(([name]) => name)
    return new Map(
      [...new Set([...ignored, ...drivenInitials])].map((name) => {
        if (emptySums.has(name))
          return [name, 'Sums its connections, and none are connected: it is 0, and this value is ignored on export']
        return [name, describeConnection(status.get(name)).ignored]
      }),
    )
  })

  const ISSUE_MATCHERS = {
    units: (row) => isMissingUnits(row),
    values: (row) => isValueMissing(row),
    unknown: (row) => !!getUnitsNotice(row),
    initialiser: hasTimeVaryingInitialiser,
    ignored: (row) => ignoredNotices.value.has(row.name),
    unconnected: (row) => isUnconnected(row, connectionStatus.value),
  }

  /** The CellDL tab's issues, as chips for the collapsed rail. */
  const celldlIssueChips = computed(() => {
    const { unsetCount, clashCount } = celldlTable.value
    return [
      unsetCount && {
        key: 'unset',
        kind: 'units',
        icon: 'pi-exclamation-circle',
        count: unsetCount,
        label: `${plural(unsetCount, 'row')} to set`,
      },
      clashCount && {
        key: 'clash',
        kind: 'units',
        icon: 'pi-clone',
        count: clashCount,
        label: `${plural(clashCount, 'name')} clashing`,
      },
    ].filter(Boolean)
  })

  const issueChips = computed(() => {
    if (isCelldlModule.value) return celldlIssueChips.value
    const rows = parameterRows.value
    const count = (fn) => rows.filter(fn).length

    const missingUnits = count(ISSUE_MATCHERS.units)
    const missingValues = count(ISSUE_MATCHERS.values)
    const unknownUnits = count(ISSUE_MATCHERS.unknown)
    const timeVaryingInitialisers = count(ISSUE_MATCHERS.initialiser)
    const ignoredValues = count(ISSUE_MATCHERS.ignored)
    const unconnected = count(ISSUE_MATCHERS.unconnected)

    const chips = []
    if (missingUnits) {
      chips.push({
        key: 'units',
        kind: 'units',
        icon: 'pi-exclamation-circle',
        count: missingUnits,
        label: `${plural(missingUnits, 'variable')} missing units`,
      })
    }
    if (missingValues) {
      chips.push({
        key: 'values',
        kind: 'units',
        icon: 'pi-sliders-h',
        count: missingValues,
        label: `${plural(missingValues, 'value')} required`,
      })
    }
    if (unconnected) {
      chips.push({
        key: 'unconnected',
        kind: 'units',
        icon: 'pi-exclamation-triangle',
        count: unconnected,
        label: `${plural(unconnected, 'boundary condition')} not connected`,
      })
    }
    if (timeVaryingInitialisers) {
      chips.push({
        key: 'initialiser',
        kind: 'units',
        icon: 'pi-exclamation-triangle',
        count: timeVaryingInitialisers,
        label: `${plural(timeVaryingInitialisers, 'state')} with time-varying initialiser`,
      })
    }
    if (ignoredValues) {
      chips.push({
        key: 'ignored',
        kind: 'unknown',
        icon: 'pi-link',
        count: ignoredValues,
        label: `${plural(ignoredValues, 'value')} ignored on export`,
      })
    }
    if (unknownUnits) {
      chips.push({
        key: 'unknown',
        kind: 'unknown',
        icon: 'pi-info-circle',
        count: unknownUnits,
        label: `${plural(unknownUnits, 'unit')} not in library`,
      })
    }
    return chips
  })

  return {
    getUnitsNotice,
    connectionStatus,
    connectionSuppliedNames,
    ignoredNotices,
    issueMatchers: ISSUE_MATCHERS,
    issueChips,
  }
}
