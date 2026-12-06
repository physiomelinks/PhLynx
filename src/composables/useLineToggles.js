import { computed, ref } from 'vue'

import { formatValue } from '../services/simulation/chartStyle'

/**
 * Keeps which of a simulation chart's lines the viewer hid, by clicking their names in its title or key: a variable's
 * line (with tracked runs, every run's line of it), every line of a run (from the Runs key), or a reference line.
 * Works out the toggles the title and the keys offer.
 *
 * @param {{readonly plot: Object|null}} chart - The chart, as useUplotChart keeps it.
 * @param {Object} props - The chart's props: its series, references, title parts and x-axis.
 * @param {Object} options
 * @param {import('vue').ComputedRef<Array<Object>>} options.readoutOrder - The series, the live run's first.
 * @param {() => void} options.refit - Gives the chart its values afresh, as a reference line shown or hidden changes
 *   the values' range.
 * @returns {Object} The hidden keys, the toggles, and what tells whether a line is hidden.
 */
export function useLineToggles(chart, props, { readoutOrder, refit }) {
  // The keys of the lines hidden by clicking them in the title or key, kept across redraws: a tracked run's line goes by
  // its live run's key, so its variable's toggle hides both, and a run's key in the Runs key hides every line of it.
  const hiddenKeys = ref(new Set())

  /**
   * Gets the key a line is hidden by: the live run's line of its variable, for a tracked run's.
   *
   * @param {{key: string, liveKey?: string}} item
   * @returns {string}
   */
  const lineKeyOf = (item) => item.liveKey ?? item.key

  /**
   * Tells whether a series is hidden.
   *
   * @param {{key: string, liveKey?: string}} item
   * @returns {boolean}
   */
  const isHidden = (item) => hiddenKeys.value.has(lineKeyOf(item))

  /**
   * Gets the key a run's lines are hidden by, the live run's being 0.
   *
   * @param {number} number - The run's number.
   * @returns {string}
   */
  const runToggleKey = (number) => `run:${number}`

  /**
   * Gets the keys that hide a series' line: its variable's and its run's.
   *
   * @param {{key: string, liveKey?: string, run: {number: number}|null}} series
   * @returns {string[]}
   */
  const hiddenKeysOf = (series) => [lineKeyOf(series), runToggleKey(series.run?.number ?? 0)]

  /**
   * Tells whether a series' line is hidden, by its variable or by its run.
   *
   * @param {{key: string, liveKey?: string, run: {number: number}|null}} series
   * @returns {boolean}
   */
  const isLineHidden = (series) => hiddenKeysOf(series).some((key) => hiddenKeys.value.has(key))

  const hasRuns = computed(() => props.series.some((item) => item.run))
  // Whether the title names each line, and so carries their toggles; otherwise the key under it does. A steady state
  // lists its values, with no lines to hide.
  const titleNamesLines = computed(
    () =>
      !hasRuns.value &&
      !props.x.isSteadyState &&
      props.series.length > 1 &&
      props.titleParts?.length === props.series.length,
  )
  // With tracked runs, the variables the lines show, each toggling its live and tracked lines together.
  const runVariables = computed(() => {
    if (!hasRuns.value) return []
    const variables = new Map()
    for (const item of readoutOrder.value) {
      const key = lineKeyOf(item)
      if (!variables.has(key)) variables.set(key, { key, label: item.variableLabel ?? item.label, slot: item.slot })
    }
    return [...variables.values()]
  })
  // The toggle for each part of the title, or none: its line, or with tracked runs, its variable's lines.
  const titleToggles = computed(() => {
    if (!props.titleParts) return []
    if (!hasRuns.value)
      return titleNamesLines.value ? props.titleParts.map((_, index) => props.series[index] ?? null) : []
    if (props.x.isSteadyState || props.titleParts.length < 2) return []
    const byKey = new Map(runVariables.value.map((variable) => [variable.key, variable]))
    return props.titleParts.map((part) => byKey.get(part.key) ?? null)
  })
  // What the key lists: the lines (with tracked runs, their variables), unless the title names them or there's one with
  // nothing beside it, then the reference lines. A steady state lists its values instead.
  const keyed = computed(() => {
    if (props.x.isSteadyState) return []
    if (hasRuns.value)
      return [...(!props.titleParts && runVariables.value.length > 1 ? runVariables.value : []), ...props.references]
    const listsLines = !titleNamesLines.value && (props.series.length > 1 || props.references.length)
    return [...(listsLines ? props.series : []), ...props.references]
  })

  /**
   * Describes what clicking a series' name does, with a reference line's value.
   *
   * @param {{label: string, role?: string, value?: number}} item
   * @returns {string}
   */
  const toggleHint = (item) =>
    `${isHidden(item) ? 'Show' : 'Hide'} ${item.label}${item.role && !item.points ? `: ${formatValue(item.value)}` : ''}`

  /**
   * Shows or hides a series' line, with tracked runs every line of its variable or of a run, or a reference line,
   * refitting the values to the lines left; the x range stays.
   *
   * @param {{key: string, liveKey?: string, role?: string}} item
   */
  function toggleSeries(item) {
    const key = lineKeyOf(item)
    const wasHidden = props.series.map(isLineHidden)
    const hidden = new Set(hiddenKeys.value)
    if (hidden.has(key)) hidden.delete(key)
    else hidden.add(key)
    hiddenKeys.value = hidden
    if (item.role) {
      // The values' range takes in the reference lines shown, the zoom kept.
      refit()
      return
    }
    if (!chart.plot) return
    props.series.forEach((series, index) => {
      if (isLineHidden(series) !== wasHidden[index]) chart.plot.setSeries(index + 1, { show: wasHidden[index] })
    })
  }

  // The runs the lines are from, once tracked runs are shown.
  const runKey = computed(() => {
    const runs = new Map()
    for (const item of props.series) {
      if (item.run)
        runs.set(item.run.number, {
          key: runToggleKey(item.run.number),
          number: item.run.number,
          label: item.run.name || `#${item.run.number}`,
          dash: item.run.dash,
        })
    }
    if (!runs.size) return []
    const key = [...runs.values()].sort((a, b) => a.number - b.number)
    return props.series.some((item) => !item.run)
      ? [{ key: runToggleKey(0), number: 0, label: 'Live', dash: null }, ...key]
      : key
  })

  /**
   * Forgets hidden series that no name on the chart can show again: those no longer plotted, every line when one is
   * left, and the lines once a steady state's list of values takes their names' place. A chart left with no lines, as
   * hiding every run gives, keeps them for when a run is shown again.
   */
  function pruneHidden() {
    if (!hiddenKeys.value.size || !props.series.length) return
    const keys = new Set([...titleToggles.value, ...keyed.value, ...runKey.value].filter(Boolean).map(lineKeyOf))
    const hidden = new Set([...hiddenKeys.value].filter((key) => keys.has(key)))
    if (hidden.size !== hiddenKeys.value.size) hiddenKeys.value = hidden
  }
  return {
    hiddenKeys,
    isHidden,
    hiddenKeysOf,
    isLineHidden,
    hasRuns,
    titleNamesLines,
    titleToggles,
    keyed,
    runKey,
    toggleHint,
    toggleSeries,
    pruneHidden,
  }
}
