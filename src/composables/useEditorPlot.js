/**
 * The instance editor's Plot tab: its own single plot, which follows the instance's variables through the math's
 * renames, plots a variable clicked in the math, and can be added to the workspace's plots.
 */

import { computed, ref, watch } from 'vue'

import { useNodeDataHistory } from './useNodeDataHistory'
import {
  appendPlot,
  createSinglePlotConfig,
  getNodePlotEntries,
  renamePlotVariables,
  replacePlotSelections,
  resolvePlotConfig,
} from '../services/simulation/plotSelections'
import { FLOW_IDS } from '../utils/constants'
import { variableRowOf } from '../utils/variables'

/**
 * The Plot tab's plot and what the editor does with it.
 *
 * @param {Object} options
 * @param {Object} options.instance - The instance as edited: `id` and `initialName` (refs of the props), `name` (ref
 *   of the name typed), `node` (ref of the node as the workspace holds it) and `rows` (ref of the parameter rows).
 * @param {Object} options.view - `activeTab` and `rightCollapsed` (refs), so a click plots only while the tab shows.
 * @param {Object} options.workspace - `nodes` (ref) and `simulationSettingsStore`, which holds the workspace's plots.
 * @param {import('vue').Ref<Array<{name: string, savedName: string}>>} options.trackedNames - The plotted variables'
 *   names as the math session renames them (see useMathSession's `plotVariables`).
 * @returns {{editorPlotConfig: import('vue').Ref<Object>, simulationPanelRef: import('vue').Ref, plotNotice:
 *   import('vue').Ref<string>, plottedCount: import('vue').ComputedRef<number>, getEditorPlotNames: Function,
 *   followSavedNames: Function, clearPlotNotice: Function, plotClickedVariable: Function, sendPlotHint:
 *   import('vue').ComputedRef<string>, sendPlotToWorkspace: Function, renamedPlotEntries: Function}}
 */
export function useEditorPlot({ instance, view, workspace, trackedNames }) {
  const { id, initialName, name: editableName, node: instanceNode, rows: parameterRows } = instance
  const { activeTab, rightCollapsed } = view
  const { nodes, simulationSettingsStore } = workspace

  /**
   * Gets the plotted variables' new names by the names they were saved under.
   *
   * @returns {Map<string, string>}
   */
  function trackedRenames() {
    return new Map(trackedNames.value.map(({ savedName, name }) => [savedName, name]))
  }

  // The Plot tab's own single plot, made afresh on each open and never saved.
  const editorPlotConfig = ref(createSinglePlotConfig())
  const simulationPanelRef = ref(null)
  // Says why a clicked variable wasn't plotted.
  const plotNotice = ref('')
  let plotNoticeTimer = null

  /** How many variables the Plot tab's plot shows. */
  const plottedCount = computed(() => editorPlotConfig.value.selections?.length ?? 0)

  /**
   * Gets the names of the instance's variables the Plot tab's plot shows or plots against.
   *
   * @returns {Array<string>}
   */
  function getEditorPlotNames() {
    const axisNames = (editorPlotConfig.value.groups ?? [])
      .map((group) => group.xAxis)
      .filter((xAxis) => xAxis?.nodeId === id.value)
      .map((xAxis) => xAxis.variableName)
    return [...getNodePlotEntries(editorPlotConfig.value, id.value).map(({ name }) => name), ...axisNames]
  }

  // Variables joining the Plot tab's plot are followed through the math's renames too, so an Apply keeps them.
  watch(getEditorPlotNames, (names) => {
    const tracked = new Set(trackedNames.value.map(({ savedName }) => savedName))
    const added = [...new Set(names)].filter((name) => !tracked.has(name))
    if (added.length) trackedNames.value = [...trackedNames.value, ...added.map((name) => ({ name, savedName: name }))]
  })

  /**
   * Gives a plot under the names a save gave the instance's variables, without those it no longer has.
   *
   * @param {Object} plotConfig
   * @returns {Object}
   */
  function followSavedNames(plotConfig) {
    const renamed = trackedRenames()
    return resolvePlotConfig(renamePlotVariables(plotConfig, id.value, renamed), nodes.value)
  }

  /**
   * Shows a note in the Plot tab's toolbar for a few seconds.
   *
   * @param {string} text
   */
  function showPlotNotice(text) {
    plotNotice.value = text
    clearTimeout(plotNoticeTimer)
    plotNoticeTimer = setTimeout(() => (plotNotice.value = ''), 5000)
  }

  /** Hides the Plot tab's note, as the editor closes. */
  function clearPlotNotice() {
    clearTimeout(plotNoticeTimer)
    plotNotice.value = ''
  }

  /**
   * Plots a variable clicked in the math alone, while the Plot tab shows, running the model when
   * no results of its scope are shown. Runs use the saved instance, so only its variables can be plotted.
   *
   * @param {string} name
   * @param {Object} [options]
   * @param {boolean} [options.isUnsaved] - The variable is a diagram element's that the math doesn't have until saved.
   */
  function plotClickedVariable(name, { isUnsaved = false } = {}) {
    if (activeTab.value !== 'plot' || rightCollapsed.value) return
    const node = instanceNode.value
    const row = variableRowOf(node, name)
    if (!row) {
      const isMathVariable = parameterRows.value.some((candidate) => candidate.name === name)
      if (isUnsaved || isMathVariable) showPlotNotice(`Save to plot ${name}`)
      return
    }
    plotNotice.value = ''
    editorPlotConfig.value = replacePlotSelections(editorPlotConfig.value, node, row)
    simulationPanelRef.value?.ensureResults()
  }

  const { recordEdit: recordWorkspaceEdit } = useNodeDataHistory(FLOW_IDS.MAIN)
  const sendPlotHint = computed(() =>
    plottedCount.value ? 'Add this plot to the workspace’s plots' : 'Plot a variable first',
  )

  /**
   * Adds the Plot tab's plot to the workspace's plots, as one undo step, under the names the saved instance gives its
   * variables. Those the workspace already plots stay where they are.
   */
  async function sendPlotToWorkspace() {
    const before = simulationSettingsStore.plotConfig
    const { plotConfig, addedCount, skippedCount } = appendPlot(
      before,
      followSavedNames(editorPlotConfig.value),
      editableName.value || initialName.value,
    )
    if (!addedCount) {
      showPlotNotice(skippedCount ? 'Already in the workspace’s plots' : 'Nothing to add: save to plot new variables')
      return
    }
    const states = { before: JSON.stringify(before ?? null), after: JSON.stringify(plotConfig) }
    await recordWorkspaceEdit({
      type: 'send-editor-plot',
      nodeIds: [],
      keys: [],
      apply: () => simulationSettingsStore.setPlotConfig(plotConfig),
      library: {
        isAt: (side) => JSON.stringify(simulationSettingsStore.plotConfig ?? null) === states[side],
        restore: (side) => simulationSettingsStore.setPlotConfig(JSON.parse(states[side])),
      },
    })
    const skipped = skippedCount ? ` (${skippedCount} already plotted)` : ''
    showPlotNotice(`Added to the workspace’s plots${skipped}`)
  }

  /**
   * Gets the instance's plotted variables under the names this save gives them, following the math's renames.
   *
   * @returns {Array<{name: string, groupId: string|null}>}
   */
  function renamedPlotEntries() {
    const renamed = trackedRenames()
    return getNodePlotEntries(simulationSettingsStore.plotConfig, id.value).map((entry) => ({
      ...entry,
      name: renamed.get(entry.name) ?? entry.name,
    }))
  }

  return {
    editorPlotConfig,
    simulationPanelRef,
    plotNotice,
    plottedCount,
    getEditorPlotNames,
    followSavedNames,
    clearPlotNotice,
    plotClickedVariable,
    sendPlotHint,
    sendPlotToWorkspace,
    renamedPlotEntries,
  }
}
