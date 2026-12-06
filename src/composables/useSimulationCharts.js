/**
 * The charts of a run's results, as every simulation view shows them: the plotted variables of the simulated
 * instances, the values a protocol set when asked for, then the inspection modules' outputs, one chart per plot and
 * unit; after them, a protocol run's obs_data plots, and its prediction plots. Tracked runs' lines go under the live
 * run's, beside the variables they show.
 */
import { computed, unref } from 'vue'
import { computePlotSeries, listPredictionPlots, nameExperiment } from '@physiomelinks/protocol-kit'

import { findSegments, mergeTimes, spreadValues } from '../services/simulation/axisAlignment'
import { buildPlotCharts } from '../services/simulation/plotCharts'
import { addInputUnits, buildPredictionPlotCharts } from '../services/simulation/predictionPlotCharts'
import { buildObsDataCharts } from '../services/simulation/protocolPlotGroups'
import { findProtocolTarget } from '../services/simulation/protocolTargets'
import { alignVoi, displayVoi } from '../services/simulation/trackedRuns'
import { useAppSettings } from './useAppSettings'
import { ALL_EXPERIMENTS, useProtocolStore } from '../stores/protocolStore'
import { selectExperiment, useSimulationResultsStore } from '../stores/simulationResultsStore'
import { useSimulationSettingsStore } from '../stores/simulationSettingsStore'

/**
 * Builds the charts of the shown results.
 *
 * @param {import('vue').Ref<Array<Object>>|Array<Object>} scopeNodes - The simulated instances.
 * @param {{hasInputs?: boolean, plotConfig?: import('vue').Ref<Object|null>|Object|null}} [options] - `hasInputs`
 *   charts the values a protocol set whether or not they're asked for, for a view that shows one chart at a time;
 *   `plotConfig` charts a view's own plots in place of the workspace's.
 * @returns {{xAxis: import('vue').ComputedRef<Object>, charts: import('vue').ComputedRef<Array<Object>>,
 *   predictionPlotCharts: import('vue').ComputedRef<Array<Object>>}} `charts` end with the obs_data's plots (see
 *   buildObsDataCharts), with their `references`; `predictionPlotCharts` as FeaturePlot takes them.
 */
export function useSimulationCharts(scopeNodes, { hasInputs = false, plotConfig = null } = {}) {
  const store = useSimulationResultsStore()
  const protocolStore = useProtocolStore()
  const simulationSettingsStore = useSimulationSettingsStore()
  const { settings } = useAppSettings()
  const getPlotConfig = () => unref(plotConfig) ?? simulationSettingsStore.plotConfig

  // Every experiment of a protocol run at once, on one time axis: their times together, and where each one's are.
  const overlay = computed(() => {
    const experiments = store.protocolResults?.experiments ?? []
    if (protocolStore.activeExperiment !== ALL_EXPERIMENTS || experiments.length < 2) return null
    const shown = experiments.map((_, e) => selectExperiment(store.protocolResults, e))
    const { times, positions } = mergeTimes(shown.map(({ voi }) => voi.values))
    const names = shown.map((_, e) => protocolStore.view?.experiments[e]?.label ?? nameExperiment(e))
    return { experiments: shown, times, positions, names }
  })

  // The tracked runs shown, each with the values of the variable of integration (VoI) its charts show. A protocol run
  // isn't compared with them (see trackBlocker).
  const shownRuns = computed(() =>
    store.protocolResults
      ? []
      : store.trackedRuns
          .filter((run) => run.isVisible)
          .map((run) => ({ ...run, voiValues: displayVoi(run.results, run.settings ?? simulationSettingsStore.simulationSettings).values }))
  )

  // Plots that start after the solve does, to let the model settle, count the VoI from their start: 0. A protocol's
  // experiments already count from the end of their warm-up.
  const liveVoi = computed(() =>
    store.protocolResults
      ? { values: store.results?.voi?.values ?? new Float64Array(), offset: 0 }
      : displayVoi(store.results, simulationSettingsStore.simulationSettings)
  )

  // One VoI axis for the runs shown, which is the live run's while they share it. A hidden live run's
  // points are left out, so tracked runs with the same points still draw without gaps. Every experiment of a
  // protocol run shown at once is already spread over their shared axis.
  const voiAxis = computed(() => {
    if (overlay.value) return { values: overlay.value.times, align: (_, values) => values }
    const runVoi = shownRuns.value.map((run) => run.voiValues)
    if (!store.isLiveRunVisible && runVoi.length) return alignVoi(runVoi[0], runVoi.slice(1))
    return alignVoi(liveVoi.value.values, runVoi)
  })

  const xAxis = computed(() => {
    if (overlay.value) {
      const voi = overlay.value.experiments[0].voi
      return { label: voi.name.split('/').pop(), unit: voi.unit, values: overlay.value.times, offset: 0, segments: [], isSteadyState: false, isSweep: false }
    }
    const voi = store.results?.voi
    // A sweep's x-axis is the swept parameter, which displayVoi leaves as it is.
    const isSweep = !!store.results?.isSweep
    return {
      label: isSweep ? store.results.sweepLabel : voi?.name.split('/').pop() ?? '',
      unit: voi?.unit ?? '',
      values: voiAxis.value.values,
      // Where 0 is in the run's own VoI, when it isn't the same.
      offset: liveVoi.value.offset,
      segments: findSegments(store.results?.subs, voi?.values ?? new Float64Array()),
      // A model without ODEs is solved once: one value per variable, and no VoI to plot them against.
      isSteadyState: !!store.results?.isSteadyState && !isSweep,
      isSweep,
      // What a sweep of a model with ODEs read from each time course (see sweepReadouts.js).
      readout: (isSweep && store.results.readout) || null,
    }
  })

  // One chart per plot and unit (see buildPlotCharts).
  const plotCharts = computed(() => {
    const previousSlots = store.getSeriesSlots()
    if (!store.results) return []
    const { charts, slots } = buildPlotCharts({
      live: { results: store.results, mapping: store.mapping, inspectionOutputs: store.inspectionOutputs, isProtocolRun: !!store.protocolResults },
      plotConfig: getPlotConfig(),
      xAxis: xAxis.value,
      overlay: overlay.value,
      liveVoi: liveVoi.value.values,
      align: voiAxis.value.align,
      shownRuns: shownRuns.value,
      isLiveRunVisible: store.isLiveRunVisible,
      previousSlots,
      seriesOptions: {
        nodes: unref(scopeNodes),
        selections: getPlotConfig()?.selections ?? [],
        plotInspectionModules: settings.plotInspectionModules,
        showsInputs: () => hasInputs || protocolStore.isShowingInputs,
        protocolInputs: store.protocolInputs,
      },
    })
    store.setSeriesSlots(slots)
    return charts
  })

  // The experiments' names, as the picker names them.
  const experimentNames = computed(() =>
    (store.protocolResults?.experiments ?? []).map((_, e) => protocolStore.view?.experiments[e]?.label ?? nameExperiment(e))
  )

  // The obs_data's variables, for the experiment shown or all of them, with their data items' obs and calc lines.
  const obsDataCharts = computed(() => {
    const experiments = store.protocolResults?.experiments ?? []
    const document = protocolStore.source?.document
    if (!experiments.length || !store.results || document == null) return []
    const shared = overlay.value
    const shownIndex = Math.min(Math.max(protocolStore.activeExperiment, 0), experiments.length - 1)
    const shown = shared
      ? experiments.map((results, e) => ({ experiment: e, name: shared.names[e], results, place: (values) => spreadValues(values, shared.positions[e], shared.times.length) }))
      : [{ experiment: shownIndex, name: experimentNames.value[shownIndex], results: experiments[shownIndex], place: (values) => values }]
    const nodes = unref(scopeNodes)
    const mapping = store.mapping ?? new Map()
    const variables = experiments[0].variables
    // As the features' operands are found, those the run kept first.
    const resolve = (qname) => store.featureOperands.get(qname) ?? findProtocolTarget(String(qname), { nodes, mapping, variables })
    return buildObsDataCharts({ document, shown, resolve, features: store.features, dataItemFeatures: store.dataItemFeatures })
  })

  const charts = computed(() => [...plotCharts.value, ...obsDataCharts.value])

  // The obs_data's prediction plots, each of its features paired across the experiments; plots only.
  const predictionPlotCharts = computed(() => {
    const document = protocolStore.source?.document
    if (!store.protocolResults || !store.features.length || !listPredictionPlots(document).length) return []
    // An input's unit, as the run reported the variable that shows it.
    const variables = store.protocolResults.experiments[0]?.variables
    const unitOf = (parameter) => variables?.get(store.protocolInputs.get(parameter)?.name)?.unit ?? ''
    const plots = addInputUnits(computePlotSeries(document, store.features), listPredictionPlots(document), unitOf)
    return buildPredictionPlotCharts(plots, experimentNames.value)
  })

  return { xAxis, charts, predictionPlotCharts }
}
