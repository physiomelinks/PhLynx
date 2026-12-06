/**
 * The charts of a run's results (see useSimulationCharts): one chart per plot and unit, since one axis can't carry two;
 * variables from different instances share a chart when they share both. A series keeps its colour while it stays
 * plotted. Tracked runs' lines go under the live run's, beside the variables they show.
 */
import { spreadValues } from './axisAlignment'
import { INSPECTION_PLOT, PROTOCOL_INPUTS_PLOT, UNGROUPED_PLOT, resolveGroups } from './plotSelections'
import { INSPECTION_COMPONENT, isInspectionNodeId, readInspectionOutputId } from './variableIndex'
import { SLOT_COUNT, assignSeriesSlots, chunkSeries } from './seriesSlots'
import { runDash, runLabel } from './trackedRuns'
import { formatValue, unitSuffix } from './chartStyle'
import { readNodeSeries } from './variableMapping'
import { variableKey } from '../../utils/variableKeys'

/**
 * What says which series a run plots.
 *
 * @typedef {Object} SeriesOptions
 * @property {Array<Object>} nodes - The simulated instances.
 * @property {Array<Object>} selections - The plotted variables (the plot config's `selections`).
 * @property {boolean} plotInspectionModules - Whether the inspection modules' outputs are plotted.
 * @property {() => boolean} showsInputs - Whether a protocol run plots the values the protocol set; asked only of one.
 * @property {Map<string, {name: string, isStepped: boolean}>} protocolInputs - The values the protocol set.
 */

/**
 * Reads a run's values of a plotted variable, or of the variable a plot plots against: an instance's, or
 * an inspection module's output.
 *
 * @param {{nodeId: string, variableName: string}} reference
 * @param {{results: Object, mapping: Map}} run - The live run, a tracked one, or one experiment of a protocol run.
 * @param {Map<string, Object>} nodesById
 * @param {Map<string, Object>} outputsById - The run's inspection outputs.
 * @returns {{node: Object, name: string, unit: string, values: ArrayLike<number>}|null}
 */
export function readPlotted({ nodeId, variableName }, run, nodesById, outputsById) {
  // An inspection module's output put on a plot, as a variable of no instance.
  if (isInspectionNodeId(nodeId)) {
    const output = outputsById.get(readInspectionOutputId(nodeId))
    const series = output && run.results.variables.get(output.reportedName)
    return series ? { node: { id: nodeId, data: { name: INSPECTION_COMPONENT } }, name: output.name, unit: output.units, values: series.values } : null
  }
  const node = nodesById.get(nodeId)
  const series = node && readNodeSeries(run.results, run.mapping, node.id, variableName)
  return series ? { node, name: variableName, unit: series.unit || 'dimensionless', values: series.values } : null
}

/**
 * Reads a run's values of the variable a plot plots against, as a phase plot does.
 *
 * @param {Object} xAxis - The plot's `xAxis` (see setPlotXAxis).
 * @param {{results: Object, mapping: Map, inspectionOutputs: Array<Object>}} run
 * @param {Array<Object>} nodes - The simulated instances.
 * @returns {{node: Object, name: string, unit: string, values: ArrayLike<number>}|null}
 */
export const readPlotX = (xAxis, run, nodes) =>
  readPlotted(xAxis, run, new Map(nodes.map((node) => [node.id, node])), new Map(run.inspectionOutputs.map((output) => [output.id, output])))

/**
 * Says that a plot plots against the run's own x-axis, as the variable it is set to plot against has no
 * values in the run.
 *
 * @param {{nodeName: string, variableName: string}} reference
 * @param {{label: string}} xAxis - The run's own x-axis.
 * @returns {string}
 */
const missingXNote = (reference, xAxis) =>
  `${reference.nodeName}/${reference.variableName} isn’t in this run, so this plot is against ${xAxis.label || 'time'}.`

/**
 * Gets every series to plot from a run: the plotted variables of all the simulated instances, the values a protocol
 * set, then the inspection modules' outputs, each with the plot it belongs to.
 *
 * @param {{results: Object, mapping: Map, inspectionOutputs: Array<Object>}} run - The live run, a tracked one, or
 *   one experiment of a protocol run.
 * @param {SeriesOptions} options
 * @returns {Array<{key: string, plot: string, label: string, unit: string, values: ArrayLike<number>}>}
 */
export function collectSeriesOf(run, { nodes, selections, plotInspectionModules, showsInputs, protocolInputs }) {
  const { results } = run
  const nodesById = new Map(nodes.map((node) => [node.id, node]))
  const outputsById = new Map(run.inspectionOutputs.map((output) => [output.id, output]))
  const variables = selections.flatMap((selection) => {
    const plotted = readPlotted(selection, run, nodesById, outputsById)
    if (!plotted) return []
    const key = isInspectionNodeId(selection.nodeId) ? selection.key : variableKey(plotted.node.id, selection.variableName)
    return [{ key, plot: selection.groupId ?? '', ...plotted, label: selection.label ?? null }]
  })
  // Named as the variable search names them, instance/variable, unless the plot names them itself.
  const labelled = variables.map(({ node, name, label, ...series }) =>
    label
      ? { ...series, component: null, name: label, label }
      : { ...series, component: node.data.name, name, label: `${node.data.name}/${name}` }
  )
  // Inspection modules plot only when the settings ask for them.
  const outputs = (plotInspectionModules ? run.inspectionOutputs : []).flatMap((output) => {
    const series = results.variables.get(output.reportedName)
    if (!series) return []
    return [
      {
        key: `inspection::${output.id}`,
        plot: INSPECTION_PLOT.id,
        component: null,
        name: output.name,
        label: output.name,
        unit: output.units,
        values: series.values,
      },
    ]
  })
  // The values the protocol set, as the model ran with them; a tracked run is never a protocol's.
  const inputs = run.isProtocolRun && showsInputs()
    ? [...protocolInputs].flatMap(([parameter, { name, isStepped }]) => {
        const series = results.variables.get(name)
        if (!series) return []
        const separator = parameter.indexOf('/')
        return [{
          key: `protocol::${parameter}`,
          plot: PROTOCOL_INPUTS_PLOT.id,
          component: separator > 0 ? parameter.slice(0, separator) : null,
          name: parameter.slice(separator + 1),
          label: parameter,
          unit: series.unit || 'dimensionless',
          values: series.values,
          // A number held through each sub-experiment is drawn as steps rather than ramps between points.
          isStepped,
        }]
      })
    : []
  return [...labelled, ...inputs, ...outputs]
}

/**
 * Gets every series to plot: the shown results', or with every experiment shown at once, each experiment's on their
 * shared time axis, named and coloured by experiment.
 *
 * @param {Object} live - The live run (see buildPlotCharts).
 * @param {Object|null} shared - Every experiment of a protocol run at once, or null.
 * @param {SeriesOptions} options
 * @returns {Array<Object>} As collectSeriesOf gives them.
 */
function collectSeries(live, shared, options) {
  const family = live.results?.family
  if (!shared && family?.curves?.length) {
    const unit = unitSuffix(family.unit)
    // A curve per value of the family's parameter, each named for its value.
    return family.curves.flatMap((curve, i) => {
      const run = { ...live, results: { ...live.results, variables: curve.variables } }
      return collectSeriesOf(run, options).map((series) => ({
        ...series,
        key: `${series.key}@f${i}`,
        variableKey: series.key,
        variableLabel: series.label,
        curve: i,
        curveRun: run,
        label: `${live.results.familyLabel ?? family.name} = ${formatValue(curve.value)}${unit}`,
      }))
    })
  }
  if (!shared) return collectSeriesOf(live, options)
  return shared.experiments.flatMap((results, e) =>
    collectSeriesOf({ ...live, results }, options).map((series) => ({
      ...series,
      key: `${series.key}#e${e}`,
      variableLabel: series.label,
      experiment: e,
      label: `${series.label} · ${shared.names[e]}`,
      values: spreadValues(series.values, shared.positions[e], shared.times.length),
    }))
  )
}

/**
 * Names a chart: its series when few, as instance/variable paths, else its plot.
 *
 * @param {Array<{label: string, component: string|null, name: string}>} series
 * @param {string} plotName
 * @returns {{title: string, titleParts: Array<{component: string|null, name: string}>|null}}
 */
const titleFor = (series, plotName) =>
  series.length <= 3
    ? { title: series.map((item) => item.label).join(', '), titleParts: series.map(({ component, name }) => ({ component, name })) }
    : { title: `${plotName} (${series.length} variables)`, titleParts: null }

/**
 * Builds the charts of the shown results, one per plot and unit, with each series' colour.
 *
 * @param {Object} inputs
 * @param {{results: Object, mapping: Map, inspectionOutputs: Array<Object>, isProtocolRun: boolean}} inputs.live - The
 *   live run.
 * @param {Object|null} inputs.plotConfig - The plots charted.
 * @param {Object} inputs.xAxis - The run's own x-axis (see useSimulationCharts).
 * @param {Object|null} inputs.overlay - Every experiment of a protocol run at once, or null.
 * @param {ArrayLike<number>} inputs.liveVoi - The live run's VoI values, as shown.
 * @param {(voi: ArrayLike<number>, values: ArrayLike<number>) => ArrayLike<number>} inputs.align - Puts a run's values
 *   on the shared VoI axis.
 * @param {Array<Object>} inputs.shownRuns - The tracked runs shown, with their `voiValues`.
 * @param {boolean} inputs.isLiveRunVisible
 * @param {Map<string, number>} inputs.previousSlots - The series' colours so far.
 * @param {SeriesOptions} inputs.seriesOptions
 * @returns {{charts: Array<Object>, slots: Map<string, number>}} The charts, and the series' colours to keep.
 */
export function buildPlotCharts({ live, plotConfig, xAxis, overlay, liveVoi, align, shownRuns, isLiveRunVisible, previousSlots, seriesOptions }) {
  // Named as the plot cards name them, even for an imported config that lists no plots.
  const groups = resolveGroups(plotConfig)
  const plotNames = new Map(groups.map((group) => [group.id, group.name]))
  plotNames.set(INSPECTION_PLOT.id, INSPECTION_PLOT.name)
  plotNames.set(PROTOCOL_INPUTS_PLOT.id, PROTOCOL_INPUTS_PLOT.name)
  // The results first, then the values the protocol set, when they're shown.
  const plotOrder = new Map([...groups.map((group, index) => [group.id, index]), [PROTOCOL_INPUTS_PLOT.id, groups.length]])
  // A plot against a variable, as a phase plot is, takes its x values from the same run. One solve has a single
  // point, so it lists its values instead, as every other plot does; every experiment of a protocol at once share
  // only their time axis, so they plot against it.
  const plotXAxes = new Map()
  for (const group of groups) {
    if (!group.xAxis || xAxis.isSteadyState || overlay) continue
    const plotted = readPlotX(group.xAxis, live, seriesOptions.nodes)
    plotXAxes.set(
      group.id,
      plotted && {
        key: group.xAxis.key,
        label: `${plotted.node.data.name}/${plotted.name}`,
        unit: plotted.unit,
        values: plotted.values,
        isPhase: true,
        // When each point is, for the readout: the run's own x-axis, its VoI or a sweep's parameter.
        run: { label: xAxis.label, unit: xAxis.unit, values: liveVoi },
      }
    )
  }

  const byPlotAndUnit = new Map()
  // Charts follow the plots' order; inspection outputs, then anything not on a plot, come last.
  const ordered = collectSeries(live, overlay, seriesOptions)
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (plotOrder.get(a.item.plot) ?? groups.length) - (plotOrder.get(b.item.plot) ?? groups.length) || a.index - b.index)
    .map(({ item }) => item)
  for (const item of ordered) {
    // A family's curves of each variable make a chart of their own, coloured by the family's value.
    const id = `${item.plot}#${item.unit}${item.variableKey ? `#${item.variableKey}` : ''}`
    if (!byPlotAndUnit.has(id)) byPlotAndUnit.set(id, { plot: item.plot, unit: item.unit, series: [] })
    byPlotAndUnit.get(id).series.push(item)
  }

  // Each tracked run's values by series key, and its VoI values; a variable it didn't simulate has no line.
  const runs = shownRuns.map((run) => ({ run, values: new Map(collectSeriesOf(run, seriesOptions).map((item) => [item.key, item.values])) }))

  const nextSlots = new Map()
  const result = []
  // A plot normally makes one chart; one that mixes units, or holds more series than colours, makes several.
  const chartsPerPlot = new Map()
  for (const [, { plot, series }] of byPlotAndUnit) chartsPerPlot.set(plot, (chartsPerPlot.get(plot) ?? 0) + chunkSeries(series).length)
  const unitsPerPlot = new Map()
  for (const [, { plot, unit }] of byPlotAndUnit) unitsPerPlot.set(plot, (unitsPerPlot.get(plot) ?? new Set()).add(unit))
  for (const [id, { plot, unit, series }] of byPlotAndUnit) {
    const chunks = chunkSeries(series)
    chunks.forEach((group, index) => {
      const plotName = plotNames.get(plot) ?? UNGROUPED_PLOT.name
      const parts = [unitsPerPlot.get(plot).size > 1 ? unit : null, chunks.length > 1 ? String(index + 1) : null].filter(Boolean)
      const isFamily = group[0].curve != null
      // A family's colour says which value of its parameter a curve is, the same on every chart.
      const slots = isFamily ? new Map(group.map((item) => [item.key, item.curve % SLOT_COUNT])) : assignSeriesSlots(previousSlots, group.map((item) => item.key))
      if (!isFamily) slots.forEach((slot, key) => nextSlots.set(key, slot))
      // One variable over every experiment: named once in the title, its lines by experiment, each experiment in
      // its own colour on every chart.
      const isOneVariable = overlay && new Set(group.map((item) => item.variableLabel)).size === 1
      if (isOneVariable) {
        for (const item of group) {
          item.label = overlay.names[item.experiment]
          slots.set(item.key, item.experiment % SLOT_COUNT)
        }
      }
      const named = isOneVariable || isFamily ? [{ ...group[0], label: group[0].variableLabel }] : group
      const title = titleFor(named, plotName)
      // A phase plot's lines each go against their own run's x values, as they needn't share points.
      const phaseX = plotXAxes.get(plot) ?? null
      const phaseGroup = groups.find((item) => item.id === plot)
      // Tracked runs first, so the live run's lines are drawn over theirs.
      const tracked = runs.flatMap(({ run, values }) => {
        const runX = phaseX && readPlotX(phaseGroup.xAxis, run, seriesOptions.nodes)
        if (phaseX && !runX) return []
        return group.flatMap((item) =>
          values.has(item.key)
            ? [
                {
                  key: `${run.id}::${item.key}`,
                  label: runLabel(item.label, run.number, run.name),
                  variableLabel: item.label,
                  // The live run's line of the same variable, so hiding the variable hides both.
                  liveKey: item.key,
                  values: phaseX ? values.get(item.key) : align(run.voiValues, values.get(item.key)),
                  ...(phaseX && { xValues: runX.values, runValues: run.voiValues }),
                  slot: slots.get(item.key),
                  run: { number: run.number, name: run.name ?? null, dash: runDash(run.number) },
                },
              ]
            : []
        )
      })
      const shown = isLiveRunVisible
        ? group.map((item) => ({
            key: item.key,
            label: item.label,
            variableLabel: item.variableLabel ?? item.label,
            values: phaseX ? item.values : align(liveVoi, item.values),
            // A family's curve, on a phase plot, against its own values of the plot's x variable.
            ...(phaseX && item.curveRun && { xValues: readPlotX(phaseGroup.xAxis, item.curveRun, seriesOptions.nodes)?.values ?? phaseX.values }),
            slot: slots.get(item.key),
            run: null,
            // Every experiment of a protocol shown at once: which one the line is.
            experiment: item.experiment ?? null,
            isStepped: !!item.isStepped,
          }))
        : []
      result.push({
        key: `${id}#${index}`,
        plotId: plot,
        ...title,
        // Each variable's colour, for the title to show it.
        titleParts: title.titleParts?.map((part, partIndex) => ({ ...part, key: named[partIndex].key, slot: slots.get(named[partIndex].key) })) ?? null,
        // The plot's name, with what tells its charts apart when it makes several.
        plotLabel: chartsPerPlot.get(plot) > 1 && parts.length ? `${plotName} (${parts.join(', ')})` : plotName,
        unit,
        // Null to plot against the run's own x-axis: its VoI, or a sweep's parameter.
        x: phaseX,
        // Says so when the plot is set to plot against a variable the run has no values for.
        note: plotXAxes.has(plot) && !phaseX ? missingXNote(phaseGroup.xAxis, xAxis) : null,
        series: [...tracked, ...shown],
      })
    })
  }
  const slotsKept = new Map([...previousSlots, ...nextSlots])
  // A variable drawn as a family's curves has no one colour, as the plot list's swatches would show it.
  for (const item of ordered) if (item.variableKey) slotsKept.delete(item.variableKey)
  return { charts: result, slots: slotsKept }
}
