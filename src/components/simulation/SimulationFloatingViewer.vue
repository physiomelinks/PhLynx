<template>
  <Dialog
    v-model:visible="state.visible"
    :modal="false"
    :draggable="false"
    position="bottomright"
    :close-on-escape="false"
    :content-style="{ display: 'flex', flexDirection: 'column', minHeight: 0, padding: '0 12px 12px' }"
    :pt="{
      root: { class: ['simulation-floating-viewer', { 'simulation-floating-viewer--parked': !isCanvasShown }] },
      // The container the header's width is queried on, to make its buttons smaller as it narrows.
      // Its header drags it, as our own drag, which nothing under the window can take over.
      header: {
        style: { padding: '8px 12px', containerType: 'inline-size', cursor: 'move', touchAction: 'none' },
        onPointerdown: (event) => startHeaderDrag(event, event.currentTarget.closest('.simulation-floating-viewer')),
      },
    }"
    aria-label="Floating simulation viewer"
    @show="pinWhereShown"
  >
    <template #header>
      <!-- Too narrow for every button: those that don't fit go into a menu, as in the Simulation tab's toolbar. -->
      <div ref="head" class="viewer-head">
        <!-- The header drags the window; the grip shows where, and its controls don't drag it. -->
        <i class="pi pi-ellipsis-v viewer-grip" aria-hidden="true"></i>
        <!-- Pick a plot, or start a new one from the list's last option; the pencil edits its variables. -->
        <Select
          v-model="pickedPlot"
          :options="pickerOptions"
          option-label="name"
          option-value="id"
          size="small"
          class="viewer-chart-select"
          aria-label="Plot to show"
        >
          <template #option="{ option }">
            <span :class="{ 'viewer-new-plot': option.id === NEW_PLOT }">
              <i v-if="option.id === NEW_PLOT" class="pi pi-plus" aria-hidden="true"></i>
              {{ option.name }}
            </span>
          </template>
        </Select>
        <Button
          v-if="isEditablePlot"
          v-show="!hidden.has('edit')"
          icon="pi pi-pencil"
          text
          rounded
          size="small"
          :aria-label="`Edit the variables on ${shownPlotName}`"
          aria-haspopup="true"
          v-hint.top="'Edit this plot’s variables'"
          class="viewer-plot-edit"
          @click="(event) => plotEditor.toggle(event)"
        />
        <span class="viewer-spacer"></span>
        <ScopeSwitch
          v-model="isWholeModel"
          class="viewer-scope"
          aria-label="Simulate the whole model, not the selection"
          v-tooltip.top="isWholeModel ? 'Simulating the whole model' : `Simulating the selection (${selectedNodeIds.length})`"
        />
        <Button
          v-if="isRunning"
          icon="pi pi-stop"
          text
          rounded
          size="small"
          severity="danger"
          aria-label="Stop the simulation"
          v-hint.top="'Stop'"
          @click="stop"
        />
        <Button
          v-else
          text
          rounded
          size="small"
          :disabled="!canPlay"
          :aria-label="isWholeModel ? 'Simulate the whole model' : `Simulate the selection (${selectedNodeIds.length})`"
          v-tooltip.top="playHint"
          @click="play"
        >
          <template #icon><RunIcon class="viewer-run-icon" aria-hidden="true" /></template>
        </Button>
        <!-- Reruns the results as the model changes, rather than waiting for play. -->
        <Button
          v-show="!hidden.has('autoUpdate')"
          icon="pi pi-sync"
          :text="!isAutoUpdating"
          rounded
          size="small"
          :severity="isAutoUpdating ? 'primary' : 'secondary'"
          :aria-pressed="isAutoUpdating"
          aria-label="Auto-update"
          v-hint.top="autoUpdateHint"
          data-testid="viewer-auto-update"
          @mousedown.stop
          @click="isAutoUpdating = !isAutoUpdating"
        />
        <Button
          v-show="!hidden.has('sliders')"
          icon="pi pi-sliders-h"
          :text="!showSliders"
          rounded
          size="small"
          :severity="showSliders ? 'primary' : 'secondary'"
          :aria-pressed="showSliders"
          aria-label="Show the sliders"
          v-hint.top="'Sliders'"
          @click="showSliders = !showSliders"
        />
        <!-- Keeps the shown run's lines on the plot, as the Simulation tab's toolbar does. -->
        <Button
          v-show="!hidden.has('track')"
          icon="pi pi-bookmark"
          text
          rounded
          size="small"
          severity="secondary"
          :disabled="!!trackBlocker"
          :aria-label="`Track this run (${store.trackedRuns.length} of ${MAX_TRACKED_RUNS} tracked)`"
          v-tooltip.top="trackBlocker ?? `Track this run (${store.trackedRuns.length} of ${MAX_TRACKED_RUNS} tracked)`"
          @click="track"
        />
        <Button
          v-show="!hidden.has('tab')"
          icon="pi pi-window-maximize"
          text
          rounded
          size="small"
          severity="secondary"
          aria-label="Back to the Simulation tab"
          v-hint.top="'Back to the Simulation tab'"
          @click="returnToTab"
        />
        <Button
          v-if="hidden.size"
          ref="moreButton"
          icon="pi pi-ellipsis-h"
          text
          rounded
          size="small"
          severity="secondary"
          class="viewer-more"
          aria-label="More viewer actions"
          aria-haspopup="true"
          v-hint.top="'More'"
          @click="(event) => moreMenu.toggle(event)"
        />
        <Menu ref="moreMenu" :model="moreItems" popup />
      </div>
    </template>

    <Popover ref="plotEditor" @show="onEditorShow">
      <div class="viewer-plot-editor">
        <template v-if="plotId !== INSPECTION_PLOT.id">
          <div class="viewer-editor-head">
            <h3 class="viewer-editor-title">Variables on {{ shownPlotName }}</h3>
            <Button icon="pi pi-times" text rounded size="small" severity="secondary" aria-label="Close" @click="plotEditor.hide()" />
          </div>
          <ul v-if="shownSelections.length" class="viewer-plot-variables">
            <li v-for="selection in shownSelections" :key="selection.key">
              <span><span class="viewer-muted">{{ nodeName(selection.nodeId) }}/</span><strong>{{ selection.variableName }}</strong></span>
              <Button
                icon="pi pi-trash"
                text
                rounded
                size="small"
                severity="secondary"
                class="remove-button"
                :aria-label="`Stop plotting ${selection.variableName}`"
                v-hint.left="'Remove from the plot'"
                @click="settingsStore.setPlotConfig(removePlotSelection(settingsStore.plotConfig, selection.key))"
              />
            </li>
          </ul>

          <p v-if="plotNote" class="viewer-note" role="status">{{ plotNote }}</p>
          <!-- Last, as Add slider and Add plot are. The search shows when asked for. -->
          <AddFromSearch
            v-if="isAddingVariable"
            ref="variableSearchEl"
            :index="variableIndex"
            :filter="(entry) => entry.plottable"
            placeholder="Search for a variable…"
            :aria-label="`Add a variable to ${shownPlotName}`"
            close-label="Close the variable search"
            @pick="plotEntry"
            @close="isAddingVariable = false"
          />
          <Button v-else label="Add variable" icon="pi pi-plus" text size="small" class="viewer-add-variable" @click="startAddingVariable" />
        </template>
      </div>
    </Popover>

    <ProtocolResultsControls :with-inputs="false" class="viewer-protocol" />
    <!-- Rebuilt as the sliders show or hide, since a Splitter takes its panels as it mounts. -->
    <Splitter :key="showSliders ? 'with-sliders' : 'plot'" layout="vertical" class="viewer-body">
      <SplitterPanel :size="showSliders ? 60 : 100" :min-size="25" class="viewer-pane">
        <div ref="chartEl" class="viewer-chart">
          <FeaturePlot
            v-if="shownPredictionPlot"
            :title="shownPredictionPlot.title"
            :unit="shownPredictionPlot.unit"
            :x="shownPredictionPlot.x"
            :y-label="shownPredictionPlot.yLabel"
            :series="shownPredictionPlot.series"
            :height="chartHeight"
          />
          <template v-else-if="shownCharts.length">
            <SimulationPlot
              v-for="chart in shownCharts"
              :key="chart.key"
              :zoom-key="`floating:${chart.key}`"
              :title="chart.title"
              :title-parts="chart.titleParts"
              :unit="chart.unit"
              :x="chart.x ?? xAxis"
              :note="chart.note"
              :series="chart.series"
              :references="chart.references"
              legend-position="bottom"
              fill
              @legend-height="(height) => setLegendHeight(chart.key, height)"
            />
            <p v-if="plotId === SELECTION_PLOT_ID && selectionPlot.note.value" class="viewer-note">{{ selectionPlot.note.value }}</p>
          </template>
          <div v-else class="viewer-empty">
            <p>{{ emptyText }}</p>
            <Button
              v-if="isEditablePlot && !shownSelections.length"
              label="Add a variable"
              icon="pi pi-plus"
              size="small"
              outlined
              @click="(event) => plotEditor.toggle(event)"
            />
          </div>
        </div>
      </SplitterPanel>
      <SplitterPanel v-if="showSliders" :size="40" :min-size="15" class="viewer-pane viewer-sliders-pane">
        <SliderList
          class="viewer-sliders"
          with-picker
          :nodes="nodes"
          :scope-node-ids="store.scopeNodeIds"
          :keep-current="keepCurrent"
          @change="rerunForSliders"
        />
      </SplitterPanel>
    </Splitter>
  </Dialog>
</template>

<script setup>
/**
 * One plot of the results in a small window that floats over the canvas, as picture-in-picture does: pick
 * the plot in its header, drag it by the header, resize it from its corner (the plot follows), and keep it in
 * view while editing the model. It can show the sliders too, which rerun the shown scope as in the
 * Simulation tab, and track the shown run to keep its lines on the plot.
 */
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'

import Button from 'primevue/button'
import Dialog from 'primevue/dialog'
import Menu from 'primevue/menu'
import Select from 'primevue/select'
import Popover from 'primevue/popover'
import Splitter from 'primevue/splitter'
import ScopeSwitch from './ScopeSwitch.vue'
import SplitterPanel from 'primevue/splitterpanel'

import RunIcon from '../icons/RunIcon.vue'
import ProtocolResultsControls from './ProtocolResultsControls.vue'
import FeaturePlot from './FeaturePlot.vue'
import SimulationPlot from './SimulationPlot.vue'
import SliderList from './SliderList.vue'
import AddFromSearch from './AddFromSearch.vue'
import { useFloatingViewer } from '../../composables/useFloatingViewer'
import { useOverflowMenu } from '../../composables/useOverflowMenu'
import { useSimulationCharts } from '../../composables/useSimulationCharts'
import { SELECTION_PLOT_ID } from '../../services/bioView/autoPlot'
import { INSPECTION_PLOT, PROTOCOL_INPUTS_PLOT } from '../../services/simulation/plotSelections'
import { OBS_DATA_PLOT } from '../../services/simulation/protocolPlotGroups'
import { useAutoUpdate } from '../../composables/useAutoUpdate'
import { useSelectionAutoRun } from '../../composables/useSelectionAutoRun'
import { useSelectionPlot } from '../../composables/useSelectionPlot'
import { useSimulationRunner } from '../../composables/useSimulationRunner'
import { useSliderReruns } from '../../composables/useSliderReruns'
import { useTrackRun } from '../../composables/useTrackRun'
import { addPlot, plotVariable, removePlotSelection, resolveGroups } from '../../services/simulation/plotSelections'
import { MAX_TRACKED_RUNS } from '../../services/simulation/trackedRuns'
import { buildVariableIndex, componentLabelOf, resolvePlotTarget } from '../../services/simulation/variableIndex'
import { useInspectionModuleStore } from '../../stores/inspectionModuleStore'
import { useSimulationResultsStore } from '../../stores/simulationResultsStore'
import { useSimulationSettingsStore } from '../../stores/simulationSettingsStore'
import { startHeaderDrag } from '../../utils/headerDrag'

const props = defineProps({
  nodes: { type: Array, default: () => [] },
  // Whether the canvas it floats over is shown; on another page it waits, hidden but kept where it was and at its
  // size, for the canvas to return.
  isCanvasShown: { type: Boolean, default: true },
})

const { state, returnToTab } = useFloatingViewer()
const store = useSimulationResultsStore()
const { trackBlocker, track } = useTrackRun()
const settingsStore = useSimulationSettingsStore()
const inspectionStore = useInspectionModuleStore()
// Play works as in the Simulation tab, sharing its choice of the selection or the whole model, and its reading of the
// selection: a species focused in Bio view stands for its compartment and the proteins coupled to it.
const {
  nodes: flowNodes,
  edges: flowEdges,
  isRunning,
  isLoading,
  selectedNodeIds,
  scopeMode,
  blockedReason,
  canPlay,
  scopeNodes,
  play,
  stop,
  keepCurrent,
} = useSimulationRunner()
const { rerunForSliders } = useSliderReruns()
// Runs the canvas selection once it is chosen, while the box is open.
useSelectionAutoRun({ isActive: () => state.visible && props.isCanvasShown })
// With auto-update on, reruns the results as the model changes, while the box is open.
const { isAutoUpdating } = useAutoUpdate({ isActive: () => state.visible && props.isCanvasShown, canPlay, play })
const autoUpdateHint = computed(() =>
  isAutoUpdating.value ? 'Auto-update is on: the results rerun as the model changes' : 'Auto-update: rerun the results as the model changes'
)
// With auto-update on, the physiological view's selection is plotted as the sidebar plots it: a protein's flows, a
// compartment's concentrations, a membrane's potential, or what a species token clicked does.
const selectionPlot = useSelectionPlot(flowNodes, flowEdges)
const isFollowingSelection = computed(() => isAutoUpdating.value && selectionPlot.isOn.value)
const { charts: selectionPlotCharts } = useSimulationCharts(scopeNodes, { plotConfig: selectionPlot.plotConfig })
// Only its own plot: the charts of inspection modules and protocols are the workspace's.
const selectionCharts = computed(() => selectionPlotCharts.value.filter((chart) => chart.plotId === SELECTION_PLOT_ID))

const showSliders = ref(false)
const isWholeModel = computed({
  get: () => scopeMode.value === 'model',
  set: (value) => (scopeMode.value = value ? 'model' : 'selection'),
})
const playHint = computed(
  () =>
    blockedReason.value ??
    (isLoading.value
      ? 'Loading the simulator…'
      : isWholeModel.value
        ? 'Simulate the whole model'
        : `Simulate the selection (${selectedNodeIds.value.length})`)
)

// Showing the sliders makes the window taller, rather than squeezing the plot, with a divider between them
// to drag; hiding them gives the height back.
const SLIDERS_EXTRA_PX = 200
let addedHeight = 0
watch(showSliders, async (isShown) => {
  const element = document.querySelector('.simulation-floating-viewer')
  if (!element) return
  await nextTick()
  if (isShown) addedHeight = resizeBy(element, SLIDERS_EXTRA_PX)
  else {
    resizeBy(element, -addedHeight)
    addedHeight = 0
  }
})

/**
 * Makes the window taller or shorter, moving it up if it would run off the bottom of the page.
 *
 * @param {HTMLElement} element
 * @param {number} change - Pixels.
 * @returns {number} The change made, within the window's limits.
 */
function resizeBy(element, change) {
  const rect = element.getBoundingClientRect()
  const height = Math.max(240, Math.min(window.innerHeight * 0.9, rect.height + change))
  element.style.height = `${height}px`
  const overflow = rect.top + height - (window.innerHeight - 8)
  if (overflow > 0) element.style.top = `${Math.max(8, rect.top - overflow)}px`
  return height - rect.height
}
// The values a protocol set are one of its plots to pick, rather than shown on a toggle.
const { xAxis, charts, predictionPlotCharts } = useSimulationCharts(scopeNodes, { hasInputs: true })

// Every plot, empty ones too, so one can be picked and filled here; inspection outputs make one of their own.
const plotOptions = computed(() => {
  const plots = resolveGroups(settingsStore.plotConfig).map(({ id, name }) => ({ id, name }))
  if (isFollowingSelection.value) plots.unshift({ id: SELECTION_PLOT_ID, name: 'Selection' })
  // The values a protocol set, while they're shown.
  if (charts.value.some((chart) => chart.plotId === PROTOCOL_INPUTS_PLOT.id)) plots.push({ ...PROTOCOL_INPUTS_PLOT })
  if (charts.value.some((chart) => chart.plotId === INSPECTION_PLOT.id)) plots.push({ ...INSPECTION_PLOT })
  // A protocol run's obs_data plots, together, and each of its prediction plots.
  if (charts.value.some((chart) => chart.plotId === OBS_DATA_PLOT)) plots.push({ id: OBS_DATA_PLOT, name: 'obs_data' })
  return [...plots, ...predictionPlotCharts.value.map((chart) => ({ id: chart.key, name: `Prediction plot: ${chart.title}` }))]
})
// The plot shown: the one picked, or the first with something on it while that one is gone.
const plotId = ref(null)
watch(
  plotOptions,
  (plots) => {
    if (plots.some((plot) => plot.id === plotId.value)) return
    plotId.value = (charts.value[0]?.plotId ?? plots[0]?.id) || null
  },
  { immediate: true }
)
// A new selection, or a species token clicked, shows the Selection plot; another plot can be picked till the next one.
const selectionKey = computed(() =>
  isFollowingSelection.value ? selectionPlot.plotConfig.value.selections.map((selection) => selection.key).join('|') : null
)
watch(selectionKey, (key) => key !== null && (plotId.value = SELECTION_PLOT_ID), { immediate: true })
// The picker's last option starts a new plot rather than showing one.
const NEW_PLOT = '__new_plot__'
const pickerOptions = computed(() => [...plotOptions.value, { id: NEW_PLOT, name: 'New plot' }])
const pickedPlot = computed({
  get: () => plotId.value,
  set: (id) => (id === NEW_PLOT ? startNewPlot() : (plotId.value = id)),
})
const shownPlotName = computed(() => plotOptions.value.find((plot) => plot.id === plotId.value)?.name ?? 'the plot')
// A plot from an older workspace that mixes units makes several charts, shown one under another.
const shownCharts = computed(() =>
  plotId.value === SELECTION_PLOT_ID ? selectionCharts.value : charts.value.filter((chart) => chart.plotId === plotId.value)
)

// A legend below a plot takes its room from the drawing, so the window grows by as much, and shrinks back as
// legends go; resizing it by hand in between is kept.
const legendHeights = reactive(new Map())
/**
 * Notes the height of a chart's legend, or that it has none.
 *
 * @param {string} key - The chart's key.
 * @param {number} height - Pixels.
 */
const setLegendHeight = (key, height) => (height ? legendHeights.set(key, height) : legendHeights.delete(key))
const shownKeys = computed(() => new Set(shownCharts.value.map((chart) => chart.key)))
const totalLegendHeight = computed(() =>
  [...legendHeights].reduce((total, [key, height]) => total + (shownKeys.value.has(key) ? height : 0), 0)
)
let legendAddedHeight = 0
watch(totalLegendHeight, async (total) => {
  const element = document.querySelector('.simulation-floating-viewer')
  if (!element) return
  await nextTick()
  legendAddedHeight += resizeBy(element, total - legendAddedHeight)
})
const shownPredictionPlot = computed(() => predictionPlotCharts.value.find((chart) => chart.key === plotId.value) ?? null)
// The plots of the config, whose variables can be changed here; the others follow the run or the obs_data.
const isEditablePlot = computed(
  () => ![INSPECTION_PLOT.id, OBS_DATA_PLOT, SELECTION_PLOT_ID].includes(plotId.value) && !shownPredictionPlot.value
)
const emptyText = computed(() => {
  if (plotId.value === SELECTION_PLOT_ID) {
    if (selectionPlot.hint.value) return selectionPlot.hint.value
    return store.results ? 'The last run didn’t simulate the selection.' : 'Press play to see the selection’s flows, concentrations, amounts or potential.'
  }
  if (!shownSelections.value.length) return `Nothing on ${shownPlotName.value} yet.`
  return store.results ? `${shownPlotName.value}'s variables weren't in the last run.` : 'Press play to simulate it.'
})

// Changing what the plot shows, from the + beside its name.
const plotEditor = ref(null)
const plotNote = ref('')
const variableIndex = computed(() =>
  buildVariableIndex(props.nodes, {
    scopeNodeIds: store.scopeNodeIds,
    mapping: store.mapping,
    inspectionModules: inspectionStore.modules,
    inspectionOutputs: store.results ? store.inspectionOutputs : null,
  })
)
const shownSelections = computed(() => (settingsStore.plotConfig?.selections ?? []).filter((selection) => selection.groupId === plotId.value))
const nodesById = computed(() => new Map(props.nodes.map((node) => [node.id, node])))
const nodeName = (nodeId) => componentLabelOf(nodeId, nodesById.value)

// Whether the editor's search is open: as it opens on an empty plot, or when asked for.
const isAddingVariable = ref(false)
const variableSearchEl = ref(null)

/** Opens the editor with its search closed, to open from Add variable. */
function onEditorShow() {
  isAddingVariable.value = false
}

/** Opens the editor's search and puts the cursor in it. */
function startAddingVariable() {
  isAddingVariable.value = true
  focusVariableSearch()
}

/** Puts the cursor in the editor's search once it shows. */
async function focusVariableSearch() {
  await nextTick()
  variableSearchEl.value?.focus()
}

/**
 * Plots a picked variable on the shown plot, or on one in its units (see plotVariable), and shows that plot.
 *
 * @param {Object} entry
 */
function plotEntry(entry) {
  const target = resolvePlotTarget(entry, props.nodes, inspectionStore.modules)
  if (!target) return
  const { node, row } = target
  const result = plotVariable(settingsStore.plotConfig, node, row, plotId.value)
  settingsStore.setPlotConfig(result.plotConfig)
  plotNote.value = result.plotId === plotId.value ? '' : `${entry.name} (${row.units || 'no units'}) went on its own plot: a plot shows one unit.`
  plotId.value = result.plotId
  // After the click that picked it: removing the search mid-click would read as a click outside the
  // editor, closing it.
  setTimeout(() => (isAddingVariable.value = false), 0)
}

/** Starts an empty plot and shows it, to fill from the search. */
function startNewPlot() {
  const { plotConfig, id } = addPlot(settingsStore.plotConfig)
  settingsStore.setPlotConfig(plotConfig)
  plotId.value = id
  plotNote.value = ''
}

// The header's buttons that go into the more menu when the window is too narrow for them, the least used first. Play
// and the scope switch stay, as in the Simulation tab's toolbar.
const head = ref(null)
const hideable = computed(() => ['tab', 'track', 'sliders', 'autoUpdate', isEditablePlot.value && 'edit'].filter(Boolean))
const moreButton = ref(null)
// Play's button changes to stop and back, but keeps its width. The menu's items, for the buttons hidden, are in the
// header's order.
const { hidden, moreItems, moreMenu } = useOverflowMenu(head, hideable, {
  items: () => ({
    edit: {
      label: 'Edit this plot’s variables',
      icon: 'pi pi-pencil',
      // Beside the more button, as the menu item it was opened from goes with the menu.
      command: ({ originalEvent }) => plotEditor.value.toggle(originalEvent, moreButton.value?.$el),
    },
    autoUpdate: {
      label: isAutoUpdating.value ? 'Turn auto-update off' : 'Turn auto-update on',
      icon: 'pi pi-sync',
      command: () => (isAutoUpdating.value = !isAutoUpdating.value),
    },
    sliders: { label: showSliders.value ? 'Hide the sliders' : 'Show the sliders', icon: 'pi pi-sliders-h', command: () => (showSliders.value = !showSliders.value) },
    track: {
      label: `Track this run (${store.trackedRuns.length} of ${MAX_TRACKED_RUNS} tracked)`,
      icon: 'pi pi-bookmark',
      disabled: !!trackBlocker.value,
      command: track,
    },
    tab: { label: 'Back to the Simulation tab', icon: 'pi pi-window-maximize', command: returnToTab },
  }),
})

// The plot fills the space left to it, so resizing the window resizes the plot.
const chartEl = ref(null)
const chartAreaHeight = ref(300)
let resizeObserver = null
watch(chartEl, (element) => {
  resizeObserver?.disconnect()
  if (!element) return
  resizeObserver = new ResizeObserver(([entry]) => (chartAreaHeight.value = entry.contentRect.height))
  resizeObserver.observe(element)
})
onBeforeUnmount(() => resizeObserver?.disconnect())

// A feature plot's heading takes about 24px besides the drawing, which includes its axes; simulation plots fill
// the space themselves.
const CHART_CHROME_PX = 24
const chartHeight = computed(() =>
  Math.max(120, Math.round(chartAreaHeight.value / Math.max(1, shownCharts.value.length) - CHART_CHROME_PX))
)

/**
 * Pins the window where it opened, as a drag would, so resizing grows it from its corner rather than
 * against the edge of the page it starts against.
 */
function pinWhereShown() {
  const element = document.querySelector('.simulation-floating-viewer')
  if (!element) return
  const { left, top } = element.getBoundingClientRect()
  Object.assign(element.style, { position: 'fixed', left: `${left}px`, top: `${top}px`, margin: '0' })
}
</script>

<style scoped>
.viewer-run-icon {
  width: 1rem;
  height: 1rem;
}

.viewer-head {
  display: flex;
  align-items: center;
  gap: 4px;
  flex: 1;
  min-width: 0;
  margin-right: 4px;
}

.viewer-grip {
  flex-shrink: 0;
  padding: 4px 2px;
  color: var(--p-text-muted-color);
  cursor: move;
}

/* Narrows as the window does, down to enough to read a few letters of the plot's name; narrower still, the header's
   buttons go into its more menu instead. */
.viewer-chart-select {
  flex: 0 1 auto;
  min-width: 6rem;
}

.viewer-spacer {
  flex: 1;
}

/* Every button keeps its full circle: squeezed, their hover backgrounds would run together. */
.viewer-head > :deep(.p-button) {
  flex-shrink: 0;
}

/* Narrower: smaller buttons, closer together, as in the Simulation tab's toolbar. */
@container (max-width: 340px) {
  .viewer-head {
    gap: 2px;
  }

  .viewer-head :deep(.p-button-icon-only.p-button-sm) {
    width: 1.75rem;
    height: 1.75rem;
  }
}

.viewer-plot-edit {
  flex-shrink: 0;
}

.viewer-new-plot {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  color: var(--p-primary-color);
}

.viewer-scope {
  flex-shrink: 0;
  margin: 0 2px;
}

.viewer-protocol {
  flex-shrink: 0;
  padding: 0 0 6px;
}

.viewer-body {
  flex: 1;
  min-height: 0;
  border: none;
  background: transparent;
}

.viewer-pane {
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.viewer-sliders-pane {
  overflow-y: auto;
  padding-top: 8px;
}

.viewer-plot-editor {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 20rem;
  font-size: 0.8125rem;
}

.viewer-add-variable {
  align-self: flex-start;
}

.viewer-editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.viewer-editor-title {
  margin: 0;
  font-size: 0.8125rem;
  font-weight: 600;
}

.viewer-plot-variables {
  margin: 0;
  padding: 0;
  list-style: none;
}

.viewer-plot-variables li {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.viewer-muted,
.viewer-note {
  margin: 0;
  color: var(--p-text-muted-color);
}

.viewer-chart {
  flex: 1;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.viewer-empty {
  margin: auto 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  text-align: center;
  font-size: 0.8125rem;
  color: var(--p-text-muted-color);
}

.viewer-empty p {
  margin: 0;
}
</style>

<style>
/* Its first size, and resizable from its corner, as the Dialog itself isn't. Set here rather than as an
   inline style, which the Dialog would write back over a resize each time it renders. */
.simulation-floating-viewer {
  width: 460px;
  height: 400px;
  resize: both;
  overflow: hidden;
  min-width: 300px;
  min-height: 240px;
  max-width: 90vw;
  max-height: 90vh;
}

.simulation-floating-viewer--parked {
  display: none !important;
}
</style>
