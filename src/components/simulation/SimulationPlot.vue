<template>
  <figure class="simulation-plot" :class="{ 'is-fill': fill }" data-testid="simulation-plot">
    <!-- The unit is the y-axis's title, or with no axis, as a steady state's list has none, in the heading. -->
    <PlotHead :unit="x.isSteadyState ? unit : ''">
      <template v-if="titleParts">
        <template v-for="(part, index) in titleParts" :key="index"
          ><span v-if="index" class="plot-title-separator">, </span
          ><!-- A span rather than a button, so the title's ellipsis can cut a long name rather than drop it whole. --><span
            v-if="titleToggles[index]"
            role="button"
            tabindex="0"
            class="plot-key-toggle"
            :class="{ 'is-hidden': isHidden(titleToggles[index]) }"
            :aria-pressed="!isHidden(titleToggles[index])"
            :title="toggleHint(titleToggles[index])"
            @click="toggleSeries(titleToggles[index])"
            @keydown.enter.prevent="toggleSeries(titleToggles[index])"
            @keydown.space.prevent="toggleSeries(titleToggles[index])"
            ><span class="plot-key-swatch plot-title-swatch" :style="{ background: colourOf(titleToggles[index]) }" aria-hidden="true"></span
            ><span v-if="part.component" class="plot-title-component">{{ part.component }}/</span><span>{{ part.name }}</span></span
          ><template v-else
            ><span v-if="titleParts.length > 1 && part.slot !== undefined" class="plot-key-swatch plot-title-swatch" :style="{ background: colourOf(part) }" aria-hidden="true"></span
            ><span v-if="part.component" class="plot-title-component">{{ part.component }}/</span><span>{{ part.name }}</span></template
          ></template
        >
      </template>
      <template v-else>{{ title }}</template>
      <!-- What the x-axis is, when it isn't time: a phase plot's variable, or a sweep's parameter. -->
      <span v-if="againstLabel" class="plot-title-against"> vs {{ againstLabel }}{{ readoutNote }}</span>
    </PlotHead>
    <p v-if="note" class="plot-note">{{ note }}</p>
    <!-- With tracked runs, the title names the variables, and this which runs the lines are from: the live run
      solid, tracked runs dashed. -->
    <ul v-if="runKey.length && !x.isSteadyState" class="plot-key" aria-label="Runs">
      <li v-for="item in runKey" :key="item.number">
        <button
          type="button"
          class="plot-key-toggle"
          :class="{ 'is-hidden': isHidden(item) }"
          :aria-pressed="!isHidden(item)"
          :title="toggleHint(item)"
          @click="toggleSeries(item)"
        >
          <RunSwatch v-if="item.dash" :colour="chrome.text" :dash="item.dash" /><span v-else class="plot-key-swatch" :style="{ background: chrome.text }" aria-hidden="true"></span
          >{{ item.label }}
        </button>
      </li>
    </ul>
    <!-- A steady state has one value per variable and no time to plot them against. -->
    <ul v-if="x.isSteadyState" class="plot-values">
      <li v-for="item in readoutOrder" :key="item.key">
        <RunSwatch v-if="item.run" :colour="colourOf(item)" :dash="item.run.dash" />
        <span v-else class="plot-key-swatch" :style="{ background: colourOf(item) }" aria-hidden="true"></span>
        <span class="plot-values-label">{{ item.label }}</span>
        <span class="plot-values-value">{{ formatValue(item.values[0]) }}</span>
      </li>
    </ul>
    <!-- A single line needs no legend: the title names it, and the legend would take up to 40% of the width. -->
    <div v-else class="plot-area" role="group" :aria-label="ariaLabel" :style="fill ? null : { height: `${height}px` }">
      <OpenCORPlot
        ref="plotRef"
        class="plot-chart"
        :data="plotData"
        :theme="isDarkMode ? 'dark' : 'light'"
        :show-legend="plotData.traces.length > 1"
        :x-axis-align="alignGroup"
        :x-axis-sync="isLinked ? alignGroup : undefined"
        :context-menu-items="contextMenuItems"
        @ranges-updated="recordZoom"
      />
    </div>
  </figure>
</template>

<script setup>
/**
 * One simulation chart: an `@opencor/plot` plot of series that share a unit, against the variable of integration,
 * or against another variable of the same run, as a phase plot is. A steady state (a model without ODEs)
 * has no variable of integration, so its values are listed instead.
 */
import { computed, ref, watch } from 'vue'
import OpenCORPlot from '@opencor/plot'

import PlotHead from './PlotHead.vue'
import RunSwatch from './RunSwatch.vue'
import { useColorScheme } from '../../composables/useColorScheme'
import { useLineToggles } from '../../composables/useLineToggles'
import { CHROME, formatValue, showsUnit } from '../../services/simulation/chartStyle'
import { getChartZoom, setChartZoom } from '../../services/simulation/chartZoom'
import { plotGroup } from '../../services/simulation/plotGroups'
import { toPlotData, xAxisTitle } from '../../services/simulation/plotData'
import { SERIES_COLOURS } from '../../services/simulation/seriesSlots'
import { READOUTS } from '../../services/simulation/sweepReadouts'

const props = defineProps({
  title: { type: String, required: true },
  // The title as instance/variable paths, to show each instance muted, or null to show `title`.
  titleParts: { type: Array, default: null },
  unit: { type: String, required: true },
  // { label, unit, values, segments?, isSteadyState, isSweep, readout, isPhase, run }: segments [{ from, to, number }]
  // are a protocol's sub-experiments; `readout` what a sweep read from each time course; a phase plot's `run` is the
  // run's own x-axis.
  x: { type: Object, required: true },
  // [{ key, label, variableLabel, slot, values, run, xValues, runValues, isStepped? }], run being a tracked run's
  // `{ number, name, dash }`, or null for the live run, and a tracked run's liveKey the live run's line of its variable.
  // On a phase plot, xValues and runValues are the series' own x values and run x-axis values, as a tracked run's differ
  // from the live run's.
  series: { type: Array, required: true },
  // Lines across a window, in values, as protocolPlotGroups builds them: [{ key, label, role, slot, orientation, from,
  // to, value }], `role` 'obs' (dashed) or 'calc' (solid); or a recorded series' `points` ([{ x, y }]), orientation
  // 'points'. A line up the chart (orientation 'vertical') isn't drawn.
  references: { type: Array, default: () => [] },
  height: { type: Number, default: 220 },
  // Fills the height its container gives it, the drawing taking what its heading and keys leave, in place of `height`.
  fill: { type: Boolean, default: false },
  // Charts with the same key line up, and zoom and hover together unless unlinked from the context menu.
  syncKey: { type: String, default: null },
  // Names the chart, so it keeps its zoom when rebuilt.
  zoomKey: { type: String, default: null },
  // A line under the title, such as why the plot isn't against the variable it is set to plot against.
  note: { type: String, default: null },
})

// Names the x-axis in the heading when it isn't time, as the axis title does too.
const againstLabel = computed(() => (props.x.isPhase || props.x.isSweep ? props.x.label : null))
// What a sweep of a model with ODEs read from each time course, after the swept parameter.
const readoutNote = computed(() => {
  const readout = props.x.isSweep && READOUTS.find(({ id }) => id === props.x.readout)
  return readout ? ` (${readout.label.toLowerCase()} of each run)` : ''
})

const plotRef = ref(null)
const { isDarkMode } = useColorScheme()
// The live run's values first, then each tracked run's.
const readoutOrder = computed(() => [...props.series].sort((a, b) => (a.run?.number ?? 0) - (b.run?.number ?? 0)))
const { isHidden, isLineHidden, titleToggles, runKey, toggleHint, toggleSeries, pruneHidden } = useLineToggles(props, {
  readoutOrder,
})

/**
 * Gets a series' line colour.
 *
 * @param {{slot: number}} item
 * @returns {string}
 */
const colourOf = (item) => SERIES_COLOURS[isDarkMode.value ? 'dark' : 'light'][item.slot]

const chrome = computed(() => CHROME[isDarkMode.value ? 'dark' : 'light'])

// The plot's data, built afresh only as its inputs change, as the plot doesn't watch inside it.
const plotData = computed(() =>
  toPlotData({
    x: props.x,
    series: props.series.filter((series) => !isLineHidden(series)),
    references: props.references,
    xTitle: xAxisTitle(props.x),
    yTitle: showsUnit(props.unit) ? props.unit : undefined,
    isDark: isDarkMode.value,
  })
)

// Charts against the same time axis line up and, while linked, zoom and hover together; a phase plot's x-axis is its own.
const alignGroup = computed(() => (props.x.isPhase || props.x.isSteadyState ? undefined : plotGroup(props.syncKey)))
const isLinked = ref(true)

/**
 * Adds a Linked item to the X axis's submenu, which unlinks the chart from those it zooms and hovers with.
 *
 * @param {Array<Object>} items - The plot's context menu items.
 * @returns {Array<Object>}
 */
function contextMenuItems(items) {
  const xAxisItems = alignGroup.value && items.find((item) => item.id === 'xAxis')?.items
  if (!xAxisItems) return items
  const linked = { label: 'Linked', checked: isLinked.value, command: () => (isLinked.value = !isLinked.value) }
  const hoverIndex = xAxisItems.findIndex((item) => item.id === 'syncHoverTooltip')
  if (hoverIndex === -1) xAxisItems.push({ separator: true }, linked)
  else xAxisItems.splice(hoverIndex, 0, linked)
  return items
}

const ariaLabel = computed(() => {
  const end = props.x.values.length ? ` from ${props.x.values[0]} to ${props.x.values.at(-1)} ${props.x.unit}` : ''
  return `Chart of ${props.title}, in ${props.unit}, against ${props.x.label}${end}`
})

// Whether the plot has been given back its kept zoom, before which its ranges aren't the viewer's zoom.
let isZoomRestored = false

/**
 * Notes a zoom the viewer made, or undid, on the x-axis; a phase plot keeps none.
 *
 * @param {{x: number[], zoomed: {x: boolean}}} ranges - The plot's ranges.
 */
function recordZoom(ranges) {
  if (!isZoomRestored || props.x.isPhase) return
  setChartZoom(props.zoomKey, ranges.zoomed.x ? { min: ranges.x[0], max: ranges.x[1] } : null)
}

/** Gives a new plot back the zoom kept by the chart's name, unless the values no longer reach it. */
function restoreZoom() {
  const zoom = !props.x.isPhase && getChartZoom(props.zoomKey)
  const times = props.x.values
  if (zoom && times.length) {
    if (zoom.max <= times[0] || zoom.min >= times.at(-1)) setChartZoom(props.zoomKey, null)
    else plotRef.value.setRanges({ x: [zoom.min, zoom.max] })
  }
  isZoomRestored = true
}

// The plot comes and goes as the results switch between a time course and a steady state.
watch(plotRef, (plot) => {
  isZoomRestored = false
  if (plot) restoreZoom()
})

watch(() => props.series.map((series) => series.key).join('|'), pruneHidden)
</script>

<style scoped>
.simulation-plot {
  margin: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.plot-title-component,
.plot-title-separator {
  font-weight: 400;
  color: var(--p-text-muted-color);
}

.plot-title-against {
  color: var(--p-text-muted-color);
}

.plot-key {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 12px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.75rem;
  color: var(--p-text-muted-color);
}

.plot-key li {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.plot-title-swatch {
  display: inline-block;
  margin-right: 4px;
  vertical-align: middle;
}

.plot-note {
  margin: 0;
  font-size: 0.75rem;
  color: var(--p-text-muted-color);
}

.plot-values {
  display: grid;
  grid-template-columns: auto 1fr auto;
  align-items: center;
  gap: 4px 8px;
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.8125rem;
}

.plot-values li {
  display: contents;
}

.plot-values-label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--p-text-muted-color);
}

.plot-values-value {
  font-variant-numeric: tabular-nums;
  text-align: right;
}

.plot-key-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin: 0;
  padding: 0;
  border: 0;
  background: none;
  font: inherit;
  color: inherit;
  cursor: pointer;
}

.plot-title .plot-key-toggle {
  display: inline;
  gap: 0;
}

/* Inside the title, which clips anything outside it. */
.plot-title .plot-key-toggle:focus-visible {
  outline-offset: -2px;
}

.plot-key-toggle:hover {
  text-decoration: underline;
}

.plot-key-toggle:focus-visible {
  outline: 2px solid var(--p-primary-color);
  outline-offset: 1px;
  border-radius: 2px;
}

/* A hidden line's name stays, faded, so it can be clicked back on. */
.plot-key-toggle.is-hidden {
  opacity: 0.45;
}

.plot-key-swatch {
  flex-shrink: 0;
  width: 10px;
  height: 3px;
  border-radius: 2px;
}

.plot-area {
  position: relative;
}

.plot-chart {
  width: 100%;
  height: 100%;
  min-width: 0;
}

/* A filling chart's drawing takes the height its heading and keys leave, sized to it rather than sizing it. */
.simulation-plot.is-fill {
  flex: 1;
  min-height: 0;
}

.is-fill .plot-area {
  flex: 1;
  min-height: 120px;
}

.is-fill .plot-chart {
  position: absolute;
  inset: 0;
}
</style>
